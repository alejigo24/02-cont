/**
 * Herramientas del agente de Contratos (PRD 6.2). Cada export → `contratos_<export>`.
 * Son la ÚNICA fuente de valores que el agente puede afirmar. Importables desde demo.ts sin servidor.
 */
import { z } from "zod";
import { errJson, okJson, tool } from "../core/tool.js";
import { estaConfirmado, marcarPendiente } from "../core/confirmaciones.js";
import { adjuntoContrato, extraer as extraerContrato, leerCorreo, listarMensajes, type Contrato } from "../domain/extraccion.js";
import { alertas as generarAlertas, marcarProcesado, procesados, registrar as registrarContrato, validar as clasificar } from "../domain/maestro.js";

const mensaje_id = z.string().describe('Carpeta del mensaje en fixtures/reto-02/buzon/ (p. ej. "msg-001")');
const contratoOpcional = z.record(z.string(), z.unknown()).optional()
  .describe("Contrato de contratos_extraer. Al registrar con confirmado=true, los campos en revisión que el usuario corrigió (p. ej. { fecha_fin: \"2027-08-31\" }) reemplazan los extraídos");

const hoyIso = () => process.env.FECHA_REGISTRO ?? new Date().toISOString().slice(0, 10);

/** Extrae + clasifica desde fixtures (fuente de verdad). */
function evaluar(directory: string, id: string) {
  const correo = leerCorreo(directory, id);
  if (!correo.ok) return correo;
  if (!adjuntoContrato(correo.data)) {
    const v = clasificar(directory, correo.data, null, `Sin adjunto de contrato (adjuntos: ${correo.data.adjuntos.join(", ") || "ninguno"}) (RN4).`);
    return { ok: true as const, correo: correo.data, contrato: null, validacion: v };
  }
  const c = extraerContrato(directory, id);
  if (!c.ok) return c;
  return { ok: true as const, correo: correo.data, contrato: c.data, validacion: clasificar(directory, correo.data, c.data) };
}

/** Aplica correcciones del usuario (solo a campos en revisión). Acepta { valor: x } o el valor plano. */
function aplicarCorrecciones(c: Contrato, correcciones: Record<string, unknown> | undefined, enRevision: string[]): Contrato {
  if (!correcciones) return c;
  const out: Contrato = structuredClone(c);
  for (const k of enRevision) {
    if (!(k in correcciones) || !(k in out)) continue;
    const raw = correcciones[k];
    const valor = raw && typeof raw === "object" && "valor" in (raw as Record<string, unknown>) ? (raw as { valor: unknown }).valor : raw;
    if (valor === null || valor === undefined) continue;
    if (k === "valor" && !Number.isFinite(Number(valor))) throw new Error(`Corrección inválida: valor "${String(valor)}" no es numérico.`);
    if ((k === "fecha_inicio" || k === "fecha_fin") && !/^\d{4}-\d{2}-\d{2}$/.test(String(valor))) throw new Error(`Corrección inválida: ${k} "${String(valor)}" debe tener formato YYYY-MM-DD.`);
    const campo = out[k as keyof Contrato];
    if (campo && typeof campo === "object" && "confianza" in campo) {
      (campo as { valor: unknown; confianza: number; fuente: string }).valor = k === "valor" ? Number(valor) : valor;
      (campo as { confianza: number }).confianza = 1;
      (campo as { fuente: string }).fuente = "confirmado por el usuario en el chat";
    }
  }
  return out;
}

export const leer_buzon = tool({
  description: "Lista los mensajes del buzón no procesados con remitente, asunto, fecha, adjuntos y si traen contrato.",
  args: {},
  async execute(_args, ctx) {
    const hechos = procesados(ctx.directory);
    const mensajes: Record<string, unknown>[] = listarMensajes(ctx.directory).filter((id) => !hechos[id]).map((id) => {
      const c = leerCorreo(ctx.directory, id);
      if (!c.ok) return { id, error: c.error };
      const tiene = !!adjuntoContrato(c.data);
      return { id, de: c.data.de, asunto: c.data.asunto, fecha: c.data.fecha, adjuntos: c.data.adjuntos, tiene_contrato: tiene, ...(tiene ? {} : { clasificacion: "rechazado", motivo: "Sin adjunto de contrato" }) };
    });
    return okJson({ mensajes, ya_procesados: Object.keys(hechos) });
  },
});

