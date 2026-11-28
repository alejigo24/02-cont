/**
 * Genera modulo/ (bonus PRD 9.4) a partir de las MISMAS fuentes que usa la app:
 *   agent/prompt.md                  → modulo/agent.md (frontmatter + system prompt)
 *   src/knowledge/registro-contratos.md  → modulo/skill/registro-contratos/SKILL.md
 *   src/tools/contratos.ts                  → modulo/tools/contratos.ts (re-export, no copia)
 *   npx tsx scripts/build-modulo.ts           genera
 *   npx tsx scripts/build-modulo.ts --check   falla si modulo/ quedó desactualizado (lo usa demo.ts)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = process.cwd();
const leer = (p: string) => readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");

export function piezasModulo(): Record<string, string> {
  return {
    "modulo/agent.md": `---
description: Agente de contratos vigentes — lee el buzón, extrae datos del contrato con confianza, clasifica (nuevo/actualización/duplicado/rechazado), registra en el maestro y genera alertas.
mode: primary
permission:
  edit: deny
  bash: deny
---

${leer("agent/prompt.md")}`,
    "modulo/skill/registro-contratos/SKILL.md": `---
name: registro-contratos
description: Conocimiento del proceso de registro de contratos vigentes de Periferia (esquema del maestro, reglas RN1–RN7, pólizas y alertas). Úsalo al clasificar o registrar un contrato.
---

${leer("src/knowledge/registro-contratos.md")}`,
    "modulo/tools/contratos.ts": `/**
 * Herramientas del agente, importables sin el servidor.
 * Es un re-export de src/tools/contratos.ts: la app y el módulo usan exactamente el mismo código.
 * Cada export es { description, args (zod), execute(args, ctx) → string JSON }.
 */
export * from "../../src/tools/contratos.js";
`,
  };
}

if (process.argv[1]?.includes("build-modulo")) {
  const check = process.argv.includes("--check");
  let desactualizado = false;
  for (const [ruta, contenido] of Object.entries(piezasModulo())) {
    const f = join(root, ruta);
    const actual = existsSync(f) ? readFileSync(f, "utf8").replace(/\r\n/g, "\n") : null;
    if (actual === contenido) continue;
    desactualizado = true;
    if (!check) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, contenido); console.log(`✓ ${ruta}`); }
    else console.log(`✗ ${ruta} desactualizado (npx tsx scripts/build-modulo.ts)`);
  }
  if (check && desactualizado) process.exit(1);
  if (!desactualizado) console.log("modulo/ al día con agent/prompt.md, src/knowledge y src/tools");
}
