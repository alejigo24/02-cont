import type { AnyTool } from "../core/tool.js";
import { contratosTools } from "./contratos.js";

export const tools = contratosTools as unknown as AnyTool[];

export const APP = {
  title: "Agente de Contratos",
  subtitle: "Reto 2 · Periferia IT Group — recepción, extracción, registro en SharePoint y alertas de vencimiento",
  suggestions: [
    "¿Qué hay en el buzón?",
    "Procesa el msg-001",
    "Procesa todo el buzón y dame un resumen",
    "¿Qué contratos vencen en los próximos 90 días?",
    "Busca los contratos de Felipe Morales",
  ],
};
