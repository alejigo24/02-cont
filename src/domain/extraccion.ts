/**
 * HU-1 lectura del buzón · HU-2 extracción determinista con confianza por campo (PRD 7.2).
 * Campos ausentes → null con confianza 0; nunca se inventan.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const CorreoSchema = z.object({ id: z.string(), de: z.string(), para: z.string().default(""), asunto: z.string(), fecha: z.string(), cuerpo: z.string().default(""), adjuntos: z.array(z.string()).default([]) });
export type Correo = z.infer<typeof CorreoSchema>;

export type Pais = "CO" | "EC" | "PE" | "PA" | "HN";
export type Moneda = "COP" | "USD" | "PEN" | "PAB" | "HNL";

export interface Campo<T> { valor: T | null; confianza: number; fuente: string }
export interface Contrato {
  tipo_documento: "contrato" | "otrosi";
  id_contrato: Campo<string>;
  cliente: Campo<string>;
  nit_cliente: Campo<string>;
  pais: Campo<Pais>;
  objeto: Campo<string>;
  valor: Campo<number>;
  valor_indeterminado: boolean;
  moneda: Campo<Moneda>;
  fecha_inicio: Campo<string>;
  fecha_fin: Campo<string>;
  requiere_poliza: Campo<boolean>;
  tipo_poliza: Campo<string>;
  archivo: string;
}

export type Resultado<T> = { ok: true; data: T } | { ok: false; error: string };

export const dirBuzon = (directory: string) => join(directory, process.env.FIXTURES_DIR ?? "fixtures", "reto-02", "buzon");
export const dirFixtures = (directory: string) => join(directory, process.env.FIXTURES_DIR ?? "fixtures", "reto-02");

const ADJUNTO_CONTRATO = /^(contrato|otros[ií]|acta|adenda|modificaci[oó]n)/i;

export function leerCorreo(directory: string, mensajeId: string): Resultado<Correo> {
  const f = join(dirBuzon(directory), mensajeId, "correo.json");
  if (!existsSync(f)) return { ok: false, error: `No existe el mensaje "${mensajeId}" en el buzón.` };
  try {
    const c = CorreoSchema.safeParse(JSON.parse(readFileSync(f, "utf8")));
    return c.success ? { ok: true, data: c.data } : { ok: false, error: `correo.json inválido en ${mensajeId}: ${c.error.issues[0]?.message}` };
  } catch (e) { return { ok: false, error: `JSON malformado en ${mensajeId}/correo.json: ${e instanceof Error ? e.message : String(e)}` }; }
}

export const adjuntoContrato = (c: Correo) => c.adjuntos.find((a) => ADJUNTO_CONTRATO.test(a)) ?? null;

export function listarMensajes(directory: string): string[] {
  const d = dirBuzon(directory);
  return existsSync(d) ? readdirSync(d).filter((x) => existsSync(join(d, x, "correo.json"))).sort() : [];
}

// ---------- utilidades de texto ----------
const MESES: Record<string, number> = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** "primero (1) de agosto de 2026" / "31 de julio de 2027" → "2026-08-01" */
export function fechaTexto(s: string): string | null {
  const m = s.match(/\(?(\d{1,2})\)?\s+de\s+([a-záéíóú]+)\s+de\s+(\d{4})/i);
  if (!m) return null;
  const mes = MESES[m[2].toLowerCase()];
  return mes ? iso(Number(m[3]), mes, Number(m[1])) : null;
}

