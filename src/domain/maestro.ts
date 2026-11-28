/**
 * HU-3 clasificación (RN1–RN5) · HU-4 registro en el maestro SharePoint simulado · HU-5 alertas.
 * RN6: el fixture maestro-contratos.csv es solo lectura; se trabaja sobre out/sharepoint/.
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { dirBuzon, dirFixtures, type Contrato, type Correo } from "./extraccion.js";

export const COLUMNAS = ["id_contrato", "cliente", "nit_cliente", "pais", "objeto", "valor", "moneda", "fecha_inicio", "fecha_fin", "requiere_poliza", "tipo_poliza", "estado_poliza", "comercial", "ruta_sharepoint", "fecha_registro", "fuente"] as const;
export type Fila = Record<(typeof COLUMNAS)[number], string>;

const out = (directory: string, ...p: string[]) => join(directory, process.env.OUT_DIR ?? "out", ...p);
const sp = (directory: string, ...p: string[]) => out(directory, "sharepoint", ...p);

// ---------- CSV ----------
function parseCsv(texto: string): string[][] {
  const filas: string[][] = []; let fila: string[] = []; let celda = ""; let q = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (q) { if (ch === '"' && texto[i + 1] === '"') { celda += '"'; i++; } else if (ch === '"') q = false; else celda += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { fila.push(celda); celda = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && texto[i + 1] === "\n") i++; fila.push(celda); if (fila.some((c) => c !== "")) filas.push(fila); fila = []; celda = ""; }
    else celda += ch;
  }
  fila.push(celda); if (fila.some((c) => c !== "")) filas.push(fila);
  return filas;
}
const celda = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Ruta del maestro de trabajo; la primera vez se copia del fixture (RN6). */
export function rutaMaestro(directory: string): string {
  const f = sp(directory, "maestro-contratos.csv");
  if (!existsSync(f)) { mkdirSync(dirname(f), { recursive: true }); copyFileSync(join(dirFixtures(directory), "maestro-contratos.csv"), f); }
  return f;
}
export function leerMaestro(directory: string): Fila[] {
  const [cab, ...filas] = parseCsv(readFileSync(rutaMaestro(directory), "utf8"));
  return filas.map((r) => Object.fromEntries(COLUMNAS.map((c) => [c, r[cab.indexOf(c)] ?? ""])) as Fila);
}
function escribirMaestro(directory: string, filas: Fila[]) {
  writeFileSync(rutaMaestro(directory), [COLUMNAS.join(","), ...filas.map((f) => COLUMNAS.map((c) => celda(f[c])).join(","))].join("\n") + "\n");
}

// ---------- Comerciales ----------
const ComercialSchema = z.object({ email: z.string(), nombre: z.string(), region: z.string().optional() });
export function resolverComercial(directory: string, email: string): string | null {
  const lista = z.array(ComercialSchema).parse(JSON.parse(readFileSync(join(dirFixtures(directory), "comerciales.json"), "utf8")));
  return lista.find((c) => c.email.toLowerCase() === email.toLowerCase())?.nombre ?? null;
}

// ---------- Similitud (coeficiente de Dice sobre bigramas) ----------
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
export function similitud(a: string, b: string): number {
  const bg = (s: string) => { const t = norm(s); const m = new Map<string, number>(); for (let i = 0; i < t.length - 1; i++) { const k = t.slice(i, i + 2); m.set(k, (m.get(k) ?? 0) + 1); } return m; };
  const x = bg(a), y = bg(b); let inter = 0; let total = 0;
  for (const [k, n] of x) { inter += Math.min(n, y.get(k) ?? 0); total += n; }
  for (const n of y.values()) total += n;
  return total ? (2 * inter) / total : 0;
}

// ---------- RN1–RN5 ----------
export type Clasificacion = "nuevo" | "actualizacion" | "duplicado" | "rechazado";
export interface Validacion {
  clasificacion: Clasificacion;
  motivo: string;
  id_contrato_existente?: string;
  requiere_revision: string[];
  confirmaciones: { codigo: string; detalle: string }[];
  diferencias?: Record<string, { antes: string; despues: string }>;
  comercial: string | null;
  avisos: string[];
}
const UMBRAL = 0.8;
const CAMPOS_CONF = ["id_contrato", "cliente", "nit_cliente", "pais", "objeto", "valor", "moneda", "fecha_inicio", "fecha_fin", "requiere_poliza"] as const;

/** Campos que un otrosí no trae y se heredan del maestro. */
const HEREDABLES_OTROSI = new Set(["objeto", "fecha_inicio", "requiere_poliza"]);

