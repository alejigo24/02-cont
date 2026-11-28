/**
 * demo.ts — Verificación determinista SIN modelo de lenguaje.
 * Procesa los mensajes del buzón llamando directamente a las herramientas del agente
 * y simula la aprobación humana de las escrituras (registrar / actualizar).
 *
 *   npx tsx demo.ts          npx tsx demo.ts --json
 */
import "./src/core/env.js";
import { executeTool } from "./src/core/tool.js";
import { tools } from "./src/tools/index.js";
import { sharepoint } from "./src/domain/sharepoint.js";

const JSON_OUT = process.argv.includes("--json");
const log = (...a: unknown[]) => { if (!JSON_OUT) console.log(...a); };
const call = async <T = any>(name: string, input: unknown = {}): Promise<T> => {
  const r = await executeTool(tools, name, input);
  if (!r.ok) throw new Error(r.error);
  return r.data as T;
};

sharepoint.reset(); // copia limpia del maestro (congelado al 30-may-2026)
const antes = sharepoint.listar().length;
const buzon = await call<any[]>("listar_buzon");
log(`\n📥 ${buzon.length} mensajes · maestro con ${antes} contratos · fecha de corte ${process.env.FECHA_REFERENCIA}\n`);
const resultados: any[] = [];

for (const msg of buzon) {
  const cl = await call("clasificar_mensaje", { id: msg.id });
  log(`── ${msg.id} · ${msg.asunto}`);
  log(`   Tipo: ${cl.tipo} (confianza ${cl.confianza}) → ${cl.accionSugerida}${cl.contratoRelacionado ? ` [${cl.contratoRelacionado}]` : ""}`);
  cl.razones.forEach((r: string) => log(`     · ${r}`));
  let detalle = "";
  if (cl.tipo === "CONTRATO_NUEVO" || cl.tipo === "OTROSI") {
    const ex = await call("extraer_datos_contrato", { id: msg.id });
    log(`   Extracción (confianza global ${ex.confianzaGlobal}):`);
    for (const [k, c] of Object.entries<any>(ex.campos)) if (c.valor !== undefined || ex.faltantes.includes(k)) log(`     ${c.valor === undefined ? "✗" : "✓"} ${k.padEnd(20)} ${String(c.valor ?? "—").padEnd(40)} ${c.nivel}`);
  }
  // Decisión humana simulada: se aprueban las escrituras sugeridas por el clasificador
  switch (cl.accionSugerida) {
    case "REGISTRAR": { const r = await call("registrar_contrato", { id_mensaje: msg.id }); detalle = `registrado ${r.registrado.numero}`; break; }
    case "ACTUALIZAR": { const r = await call("actualizar_contrato_otrosi", { id_mensaje: msg.id }); detalle = `fin ${r.antes.fechaFin}→${r.despues.fechaFin}, valor ${r.antes.valor}→${r.despues.valor}`; break; }
    case "DESCARTAR_DUPLICADO": await call("archivar_mensaje", { id_mensaje: msg.id, motivo: "DUPLICADO" }); detalle = "archivado como duplicado"; break;
    case "RECHAZAR_NO_ES_CONTRATO": await call("archivar_mensaje", { id_mensaje: msg.id, motivo: "NO_ES_CONTRATO" }); detalle = "archivado: no es contrato"; break;
    case "SOLICITAR_INFORMACION": {
      const r = await executeTool(tools, "registrar_contrato", { id_mensaje: msg.id }); // debe fallar
      log(`   ↳ Registro sin datos completos bloqueado: ${!r.ok}`);
      await call("archivar_mensaje", { id_mensaje: msg.id, motivo: "PENDIENTE_INFORMACION" }); detalle = "pendiente de información"; break;
    }
    case "ESCALAR": {
      const r = await executeTool(tools, "actualizar_contrato_otrosi", { id_mensaje: msg.id }); // debe fallar
      log(`   ↳ Otrosí sobre contrato inexistente bloqueado: ${!r.ok}`);
      await call("archivar_mensaje", { id_mensaje: msg.id, motivo: "ESCALADO" }); detalle = "escalado"; break;
    }
  }
  const resp = await call("redactar_respuesta", { id_mensaje: msg.id });
  log(`   ✔ ${detalle} · borrador de respuesta a ${resp.para}\n`);
  resultados.push({ id: msg.id, tipo: cl.tipo, confianza: cl.confianza, accion: cl.accionSugerida, resultado: detalle });
}

// Robustez: re-procesar msg-001 no debe duplicar
const re = await executeTool(tools, "registrar_contrato", { id_mensaje: "msg-001" });
log(`🔁 Reproceso de msg-001 bloqueado como duplicado: ${!re.ok}`);
const inval = await executeTool(tools, "registrar_contrato", { id_mensaje: "msg-005", correcciones: { valor: -5 } });
log(`🛡  Entrada inválida (valor negativo) rechazada por zod: ${!inval.ok}`);

const rep = await call("reporte_vencimientos", { dias: 90 });
log(`\n⏰ Alertas de vencimiento (≤90 días desde ${rep.fecha_corte}):`);
rep.alertas.forEach((a: any) => log(`   ${a.nivel.padEnd(14)} ${a.numero}  ${a.cliente.padEnd(30)} vence ${a.fecha_fin} (${a.dias_restantes} d) · ${a.comercial}`));
rep.inconsistentes.forEach((i: any) => log(`   ⚠ Inconsistencia: ${i.numero} VIGENTE pero venció ${i.fecha_fin}`));
log(`   Archivos: ${rep.archivos.join(", ")}`);
log(`\n📊 Maestro: ${antes} → ${sharepoint.listar().length} contratos\n`);
if (JSON_OUT) console.log(JSON.stringify({ resultados, alertas: rep.alertas }, null, 2)); else console.table(resultados);
