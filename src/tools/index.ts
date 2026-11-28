import { registrar } from "../core/tool.js";
import * as contratos from "./contratos.js";

/** Cada export de src/tools/contratos.ts queda registrado como contratos_<export>. */
export const tools = registrar("contratos", contratos);

export const APP = {
  title: process.env.APP_TITLE ?? "Agente de Contratos Vigentes",
  subtitle: process.env.APP_SUBTITLE ?? "Buzón único → extracción con confianza → maestro SharePoint (simulado) → alertas",
  suggestions: [
    "¿Qué mensajes hay en el buzón?",
    "Procesa el msg-001",
    "Procesa todos los mensajes del buzón y dime qué quedó registrado",
    "Procesa el msg-006",
    "Genera las alertas con fecha 2026-09-01",
  ],
};
