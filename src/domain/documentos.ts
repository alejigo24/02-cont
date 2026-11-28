import { join } from "node:path";
import { fx } from "../data/paths.js";
import { digits, iso, listDirs, listFiles, norm, parseDate, parseMoney, pick, readJson, readText } from "../data/io.js";
import { findComercial, sharepoint, type Contrato } from "./sharepoint.js";

export const NIT_PROPIO = digits(process.env.NIT_PERIFERIA ?? "900111222");
const BUZON = () => fx("reto-02", "buzon");

// ───────────────────────── Buzón ─────────────────────────
export interface Mensaje {
  id: string; de?: string; para?: string; asunto?: string; fecha?: string; cuerpo?: string;
  adjuntos: { nombre: string; ruta: string; texto: string }[];
}
export const listarMensajes = () => listDirs(BUZON());

export function cargarMensaje(id: string): Mensaje {
  const dir = join(BUZON(), id);
  const files = listFiles(dir);
  if (!files.length) throw new Error(`No existe el mensaje ${id}. Disponibles: ${listarMensajes().join(", ")}`);
  const correoFile = files.find((f) => /^(correo|email|mensaje)\.(json|txt|eml)$/i.test(f));
  let c: any = {};
  if (correoFile?.endsWith(".json")) c = readJson(join(dir, correoFile));
  else if (correoFile) {
    const t = readText(join(dir, correoFile));
    const h = (k: string) => t.match(new RegExp(`^${k}\\s*:\\s*(.+)$`, "im"))?.[1]?.trim();
    c = { de: h("(de|from)"), para: h("(para|to)"), asunto: h("(asunto|subject)"), fecha: h("(fecha|date)"), cuerpo: t.split(/\r?\n\r?\n/).slice(1).join("\n\n") };
  }
  const deRaw = String(pick(c, ["de", "from", "remitente"]) ?? "");
  return {
    id,
    de: (deRaw.match(/[\w.+-]+@[\w.-]+/)?.[0] ?? deRaw).toLowerCase() || undefined,
    para: pick(c, ["para", "to"]), asunto: pick(c, ["asunto", "subject"]), fecha: pick(c, ["fecha", "date"]),
    cuerpo: pick(c, ["cuerpo", "body", "texto", "contenido"]),
    adjuntos: files.filter((f) => f !== correoFile && /\.(txt|md)$/i.test(f)).map((f) => ({ nombre: f, ruta: join(dir, f), texto: readText(join(dir, f)) })),
  };
}

// ───────────────────────── Clasificación ─────────────────────────
export type TipoMensaje = "CONTRATO_NUEVO" | "OTROSI" | "COTIZACION" | "OTRO";
export type Accion = "REGISTRAR" | "ACTUALIZAR" | "DESCARTAR_DUPLICADO" | "RECHAZAR_NO_ES_CONTRATO" | "SOLICITAR_INFORMACION" | "ESCALAR";
export interface Clasificacion { id: string; tipo: TipoMensaje; confianza: number; razones: string[]; accionSugerida: Accion; contratoRelacionado?: string }

export function clasificar(m: Mensaje, ext?: Extraccion): Clasificacion {
  const texto = norm([m.asunto, m.cuerpo, ...m.adjuntos.map((a) => a.nombre + " " + a.texto)].join(" "));
  const nombres = m.adjuntos.map((a) => norm(a.nombre)).join(" ");
  const score: Record<TipoMensaje, number> = { CONTRATO_NUEVO: 0, OTROSI: 0, COTIZACION: 0, OTRO: 0.1 };
  const razones: string[] = [];
  if (/otrosi/.test(nombres)) { score.OTROSI += 0.6; razones.push("Adjunto otrosí"); }
  if (/\botrosi\b|modificacion al contrato|adicion|prorroga/.test(texto)) { score.OTROSI += 0.3; razones.push("Lenguaje de modificación/prórroga"); }
  if (/cotizacion|propuesta/.test(nombres)) { score.COTIZACION += 0.6; razones.push("Adjunto cotización/propuesta"); }
  if (/no constituye un contrato|propuesta economica|validez de la oferta/.test(texto)) { score.COTIZACION += 0.4; razones.push("Texto propio de cotización"); }
  if (/contrato/.test(nombres)) { score.CONTRATO_NUEVO += 0.5; razones.push("Adjunto contrato"); }
  if (/clausula|objeto|entre los suscritos|el contratista/.test(texto)) { score.CONTRATO_NUEVO += 0.3; razones.push("Estructura contractual (cláusulas/objeto)"); }
  if (score.OTROSI >= 0.6) score.CONTRATO_NUEVO -= 0.3;
  const tipo = (Object.entries(score).sort((a, b) => b[1] - a[1])[0][0]) as TipoMensaje;
  const confianza = Math.max(0, Math.min(0.99, +score[tipo].toFixed(2)));

  let accion: Accion; let rel: string | undefined;
  const e = ext ?? (tipo === "CONTRATO_NUEVO" || tipo === "OTROSI" ? extraer(m) : undefined);
  if (tipo === "COTIZACION" || tipo === "OTRO") accion = "RECHAZAR_NO_ES_CONTRATO";
  else if (tipo === "OTROSI") {
    rel = e?.campos.numero?.valor as string | undefined;
    accion = rel && sharepoint.porNumero(rel) ? "ACTUALIZAR" : "ESCALAR";
    razones.push(rel ? (accion === "ACTUALIZAR" ? `Contrato base ${rel} existe en el maestro` : `Contrato base ${rel} NO existe en el maestro`) : "No se identificó el contrato base");
  } else {
    const dup = e ? sharepoint.similares(e.contrato) : [];
    if (dup.length) { accion = "DESCARTAR_DUPLICADO"; rel = dup[0].numero; razones.push(`Ya existe en el maestro: ${dup.map((d) => d.numero).join(", ")}`); }
    else if (e && e.faltantes.length) { accion = "SOLICITAR_INFORMACION"; razones.push(`Faltan campos obligatorios: ${e.faltantes.join(", ")}`); }
    else accion = "REGISTRAR";
  }
  return { id: m.id, tipo, confianza, razones, accionSugerida: accion, contratoRelacionado: rel };
}

