/**
 * Herramientas del agente, importables sin el servidor.
 * Es un re-export de src/tools/contratos.ts: la app y el módulo usan exactamente el mismo código.
 * Cada export es { description, args (zod), execute(args, ctx) → string JSON }.
 */
export * from "../../src/tools/contratos.js";