export const extraer = tool({
  description: "Extrae del contrato u otrosí de un mensaje los campos del maestro con su confianza (0–1) por campo; los ausentes quedan null con confianza 0.",
  args: { mensaje_id },
  async execute({ mensaje_id: id }, ctx) {
    const c = extraerContrato(ctx.directory, id);
    return c.ok ? okJson(c.data) : errJson(c.error);
  },
});

export const validar = tool({
  description: "Clasifica el mensaje como nuevo, actualizacion, duplicado o rechazado (RN1–RN4) y lista los campos que requieren revisión (confianza < 0.8 o conflicto con el maestro).",
  args: { mensaje_id, contrato: contratoOpcional },
  async execute({ mensaje_id: id }, ctx) {
    const r = evaluar(ctx.directory, id);
    if (!r.ok) return errJson(r.error);
    const v = r.validacion;
    if (v.requiere_revision.length && (v.clasificacion === "nuevo" || v.clasificacion === "actualizacion")) marcarPendiente(ctx.sessionId, id);
    return okJson(v);
  },
});

export const registrar = tool({
  description: "Registra o actualiza el contrato en el maestro SharePoint, archiva el documento y deja historial; si hay campos en revisión exige confirmado=true tras la confirmación del usuario en el chat.",
  args: { mensaje_id, contrato: contratoOpcional, confirmado: z.boolean().optional().describe("true SOLO si el usuario confirmó explícitamente en su último mensaje") },
  async execute({ mensaje_id: id, contrato, confirmado }, ctx) {
    const r = evaluar(ctx.directory, id);
    if (!r.ok) return errJson(r.error);
    const { validacion: v } = r;
    if (v.clasificacion === "rechazado" || v.clasificacion === "duplicado" || !r.contrato) {
      marcarProcesado(ctx.directory, id, v.clasificacion, v.id_contrato_existente);
      return errJson(`${v.clasificacion}: ${v.motivo} No se escribe en el maestro.`, { clasificacion: v.clasificacion });
    }
    const confirmadoReal = !!confirmado && estaConfirmado(ctx.sessionId, id);
    if (v.requiere_revision.length && !confirmadoReal) {
      marcarPendiente(ctx.sessionId, id);
      return errJson(`requiere revisión: ${v.requiere_revision.join(", ")}. ${confirmado ? "El usuario todavía no ha confirmado en el chat." : "Pregunta al usuario y espera su confirmación."}`,
        { requiere_confirmacion: true, caso: id, requiere_revision: v.requiere_revision, confirmaciones: v.confirmaciones });
    }
    let final: Contrato;
    try { final = confirmadoReal ? aplicarCorrecciones(r.contrato, contrato, v.requiere_revision) : r.contrato; }
    catch (e) { return errJson(e instanceof Error ? e.message : String(e)); }
    const v2 = confirmadoReal ? { ...v, requiere_revision: [] } : v;
    const res = registrarContrato(ctx.directory, id, final, v2, hoyIso());
    return okJson({ id_contrato: res.id_contrato, accion: res.accion, ruta_archivo: res.ruta_archivo, fila: res.fila, confirmado: confirmadoReal || undefined });
  },
});

export const alertas = tool({
  description: "Genera out/alertas.md con contratos que vencen en ≤ 60 días, pólizas pendientes y contratos registrados desde el 2026-05-30, a una fecha de referencia.",
  args: { hoy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "formato YYYY-MM-DD").describe("Fecha de referencia YYYY-MM-DD (determinismo de la demo)") },
  async execute({ hoy }, ctx) {
    try { return okJson(generarAlertas(ctx.directory, hoy)); }
    catch (e) { return errJson(`No se pudo generar el reporte: ${e instanceof Error ? e.message : String(e)}`); }
  },
});