export function validar(directory: string, correo: Correo, c: Contrato | null, motivoRechazo?: string): Validacion {
  const comercial = resolverComercial(directory, correo.de);
  const avisos = comercial ? [] : [`Remitente ${correo.de} no está en comerciales.json (se reporta, no bloquea).`];
  if (!c) return { clasificacion: "rechazado", motivo: motivoRechazo ?? "Sin adjunto de contrato.", requiere_revision: [], confirmaciones: [], comercial, avisos };
  if (!c.cliente.valor && !c.objeto.valor && c.tipo_documento === "contrato") return { clasificacion: "rechazado", motivo: "El texto no contiene partes ni objeto identificables (RN4).", requiere_revision: [], confirmaciones: [], comercial, avisos };

  const maestro = leerMaestro(directory);
  const porId = c.id_contrato.valor ? maestro.find((f) => f.id_contrato === c.id_contrato.valor) : undefined;
  const porSimilitud = !porId && c.nit_cliente.valor && c.objeto.valor ? maestro.find((f) => f.nit_cliente === c.nit_cliente.valor && similitud(f.objeto, c.objeto.valor ?? "") >= 0.9) : undefined;
  const existente = porId ?? porSimilitud;

  // RN5 · baja confianza → revisión (en otrosí no se exigen los campos que se heredan del maestro)
  const requiere_revision: string[] = CAMPOS_CONF.filter((k) => c[k].confianza < UMBRAL && !(c.tipo_documento === "otrosi" && existente && HEREDABLES_OTROSI.has(k)));

  // Conflictos con el maestro: mismo id pero otra contraparte
  if (existente && c.nit_cliente.valor && existente.nit_cliente !== c.nit_cliente.valor) requiere_revision.push(`conflicto: nit_cliente (${c.nit_cliente.valor} vs ${existente.nit_cliente} en el maestro)`);

  const confirmaciones = requiere_revision.map((k) => {
    const campo = (CAMPOS_CONF as readonly string[]).includes(k) ? c[k as (typeof CAMPOS_CONF)[number]] : null;
    return { codigo: "RN5", detalle: campo ? `${k} = ${String(campo.valor)} (confianza ${campo.confianza}; ${campo.fuente})` : k };
  });

  if (!existente) return { clasificacion: "nuevo", motivo: "Sin coincidencia en el maestro (RN3).", requiere_revision, confirmaciones, comercial, avisos };

  const propuesta = filaDesde(c, existente, comercial, "", "");
  const comparables = ["valor", "moneda", "fecha_inicio", "fecha_fin", "objeto", "requiere_poliza", "tipo_poliza"] as const;
  const diferencias: Record<string, { antes: string; despues: string }> = {};
  for (const k of comparables) if (propuesta[k] !== "" && propuesta[k] !== existente[k]) diferencias[k] = { antes: existente[k], despues: propuesta[k] };

  const mismosClave = propuesta.valor === existente.valor && propuesta.fecha_inicio === existente.fecha_inicio && propuesta.fecha_fin === existente.fecha_fin;
  if (porId && mismosClave && c.tipo_documento !== "otrosi") return { clasificacion: "duplicado", motivo: `Mismo id ${existente.id_contrato}, valor y fechas que el maestro (RN1). No se escribe.`, id_contrato_existente: existente.id_contrato, requiere_revision: [], confirmaciones: [], comercial, avisos };
  return { clasificacion: "actualizacion", motivo: c.tipo_documento === "otrosi" ? `Otrosí del contrato ${existente.id_contrato} (RN2).` : `Coincide con ${existente.id_contrato} y hay campos distintos (RN2).`, id_contrato_existente: existente.id_contrato, requiere_revision, confirmaciones, diferencias, comercial, avisos };
}

// ---------- Fila del maestro ----------
const slug = (s: string) => norm(s).replace(/\b(s a s|s a c|s a|ltda|s de r l)\b/g, "").trim().replace(/\s+/g, "-");

export function filaDesde(c: Contrato, base: Fila | undefined, comercial: string | null, ruta: string, fechaRegistro: string): Fila {
  const v = <T>(campo: { valor: T | null }, previo: string) => (campo.valor === null || campo.valor === undefined ? previo : String(campo.valor));
  const requiere = c.requiere_poliza.valor ?? (base ? base.requiere_poliza === "true" : false);
  return {
    id_contrato: c.id_contrato.valor ?? base?.id_contrato ?? "",
    cliente: base?.cliente || (c.cliente.valor ?? ""),
    nit_cliente: v(c.nit_cliente, base?.nit_cliente ?? ""),
    pais: v(c.pais, base?.pais ?? ""),
    objeto: v(c.objeto, base?.objeto ?? ""),
    valor: c.valor.valor === null ? (base?.valor ?? "") : String(c.valor.valor),
    moneda: v(c.moneda, base?.moneda ?? ""),
    fecha_inicio: v(c.fecha_inicio, base?.fecha_inicio ?? ""),
    fecha_fin: v(c.fecha_fin, base?.fecha_fin ?? ""),
    requiere_poliza: String(requiere),
    tipo_poliza: requiere ? (c.tipo_poliza.valor || base?.tipo_poliza || "") : "",
    estado_poliza: base?.estado_poliza ?? (requiere ? "pendiente" : "no_aplica"),
    comercial: comercial ?? base?.comercial ?? "",
    ruta_sharepoint: ruta || base?.ruta_sharepoint || "",
    fecha_registro: base?.fecha_registro ?? fechaRegistro,
    fuente: base?.fuente ?? "buzon",
  };
}