export function sumarMeses(fecha: string, meses: number): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + meses);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** "COP $265.000.000" (punto = miles) · "USD 120,000.00" (coma = miles). */
function numeroMoneda(raw: string, moneda: Moneda): number | null {
  const t = raw.replace(/[^\d.,]/g, "");
  if (!t) return null;
  const n = moneda === "COP" ? Number(t.replace(/\./g, "").replace(",", ".")) : Number(t.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** Razón social en mayúsculas → forma legible ("INDUSTRIAS DELTA S.A.S." → "Industrias Delta S.A.S."). */
function nombrePropio(s: string): string {
  return s.toLowerCase().replace(/(^|[\s(])([a-záéíóúñ])/g, (_m, p: string, l: string) => p + l.toUpperCase())
    .replace(/\bS\.a\.s\./gi, "S.A.S.").replace(/\bS\.a\.c\./gi, "S.A.C.").replace(/\bS\.a\./gi, "S.A.").replace(/\bS\. De R\.l\./gi, "S. de R.L.").replace(/\bDel\b/g, "del").replace(/\bDe\b/g, "de");
}

const campo = <T>(valor: T | null, confianza: number, fuente: string): Campo<T> => ({ valor, confianza: valor === null ? 0 : confianza, fuente });

function clausula(texto: string, nombre: RegExp): string | null {
  const m = texto.match(new RegExp(`(?:PRIMERA|SEGUNDA|TERCERA|CUARTA|QUINTA|SEXTA|S[ÉE]PTIMA)\\.\\s*${nombre.source}\\.\\s*([^\\n]+)`, "i"));
  return m ? m[1].trim() : null;
}

/** Extrae el contrato u otrosí del texto. */
export function extraerTexto(texto: string, archivo: string): Resultado<Contrato> {
  if (!texto.trim()) return { ok: false, error: `El adjunto ${archivo} está vacío.` };
  const esOtrosi = /^\s*OTROS[IÍ]/i.test(texto);

  const id = texto.match(/CONTRATO(?: MARCO)?(?: DE PRESTACI[ÓO]N DE SERVICIOS)?\s+No\.\s*([A-Z]{2,3}-\d{4}-\d+)/i)?.[1] ?? null;

  // Contraparte: primera parte nombrada tras "Entre (los suscritos,)"
  const parte = texto.match(/Entre\s+(?:los suscritos,\s*)?([^,]+?),\s*(?:identificada con\s+)?(NIT|RUC|RTN)\s+([\d.\-]+)/i);
  const cliente = parte ? nombrePropio(parte[1].trim()) : null;
  const tipoId = parte?.[2]?.toUpperCase() ?? null;
  const nit = parte ? parte[3].split("-")[0].replace(/\D/g, "") : null;

  let pais: Pais | null = null;
  if (tipoId === "NIT") pais = "CO";
  else if (tipoId === "RUC") pais = nit?.length === 13 ? "EC" : nit?.length === 11 ? "PE" : /Panam[áa]/i.test(texto) ? "PA" : null;
  else if (tipoId === "RTN") pais = "HN";
  if (!pais) pais = /Ecuador/i.test(texto) ? "EC" : /Per[úu]/i.test(texto) ? "PE" : /Panam[áa]/i.test(texto) ? "PA" : /Honduras/i.test(texto) ? "HN" : null;

  // Objeto (máx. 200)
  const objetoTxt = esOtrosi ? null : clausula(texto, /OBJETO/);
  const objeto = objetoTxt ? objetoTxt.replace(/^EL CONTRATISTA\s+(se obliga a|prestar[áa])\s+/i, "").replace(/^Establecer las condiciones generales bajo las cuales EL CONTRATISTA prestar[áa]\s+/i, "") : null;
  const objetoCorto = objeto ? (objeto.charAt(0).toUpperCase() + objeto.slice(1)).slice(0, 200) : null;

  // Valor y moneda
  const valorTxt = esOtrosi ? (texto.match(/cl[áa]usula SEGUNDA \(VALOR\)[^"]*"([^"]+)"/i)?.[1] ?? "") : clausula(texto, /VALOR/) ?? "";
  const indeterminado = /no tiene un valor determinado|valor indeterminado|por demanda/i.test(valorTxt);
  const mm = valorTxt.match(/\((COP|USD|PEN|PAB|HNL)\s*\$?\s*([\d.,]+)\)/i) ?? valorTxt.match(/\b(COP|USD|PEN|PAB|HNL)\s*\$?\s*([\d.,]+)/i);
  // Sin valor determinado, la moneda se toma de cualquier mención en el contrato (p. ej. umbrales de pólizas).
  const monedaTexto = indeterminado ? (texto.match(/\b(COP|USD|PEN|PAB|HNL)\b/)?.[1] as Moneda | undefined) : undefined;
  const moneda = (mm?.[1]?.toUpperCase() as Moneda | undefined) ?? monedaTexto ?? null;
  const valor = indeterminado ? 0 : mm && moneda ? numeroMoneda(mm[2], moneda) : null;

  // Plazo
  let inicio: Campo<string> = campo<string>(null, 0, "plazo");
  let fin: Campo<string> = campo<string>(null, 0, "plazo");
  if (esOtrosi) {
    const ext = texto.match(/se extiende hasta el ([^."]+)/i)?.[1];
    fin = campo(ext ? fechaTexto(ext) : null, 0.95, "otrosí: cláusula de plazo");
  } else {
    const plazo = clausula(texto, /PLAZO/) ?? "";
    const rango = plazo.match(/desde el (.+?) hasta el (.+?)[.,]/i);
    if (rango) {
      inicio = campo(fechaTexto(rango[1]), 0.95, "plazo: desde");
      fin = campo(fechaTexto(rango[2]), 0.95, "plazo: hasta");
    } else {
      const meses = Number(plazo.match(/\((\d+)\)\s*meses/i)?.[1] ?? NaN);
      const firma = texto.match(/Se firma en [^,]+,\s*(?:a los .+? d[íi]as del mes de|en el mes de)\s+([a-záéíóú]+)\s+de\s+(\d{4})/i);
      const diaFirma = texto.match(/a los [^(]*\((\d{1,2})\) d[íi]as del mes de ([a-záéíóú]+) de (\d{4})/i);
      if (diaFirma) inicio = campo(iso(Number(diaFirma[3]), MESES[diaFirma[2].toLowerCase()] ?? 1, Number(diaFirma[1])), 0.85, "fecha de firma");
      else if (firma && MESES[firma[1].toLowerCase()]) inicio = campo(iso(Number(firma[2]), MESES[firma[1].toLowerCase()], 1), 0.8, "mes de firma (sin día: se asume el día 1)");
      if (Number.isFinite(meses) && inicio.valor) fin = campo(sumarMeses(inicio.valor, meses), 0.6, `derivada: ${meses} meses desde la firma`);
    }
  }

  // Pólizas
  const garantias = clausula(texto, /GARANT[ÍI]AS/) ?? "";
  const tipos = [
    /p[óo]liza de cumplimiento|garant[íi]as? de cumplimiento/i.test(garantias + (esOtrosi ? texto : "")) && "cumplimiento",
    /responsabilidad civil/i.test(garantias + (esOtrosi ? texto : "")) && "responsabilidad_civil",
    /calidad/i.test(garantias) && "calidad",
    /salarios/i.test(garantias) && "salarios_prestaciones",
  ].filter((x): x is string => typeof x === "string");
  const condicional = /para cada orden de servicio cuyo valor supere/i.test(garantias);

  return {
    ok: true,
    data: {
      tipo_documento: esOtrosi ? "otrosi" : "contrato",
      id_contrato: campo(id, 1, "encabezado del documento"),
      cliente: campo(cliente, 0.9, "primera parte (EL CONTRATANTE)"),
      nit_cliente: campo(nit, 1, `${tipoId ?? "identificador"} de la contraparte`),
      pais: campo(pais, tipoId ? 0.95 : 0.7, tipoId ? `inferido del ${tipoId}` : "inferido del domicilio"),
      objeto: esOtrosi ? campo<string>(null, 0, "otrosí (se conserva el del maestro)") : campo(objetoCorto, 0.9, "cláusula OBJETO"),
      valor: indeterminado ? campo(0, 0.6, "contrato por demanda / sin valor determinado") : campo(valor, 0.95, "cláusula VALOR"),
      valor_indeterminado: indeterminado,
      moneda: campo(moneda, indeterminado ? 0.8 : 0.95, indeterminado ? "mención de moneda en el texto" : "cláusula VALOR"),
      fecha_inicio: inicio,
      fecha_fin: fin,
      requiere_poliza: esOtrosi ? campo<boolean>(null, 0, "otrosí (se conserva el del maestro)") : campo(tipos.length > 0, condicional ? 0.8 : 0.9, condicional ? "cláusula GARANTÍAS (condicional por orden de servicio)" : "cláusula GARANTÍAS"),
      tipo_poliza: esOtrosi ? campo<string>(null, 0, "otrosí") : campo(tipos.join(";"), 0.9, "cláusula GARANTÍAS"),
      archivo,
    },
  };
}

export function extraer(directory: string, mensajeId: string): Resultado<Contrato> {
  const c = leerCorreo(directory, mensajeId);
  if (!c.ok) return c;
  const adj = adjuntoContrato(c.data);
  if (!adj) return { ok: false, error: `El mensaje ${mensajeId} no trae adjunto de contrato (adjuntos: ${c.data.adjuntos.join(", ") || "ninguno"}).` };
  const f = join(dirBuzon(directory), mensajeId, adj);
  if (!existsSync(f)) return { ok: false, error: `Falta el adjunto ${adj} en ${mensajeId}.` };
  return extraerTexto(readFileSync(f, "utf8"), adj);
}
