import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** CA4 / RN7 · cada llamada a herramienta queda en out/log.jsonl. */
export function registrarLog(directory: string, entrada: { sessionId: string; herramienta: string; args: unknown; ok: boolean; resumen: string; mensaje_id?: string }) {
  const dir = join(directory, process.env.OUT_DIR ?? "out");
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, "log.jsonl"), JSON.stringify({ ts: new Date().toISOString(), ...entrada }) + "\n");
}
