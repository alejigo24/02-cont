import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fx, out } from "../data/paths.js";
import { digits, norm, parseCsv, pick, readJson, toCsv } from "../data/io.js";

/**
 * SharePoint SIMULADO: la lista "Maestro de contratos" es una copia de trabajo del CSV en out/sharepoint/.
 * El CSV original de fixtures nunca se modifica. En producción esta clase se reemplaza por
 * Microsoft Graph (/sites/{site}/lists/{list}/items y /drives/{drive}/root:/Contratos/...).
 */
export interface Contrato {
  numero: string; cliente: string; nit?: string; pais?: string; objeto?: string;
  fechaInicio?: string; fechaFin?: string; valor?: number; moneda?: string;
  comercialEmail?: string; region?: string; estado?: string; renovacionAutomatica?: string;
  rutaDocumento?: string; fechaRegistro?: string;
}

/** Alias canónico → posibles nombres de columna en el CSV oficial. */
const ALIAS: Record<keyof Contrato, string[]> = {
  numero: ["numero_contrato", "numero", "no_contrato", "id_contrato", "contrato", "codigo"],
  cliente: ["cliente", "razon_social", "nombre_cliente", "empresa"],
  nit: ["nit_cliente", "nit", "id_fiscal", "identificacion"],
  pais: ["pais", "country"],
  objeto: ["objeto", "descripcion", "servicio", "alcance"],
  fechaInicio: ["fecha_inicio", "inicio", "fecha_firma", "fecha_inicio_contrato"],
  fechaFin: ["fecha_fin", "fecha_vencimiento", "vencimiento", "fecha_terminacion", "fin"],
  valor: ["valor", "valor_total", "monto", "valor_contrato"],
  moneda: ["moneda", "currency"],
  comercialEmail: ["comercial_email", "email_comercial", "comercial", "responsable", "asesor"],
  region: ["region"],
  estado: ["estado", "status"],
  renovacionAutomatica: ["renovacion_automatica", "renovacion", "auto_renovacion"],
  rutaDocumento: ["ruta_documento", "url_documento", "documento", "ruta"],
  fechaRegistro: ["fecha_registro", "fecha_actualizacion", "ultima_modificacion"],
};

const SRC = () => fx("reto-02", "maestro-contratos.csv");
const WORK = () => out("sharepoint", "maestro-contratos.csv");
const HIST = () => out("sharepoint", "historial.jsonl");