// ---------- Registro ----------
export function registrar(directory: string, mensajeId: string, c: Contrato, v: Validacion, hoy: string) {
  const maestro = leerMaestro(directory);
  const base = v.id_contrato_existente ? maestro.find((f) => f.id_contrato === v.id_contrato_existente) : undefined;
  let id = c.id_contrato.valor ?? base?.id_contrato ?? "";
  if (!id) {
    const anio = (c.fecha_inicio.valor ?? hoy).slice(0, 4);
    id = `AUTO-${anio}-${String(maestro.filter((f) => f.id_contrato.startsWith(`AUTO-${anio}-`)).length + 1).padStart(3, "0")}`;
  }
  const preliminar = filaDesde({ ...c, id_contrato: { ...c.id_contrato, valor: id } }, base, v.comercial, "", hoy);
  const ext = c.archivo.split(".").pop() ?? "txt";
  const ruta = c.tipo_documento === "otrosi" && base?.ruta_sharepoint
    ? base.ruta_sharepoint.replace(/\.[a-z0-9]+$/i, `-${c.archivo.replace(/\.[a-z0-9]+$/i, "")}.${ext}`)
    : `Contratos/${(preliminar.fecha_inicio || hoy).slice(0, 4)}/${slug(preliminar.cliente)}/${id}.${ext}`;
  mkdirSync(dirname(sp(directory, ruta)), { recursive: true });
  copyFileSync(join(dirBuzon(directory), mensajeId, c.archivo), sp(directory, ruta));

  const fila = filaDesde({ ...c, id_contrato: { ...c.id_contrato, valor: id } }, base, v.comercial, c.tipo_documento === "otrosi" && base ? base.ruta_sharepoint : ruta, hoy);
  const accion = base ? "actualizacion" : "nuevo";
  const filas = base ? maestro.map((f) => (f.id_contrato === base.id_contrato ? fila : f)) : [...maestro, fila];
  escribirMaestro(directory, filas);

  const cambios = base ? Object.fromEntries(COLUMNAS.filter((k) => base[k] !== fila[k]).map((k) => [k, { antes: base[k], despues: fila[k] }])) : fila;
  appendFileSync(sp(directory, "historial.jsonl"), JSON.stringify({ ts: new Date().toISOString(), id_contrato: id, accion, cambios, mensaje_id: mensajeId, documento: ruta }) + "\n");
  marcarProcesado(directory, mensajeId, accion, id);
  return { id_contrato: id, accion, ruta_archivo: `out/sharepoint/${ruta}`, fila };
}

// ---------- Procesados ----------
export function procesados(directory: string): Record<string, { accion: string; id_contrato?: string; ts: string }> {
  const f = out(directory, "procesados.json");
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as Record<string, { accion: string; id_contrato?: string; ts: string }>) : {};
}
export function marcarProcesado(directory: string, mensajeId: string, accion: string, id?: string) {
  const p = procesados(directory);
  p[mensajeId] = { accion, id_contrato: id, ts: new Date().toISOString() };
  mkdirSync(out(directory), { recursive: true });
  writeFileSync(out(directory, "procesados.json"), JSON.stringify(p, null, 2));
}

// ---------- HU-5 Alertas ----------
const CORTE = "2026-05-30";
const dias = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export function alertas(directory: string, hoy: string) {
  const m = leerMaestro(directory);
  const vencen = m.filter((f) => f.fecha_fin && dias(hoy, f.fecha_fin) >= 0 && dias(hoy, f.fecha_fin) <= 60).map((f) => ({ id_contrato: f.id_contrato, cliente: f.cliente, fecha_fin: f.fecha_fin, dias: dias(hoy, f.fecha_fin) }));
  const polizas_pendientes = m.filter((f) => f.requiere_poliza === "true" && f.estado_poliza !== "vigente").map((f) => ({ id_contrato: f.id_contrato, cliente: f.cliente, tipo_poliza: f.tipo_poliza, estado_poliza: f.estado_poliza }));
  const registrados_desde_corte = m.filter((f) => f.fecha_registro >= CORTE).map((f) => ({ id_contrato: f.id_contrato, cliente: f.cliente, fecha_registro: f.fecha_registro }));
  const tabla = (rows: Record<string, string | number>[]) => (rows.length ? [`| ${Object.keys(rows[0]).join(" | ")} |`, `|${Object.keys(rows[0]).map(() => "---").join("|")}|`, ...rows.map((r) => `| ${Object.values(r).join(" | ")} |`)].join("\n") : "_Ninguno._");
  const md = [
    `# Alertas de contratos — corte ${hoy}`, "",
    `## 1. Vencen en ≤ 60 días (${vencen.length})`, "", tabla(vencen), "",
    `## 2. Requieren póliza y no está vigente (${polizas_pendientes.length})`, "", tabla(polizas_pendientes), "",
    `## 3. Registrados desde el ${CORTE} — gap cubierto (${registrados_desde_corte.length})`, "", tabla(registrados_desde_corte), "",
  ].join("\n");
  const ruta = out(directory, "alertas.md");
  mkdirSync(dirname(ruta), { recursive: true });
  writeFileSync(ruta, md);
  return { ruta: "out/alertas.md", vencen, polizas_pendientes, registrados_desde_corte };
}
