/**
 * demo.ts — verificación SIN modelo de lenguaje (PRD 6.6).
 * Procesa los 6 mensajes del buzón en orden llamando directamente a las herramientas de src/tools/contratos.ts.
 * Los mensajes con requiere_revision quedan sin registrar en la primera pasada; luego se muestra
 * una segunda llamada con confirmado=true (tras la confirmación simulada del usuario) para msg-006.
 *   npx tsx demo.ts        (o: bun run demo.ts)
 */
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { executeTool, type ToolResult } from "./src/core/tool.js";
import { confirmarComoUsuario } from "./src/core/confirmaciones.js";
import { tools } from "./src/tools/index.js";
import { registrarLog } from "./src/core/log.js";

const directory = process.cwd();
const outDir = join(directory, process.env.OUT_DIR ?? "out");
rmSync(outDir, { recursive: true, force: true }); // determinismo: out/ se limpia al inicio

const ctx = { directory, sessionId: "demo" };
process.env.FECHA_REGISTRO ??= "2026-09-01"; // determinismo de fecha_registro y coherencia con las alertas
const call = async (name: string, args: Record<string, unknown>) => {
  const r = await executeTool(tools, `contratos_${name}`, args, ctx);
  registrarLog(directory, { sessionId: "demo", herramienta: `contratos_${name}`, args, mensaje_id: typeof args.mensaje_id === "string" ? args.mensaje_id : undefined, ok: r.ok, resumen: r.ok ? "ok" : String(r.error).slice(0, 200) }); // RN7
  return r;
};
interface Validacion { clasificacion: string; motivo: string; requiere_revision: string[]; avisos: string[]; diferencias?: Record<string, { antes: string; despues: string }> }
const resumen: { mensaje: string; clasificacion: string; revision: string; accion: string }[] = [];

const buzon = await call("leer_buzon", {});
const mensajes = buzon.ok ? (buzon.data as { mensajes: { id: string }[] }).mensajes.map((m) => m.id) : [];
console.log(`Buzón: ${mensajes.length} mensajes pendientes → ${mensajes.join(", ")}`);

for (const id of mensajes) {
  console.log(`\n━━ ${id} ${"━".repeat(56)}`);
  const ext = await call("extraer", { mensaje_id: id });
  if (!ext.ok) console.log(`  extracción: ${ext.error}`);
  const vr = await call("validar", { mensaje_id: id });
  if (!vr.ok) { console.log(`  ✗ ${vr.error}`); continue; }
  const v = vr.data as Validacion;
  console.log(`  clasificación: ${v.clasificacion} — ${v.motivo}`);
  console.log(`  requiere revisión: ${v.requiere_revision.length ? v.requiere_revision.join(", ") : "—"}`);
  if (v.diferencias) console.log(`  diferencias: ${Object.entries(v.diferencias).map(([k, d]) => `${k}: ${d.antes} → ${d.despues}`).join("; ")}`);
  for (const a of v.avisos) console.log(`  ⚠ ${a}`);
  const r: ToolResult = await call("registrar", { mensaje_id: id });
  const accion = r.ok ? `${(r.data as { accion: string }).accion} → ${(r.data as { id_contrato: string }).id_contrato} (${(r.data as { ruta_archivo: string }).ruta_archivo})` : `sin registrar: ${r.error}`;
  console.log(`  acción: ${accion}`);
  resumen.push({ mensaje: id, clasificacion: v.clasificacion, revision: v.requiere_revision.join(", ") || "—", accion: r.ok ? (r.data as { accion: string }).accion : r.requiere_confirmacion ? "pendiente de confirmación" : "sin escritura" });
}

// Segunda pasada: confirmación explícita para msg-006 (el usuario confirma y corrige la fecha de fin).
console.log("\n━━ Segunda pasada · msg-006 con confirmado=true ━━━━━━━━━━━━━━━━━━━");
const sinUsuario = await call("registrar", { mensaje_id: "msg-006", confirmado: true });
console.log(`  · confirmado=true sin que el usuario confirmara → ${sinUsuario.ok ? "¡registrado!" : "rechazado ✓"}`);
console.log('  👤 usuario: "Confirmo msg-006: valor por demanda (0) y fecha fin 2027-07-31"');
confirmarComoUsuario("demo", "msg-006");
const conf = await call("registrar", { mensaje_id: "msg-006", confirmado: true, contrato: { fecha_fin: "2027-07-31", valor: 0 } });
console.log(`  acción: ${conf.ok ? JSON.stringify({ id: (conf.data as { id_contrato: string }).id_contrato, accion: (conf.data as { accion: string }).accion, ruta: (conf.data as { ruta_archivo: string }).ruta_archivo }) : conf.error}`);
const fila6 = resumen.find((x) => x.mensaje === "msg-006");
if (fila6 && conf.ok) fila6.accion = "nuevo (tras confirmación)";

// HU-6: un mensaje inexistente no aborta el lote
const malo = await call("extraer", { mensaje_id: "msg-999" });
console.log(`\n  msg-999 (inexistente) → ${malo.ok ? "?" : malo.error}`);

const al = await call("alertas", { hoy: "2026-09-01" });
console.log("\n━━ Resumen ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
console.table(resumen);
if (al.ok) console.log("\n" + readFileSync(join(outDir, "alertas.md"), "utf8"));
console.log("out/sharepoint/historial.jsonl:\n" + readFileSync(join(outDir, "sharepoint", "historial.jsonl"), "utf8"));

// Bonus 9.4: modulo/ idéntico a lo que usa la app.
const { piezasModulo } = await import("./scripts/build-modulo.js");
const divergentes = Object.entries(piezasModulo()).filter(([ruta, c]) => { try { return readFileSync(join(directory, ruta), "utf8").replace(/\r\n/g, "\n") !== c; } catch { return true; } }).map(([r]) => r);
console.log(divergentes.length ? `✗ modulo/ desactualizado: ${divergentes.join(", ")}` : "✓ modulo/ coincide con agent/prompt.md, src/knowledge y src/tools");