function header(): string[] {
  return readFileSync(existsSync(WORK()) ? WORK() : SRC(), "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)[0].split(/[,;]/).map((h) => h.trim().replace(/^"|"$/g, ""));
}
function colFor(key: keyof Contrato, cols: string[]): string | undefined {
  return cols.find((c) => ALIAS[key].some((a) => norm(a) === norm(c)));
}
function fromRow(r: Record<string, string>): Contrato {
  const g = (k: keyof Contrato) => pick<string>(r, ALIAS[k]);
  const v = g("valor");
  return {
    numero: g("numero") ?? "", cliente: g("cliente") ?? "", nit: g("nit"), pais: g("pais"), objeto: g("objeto"),
    fechaInicio: g("fechaInicio"), fechaFin: g("fechaFin"), valor: v ? Number(String(v).replace(/[^\d.]/g, "")) : undefined,
    moneda: g("moneda"), comercialEmail: g("comercialEmail"), region: g("region"), estado: g("estado"),
    renovacionAutomatica: g("renovacionAutomatica"), rutaDocumento: g("rutaDocumento"), fechaRegistro: g("fechaRegistro"),
  };
}
function toRow(c: Contrato, cols: string[], base: Record<string, string> = {}): Record<string, string> {
  const row: Record<string, string> = Object.fromEntries(cols.map((k) => [k, base[k] ?? ""]));
  for (const k of Object.keys(ALIAS) as (keyof Contrato)[]) {
    const col = colFor(k, cols);
    if (col && c[k] !== undefined) row[col] = String(c[k]);
  }
  return row;
}

export class SharePointMock {
  reset() { copyFileSync(SRC(), WORK()); writeFileSync(HIST(), ""); }
  private rows(): Record<string, string>[] {
    if (!existsSync(WORK())) this.reset();
    return parseCsv(readFileSync(WORK(), "utf8"));
  }
  private save(rows: Record<string, string>[]) { writeFileSync(WORK(), toCsv(rows, header())); }
  listar(): Contrato[] { return this.rows().map(fromRow); }
  porNumero(numero: string): Contrato | undefined { return this.listar().find((c) => norm(c.numero) === norm(numero)); }
  /** Posibles duplicados: mismo número, o mismo NIT/cliente con mismo objeto o mismas fechas. */
  similares(c: Partial<Contrato>): Contrato[] {
    return this.listar().filter((x) => {
      if (c.numero && norm(x.numero) === norm(c.numero)) return true;
      const mismoCliente = (c.nit && digits(x.nit) && digits(x.nit) === digits(c.nit)) || (c.cliente && norm(x.cliente) === norm(c.cliente));
      if (!mismoCliente) return false;
      const mismoObjeto = c.objeto && x.objeto && (norm(x.objeto).includes(norm(c.objeto).slice(0, 25)) || norm(c.objeto).includes(norm(x.objeto).slice(0, 25)));
      const mismasFechas = c.fechaInicio && c.fechaInicio === x.fechaInicio;
      return !!(mismoObjeto || mismasFechas);
    });
  }
  insertar(c: Contrato, origen: string) {
    const rows = this.rows();
    rows.push(toRow(c, header()));
    this.save(rows);
    appendFileSync(HIST(), JSON.stringify({ ts: new Date().toISOString(), accion: "INSERT", numero: c.numero, origen, despues: c }) + "\n");
  }
  actualizar(numero: string, cambios: Partial<Contrato>, origen: string) {
    const rows = this.rows();
    const i = rows.findIndex((r) => norm(fromRow(r).numero) === norm(numero));
    if (i < 0) throw new Error(`Contrato ${numero} no existe en el maestro`);
    const antes = fromRow(rows[i]);
    const despues = { ...antes, ...Object.fromEntries(Object.entries(cambios).filter(([, v]) => v !== undefined)) } as Contrato;
    rows[i] = toRow(despues, header(), rows[i]);
    this.save(rows);
    appendFileSync(HIST(), JSON.stringify({ ts: new Date().toISOString(), accion: "UPDATE", numero, origen, antes, despues }) + "\n");
    return { antes, despues };
  }
  /** "Biblioteca de documentos": copia los adjuntos a /Contratos/<cliente>/<numero>/ */
  archivar(archivos: string[], carpeta: string): string[] {
    const dest = join("sharepoint", "Documentos", ...carpeta.split("/").filter(Boolean).map((p) => p.replace(/[<>:"\\|?*]/g, "").trim()));
    const destAbs = out(dest, "x"); const dir = join(destAbs, "..");
    mkdirSync(dir, { recursive: true });
    return archivos.map((f) => { const name = f.split(/[\\/]/).pop()!; copyFileSync(f, join(dir, name)); return `/out/${dest.replace(/\\/g, "/")}/${name}`; });
  }
}
export const sharepoint = new SharePointMock();

export interface Comercial { email: string; nombre: string; region?: string }
export function comerciales(): Comercial[] {
  const raw = readJson(fx("reto-02", "comerciales.json"));
  const arr: any[] = Array.isArray(raw) ? raw : pick(raw, ["comerciales", "items", "data"]) ?? Object.values(raw);
  return arr.map((c) => ({ email: String(pick(c, ["email", "correo", "mail"]) ?? "").toLowerCase(), nombre: String(pick(c, ["nombre", "name"]) ?? ""), region: pick(c, ["region", "zona"]) }));
}
export const findComercial = (emailOrName?: string) =>
  emailOrName ? comerciales().find((c) => c.email === emailOrName.toLowerCase().trim() || norm(c.nombre) === norm(emailOrName)) : undefined;