// ───────────────────────── Extracción con confianza ─────────────────────────
export type Nivel = "ALTA" | "MEDIA" | "BAJA";
export interface Campo { valor: string | number | undefined; confianza: number; nivel: Nivel; evidencia?: string; regla: string }
export interface Extraccion { id: string; tipo: "CONTRATO" | "OTROSI"; campos: Record<string, Campo>; contrato: Contrato; faltantes: string[]; confianzaGlobal: number }

const nivel = (c: number): Nivel => (c >= 0.85 ? "ALTA" : c >= 0.6 ? "MEDIA" : "BAJA");
const campo = (valor: Campo["valor"], confianza: number, regla: string, evidencia?: string): Campo =>
  ({ valor, confianza: valor === undefined ? 0 : confianza, nivel: nivel(valor === undefined ? 0 : confianza), regla, evidencia: evidencia?.trim().slice(0, 160) });

export const OBLIGATORIOS = ["numero", "cliente", "objeto", "fechaInicio", "fechaFin", "valor", "comercialEmail"];
const OBLIGATORIOS_OTROSI = ["numero"];

function fechaEn(t: string, re: RegExp): { v?: string; ev?: string } {
  const m = t.match(re);
  if (!m) return {};
  const d = parseDate(m[1]);
  return { v: iso(d), ev: m[0] };
}

export function extraer(m: Mensaje): Extraccion {
  const doc = m.adjuntos.find((a) => /otrosi|contrato/i.test(a.nombre)) ?? m.adjuntos[0];
  const t = doc?.texto ?? "";
  const esOtrosi = /otros[ií]/i.test(doc?.nombre ?? "") || /^\s*OTROS[IÍ]/im.test(t);
  const C: Record<string, Campo> = {};

  // Número de contrato
  let mm = t.match(/CONTRATO[^\n]{0,60}?No\.?\s*([A-Z]{2,6}-\d{4}-\d{1,4})/i);
  C.numero = mm ? campo(mm[1].toUpperCase(), 0.95, "Etiqueta 'Contrato No.'", mm[0])
    : (mm = t.match(/\b([A-Z]{2,6}-\d{4}-\d{2,4})\b/)) ? campo(mm[1], 0.65, "Patrón de código sin etiqueta", mm[0])
    : (mm = (m.asunto ?? "").match(/\b([A-Z]{2,6}-\d{4}-\d{2,4})\b/)) ? campo(mm[1], 0.6, "Código en el asunto del correo", m.asunto)
    : campo(undefined, 0, "No encontrado");

  // Cliente y NIT (la contraparte que no es Periferia)
  const partes = [...t.matchAll(/([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ0-9 .&,-]{3,80}?),?\s+(?:identificad[oa] con\s+)?NIT\.?\s*(?:No\.?\s*)?([\d.\-]+)/g)]
    .map((x) => ({ nombre: x[1].replace(/^(entre (los suscritos,?)?\s*)/i, "").trim(), nit: x[2], ev: x[0] }))
    .filter((p) => !digits(p.nit).startsWith(NIT_PROPIO) && !/periferia/i.test(p.nombre));
  const titleCase = (s: string) => s.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\bS\.a\.s\.|\bS\.a\./gi, (x) => x.toUpperCase());
  if (partes[0]) {
    C.cliente = campo(titleCase(partes[0].nombre), 0.9, "Contraparte con NIT", partes[0].ev);
    C.nit = campo(partes[0].nit.replace(/\./g, ""), 0.95, "NIT de la contraparte", partes[0].ev);
  } else {
    mm = t.match(/Entre\s+(?:los suscritos,?\s+)?([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ .&-]{3,80}?)\s*,?\s+y\s+PERIFERIA/i);
    C.cliente = mm ? campo(titleCase(mm[1].trim()), 0.7, "'Entre X y Periferia' sin NIT", mm[0]) : campo(undefined, 0, "No encontrado");
    C.nit = campo(undefined, 0, "No encontrado");
  }

  // Objeto
  mm = t.match(/OBJETO\s*[:\-–]\s*([^\n]+)/i);
  C.objeto = mm ? campo(mm[1].trim().replace(/\.$/, ""), 0.9, "Cláusula OBJETO", mm[0]) : campo(undefined, 0, "No encontrado");

  // Valor (en otrosí: el valor total resultante)
  const reValorTotal = /valor total[^($\n]*?\(?\$\s*([\d.,]+)\)?/i;
  const reValor = /VALOR[^\n$]*?\(?\$\s*([\d.,]+)/i;
  mm = t.match(reValorTotal) ?? t.match(reValor);
  if (mm) C.valor = campo(parseMoney(mm[1]), /valor total/i.test(mm[0]) ? 0.9 : 0.85, "Monto en cláusula de VALOR", mm[0]);
  else C.valor = campo(undefined, 0, /VALOR\s*:/i.test(t) ? "Cláusula VALOR sin monto (p.ej. 'según órdenes')" : "No encontrado", t.match(/VALOR[^\n]*/i)?.[0]);
  C.moneda = campo(/\bUSD\b|d[oó]lares/i.test(t) ? "USD" : C.valor.valor !== undefined ? "COP" : undefined, 0.8, "Moneda por texto ($/pesos/USD)");

  // Fechas
  let fi = fechaEn(t, /(?:a partir del|desde el)\s+(\d{1,2} de [a-záéíóú]+ de \d{4}|\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/i);
  let ff = fechaEn(t, /(?:hasta el|vence el|finaliza el)\s+(\d{1,2} de [a-záéíóú]+ de \d{4}|\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/i);
  C.fechaInicio = campo(fi.v, 0.9, "'a partir del / desde el'", fi.ev);
  if (!ff.v && fi.v) {
    const pl = t.match(/plazo[^\n]*?\((\d+)\)\s*mes/i) ?? t.match(/(\d+)\s*mes(es)?/i);
    if (pl) { const d = new Date(fi.v); d.setUTCMonth(d.getUTCMonth() + Number(pl[1])); d.setUTCDate(d.getUTCDate() - 1); ff = { v: iso(d), ev: pl[0] }; C.fechaFin = campo(ff.v, 0.7, "Calculada: inicio + plazo en meses", ff.ev); }
  }
  C.fechaFin ??= campo(ff.v, 0.9, "'hasta el'", ff.ev);
  if (!C.fechaInicio.valor && /vigencia[^\n]*(a partir de la firma|un a[nñ]o)/i.test(t)) C.fechaInicio = campo(undefined, 0, "Vigencia relativa ('a partir de la firma') sin fecha", t.match(/VIGENCIA[^\n]*/i)?.[0]);

  // Renovación
  C.renovacionAutomatica = /no se renovar[aá] autom/i.test(t) ? campo("NO", 0.95, "Cláusula de no renovación") : /renovar[aá] autom|pr[oó]rroga autom/i.test(t) ? campo("SI", 0.9, "Cláusula de renovación automática") : campo("NO", 0.5, "Sin cláusula: se asume NO");

  // Comercial (autoría) desde el remitente
  const com = findComercial(m.de);
  C.comercialEmail = com ? campo(com.email, 0.95, "Remitente está en el catálogo de comerciales", m.de) : campo(undefined, 0, `Remitente ${m.de ?? "?"} no está en el catálogo de comerciales`);
  C.region = campo(com?.region, 0.95, "Región del comercial");

  const req = esOtrosi ? OBLIGATORIOS_OTROSI : OBLIGATORIOS;
  const faltantes = req.filter((k) => C[k]?.valor === undefined);
  const confianzaGlobal = +Math.min(...req.map((k) => C[k]?.confianza ?? 0)).toFixed(2);
  const contrato: Contrato = {
    numero: C.numero.valor as string, cliente: C.cliente.valor as string, nit: C.nit.valor as string, objeto: C.objeto.valor as string,
    fechaInicio: C.fechaInicio.valor as string, fechaFin: C.fechaFin.valor as string, valor: C.valor.valor as number, moneda: C.moneda.valor as string,
    comercialEmail: C.comercialEmail.valor as string, region: C.region.valor as string, renovacionAutomatica: C.renovacionAutomatica.valor as string,
  };
  return { id: m.id, tipo: esOtrosi ? "OTROSI" : "CONTRATO", campos: C, contrato, faltantes, confianzaGlobal };
}
