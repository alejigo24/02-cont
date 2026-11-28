import { z } from "zod";
import { appendFileSync, writeFileSync } from "node:fs";
import { defineTool } from "../core/tool.js";
import { out } from "../data/paths.js";
import { daysBetween, iso, norm, parseDate, toCsv, today } from "../data/io.js";
import { cargarMensaje, clasificar, extraer, listarMensajes, OBLIGATORIOS } from "../domain/documentos.js";
import { comerciales, findComercial, sharepoint, type Contrato } from "../domain/sharepoint.js";

const MsgId = z.string().min(1).describe("Id del mensaje del buzón, p.ej. 'msg-001'");
const money = (n?: number, m = "COP") => (n == null ? "—" : `${m === "USD" ? "US$" : "$"}${Math.round(n).toLocaleString("es-CO")}`);
const auditar = (evento: string, data: Record<string, unknown>) => appendFileSync(out("auditoria.jsonl"), JSON.stringify({ ts: new Date().toISOString(), evento, ...data }) + "\n");
const estadoPorFecha = (fin?: string) => { const d = parseDate(fin); return d && d < today() ? "VENCIDO" : "VIGENTE"; };

const CamposContrato = z.object({
  numero: z.string().optional(), cliente: z.string().optional(), nit: z.string().optional(), pais: z.string().optional(),
  objeto: z.string().optional(), fechaInicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD"),
  fechaFin: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD"), valor: z.number().positive().optional(),
  moneda: z.enum(["COP", "USD"]).optional(), comercialEmail: z.string().email().optional(), renovacionAutomatica: z.enum(["SI", "NO"]).optional(),
}).describe("Solo los campos a corregir/completar respecto a la extracción automática");

export const listarBuzon = defineTool({
  name: "listar_buzon",
  description: "Lista los mensajes del buzón de contratos con remitente, asunto, fecha y adjuntos.",
  schema: z.object({}),
  run: () => listarMensajes().map((id) => { const m = cargarMensaje(id); return { id, de: m.de, asunto: m.asunto, fecha: m.fecha, adjuntos: m.adjuntos.map((a) => a.nombre) }; }),
});

export const leerMensaje = defineTool({
  name: "leer_mensaje",
  description: "Devuelve el correo completo y el texto de sus adjuntos (contrato, otrosí, cotización).",
  schema: z.object({ id: MsgId }),
  run: ({ id }) => { const m = cargarMensaje(id); return { ...m, adjuntos: m.adjuntos.map(({ ruta, ...a }) => a) }; },
});

export const clasificarMensaje = defineTool({
  name: "clasificar_mensaje",
  description: "Clasifica el mensaje (CONTRATO_NUEVO | OTROSI | COTIZACION | OTRO) con confianza y razones, verifica duplicados contra el maestro y sugiere la acción (REGISTRAR, ACTUALIZAR, DESCARTAR_DUPLICADO, RECHAZAR_NO_ES_CONTRATO, SOLICITAR_INFORMACION, ESCALAR).",
  schema: z.object({ id: MsgId }),
  run: ({ id }) => { const r = clasificar(cargarMensaje(id)); auditar("clasificacion", { id, tipo: r.tipo, accion: r.accionSugerida }); return r; },
});

export const extraerDatosContrato = defineTool({
  name: "extraer_datos_contrato",
  description: "Extrae los campos estructurados del contrato u otrosí con nivel de confianza por campo (ALTA ≥0.85, MEDIA ≥0.6, BAJA), la regla usada y la evidencia textual. Lista los campos obligatorios faltantes.",
  schema: z.object({ id: MsgId }),
  run: ({ id }) => extraer(cargarMensaje(id)),
});

export const buscarContrato = defineTool({
  name: "buscar_contrato",
  description: "Busca en el maestro de contratos (SharePoint) por número exacto o por texto (cliente, NIT, objeto, comercial).",
  schema: z.object({ numero: z.string().optional(), texto: z.string().optional() }),
  run: ({ numero, texto }) => {
    if (numero) return sharepoint.porNumero(numero) ?? { encontrado: false, numero };
    const q = norm(texto);
    const all = sharepoint.listar();
    return q ? all.filter((c) => norm(Object.values(c).join(" ")).includes(q)) : all;
  },
});

function prepararRegistro(id: string, correcciones: z.infer<typeof CamposContrato> = {}) {
  const m = cargarMensaje(id);
  const ex = extraer(m);
  const cl = clasificar(m, ex);
  if (ex.tipo !== "CONTRATO" || cl.tipo !== "CONTRATO_NUEVO") return { error: `El mensaje ${id} no es un contrato nuevo (tipo ${cl.tipo}).` };
  const c: Contrato = { ...ex.contrato, ...Object.fromEntries(Object.entries(correcciones).filter(([, v]) => v !== undefined)) } as Contrato;
  const com = findComercial(c.comercialEmail);
  if (c.comercialEmail && !com) return { error: `El comercial ${c.comercialEmail} no existe en el catálogo.` };
  c.region ??= com?.region;
  const faltan = OBLIGATORIOS.filter((k) => (c as any)[k] === undefined || (c as any)[k] === "");
  if (faltan.length) return { error: `Faltan campos obligatorios: ${faltan.join(", ")}. Solicítalos al comercial o pásalos en 'correcciones' si el usuario los confirmó.` };
  if (c.fechaInicio && c.fechaFin && c.fechaFin < c.fechaInicio) return { error: "fechaFin es anterior a fechaInicio." };
  const dup = sharepoint.similares(c);
  if (dup.length) return { error: `Posible duplicado: ya existe ${dup.map((d) => d.numero).join(", ")} en el maestro.` };
  c.estado = estadoPorFecha(c.fechaFin);
  c.fechaRegistro = iso(today());
  c.rutaDocumento = `/Contratos/${c.cliente}/${c.numero}`;
  const corregidos = Object.keys(correcciones).filter((k) => (correcciones as any)[k] !== undefined);
  return { c, ex, corregidos, m };
}

export const registrarContrato = defineTool({
  name: "registrar_contrato",
  description: "Registra un CONTRATO NUEVO en el maestro de SharePoint y archiva sus documentos en /Contratos/<cliente>/<número>. Usa los datos extraídos; 'correcciones' solo con valores confirmados por el usuario o leídos literalmente del documento. Valida obligatorios, comercial y duplicados.",
  schema: z.object({ id_mensaje: MsgId, correcciones: CamposContrato.optional() }),
  requiresConfirmation: true,
  confirmationSummary: ({ id_mensaje, correcciones }) => {
    const p = prepararRegistro(id_mensaje, correcciones);
    if ("error" in p) return `**${id_mensaje}** — ⚠ ${p.error}`;
    const { c, ex, corregidos } = p;
    const conf = (k: string) => (corregidos.includes(k) ? "✎ corregido" : ex.campos[k]?.nivel ?? "");
    return `Registrar **${c.numero}** · ${c.cliente} (NIT ${c.nit ?? "—"})\n- Objeto: ${c.objeto}\n- Vigencia: ${c.fechaInicio} → ${c.fechaFin} (${conf("fechaFin")})\n- Valor: ${money(c.valor, c.moneda)} (${conf("valor")})\n- Comercial: ${c.comercialEmail} · ${c.region ?? ""}\n- Confianza global de extracción: ${ex.confianzaGlobal}`;
  },
  run: ({ id_mensaje, correcciones }) => {
    const p = prepararRegistro(id_mensaje, correcciones);
    if ("error" in p) throw new Error(p.error);
    const { c, m, corregidos } = p;
    sharepoint.insertar(c, `${id_mensaje}${corregidos.length ? ` (corregidos: ${corregidos.join(",")})` : ""}`);
    const archivados = sharepoint.archivar([...m.adjuntos.map((a) => a.ruta)], `Contratos/${c.cliente}/${c.numero}`);
    auditar("contrato_registrado", { id_mensaje, numero: c.numero, corregidos });
    return { registrado: c, archivados };
  },
});

function prepararOtrosi(id: string, numero?: string) {
  const m = cargarMensaje(id);
  const ex = extraer(m);
  if (ex.tipo !== "OTROSI") return { error: `El mensaje ${id} no es un otrosí.` };
  const num = numero ?? (ex.campos.numero.valor as string | undefined);
  if (!num) return { error: "No se identificó el número del contrato base." };
  const actual = sharepoint.porNumero(num);
  if (!actual) return { error: `El contrato base ${num} no existe en el maestro: no se puede aplicar el otrosí. Escalar al comercial/jurídica.` };
  const cambios: Partial<Contrato> = {};
  if (ex.contrato.fechaFin && ex.contrato.fechaFin !== actual.fechaFin) cambios.fechaFin = ex.contrato.fechaFin;
  if (ex.contrato.valor && ex.contrato.valor !== actual.valor) cambios.valor = ex.contrato.valor;
  if (!Object.keys(cambios).length) return { error: "El otrosí no cambia fecha de fin ni valor respecto al maestro." };
  cambios.estado = estadoPorFecha(cambios.fechaFin ?? actual.fechaFin);
  cambios.fechaRegistro = iso(today());
  return { m, ex, actual, cambios, num };
}

export const actualizarContratoOtrosi = defineTool({
  name: "actualizar_contrato_otrosi",
  description: "Aplica un OTROSÍ a un contrato existente: actualiza fecha de fin y/o valor total en el maestro (guarda historial antes/después) y archiva el otrosí junto al contrato.",
  schema: z.object({ id_mensaje: MsgId, numero_contrato: z.string().optional().describe("Solo si no se pudo extraer del otrosí") }),
  requiresConfirmation: true,
  confirmationSummary: ({ id_mensaje, numero_contrato }) => {
    const p = prepararOtrosi(id_mensaje, numero_contrato);
    if ("error" in p) return `**${id_mensaje}** — ⚠ ${p.error}`;
    const { actual, cambios, num } = p;
    return `Actualizar **${num}** (${actual.cliente}) por otrosí\n${cambios.fechaFin ? `- Fecha fin: ${actual.fechaFin} → **${cambios.fechaFin}**\n` : ""}${cambios.valor ? `- Valor: ${money(actual.valor, actual.moneda)} → **${money(cambios.valor, actual.moneda)}**` : ""}`;
  },
  run: ({ id_mensaje, numero_contrato }) => {
    const p = prepararOtrosi(id_mensaje, numero_contrato);
    if ("error" in p) throw new Error(p.error);
    const r = sharepoint.actualizar(p.num, p.cambios, id_mensaje);
    const archivados = sharepoint.archivar(p.m.adjuntos.map((a) => a.ruta), `Contratos/${p.actual.cliente}/${p.num}/Otrosies`);
    auditar("contrato_actualizado", { id_mensaje, numero: p.num, cambios: p.cambios });
    return { ...r, archivados };
  },
});

export const archivarMensaje = defineTool({
  name: "archivar_mensaje",
  description: "Archiva un mensaje que NO genera registro (duplicado, no es contrato, pendiente de información o escalado) en la carpeta de gestión correspondiente, para trazabilidad.",
  schema: z.object({ id_mensaje: MsgId, motivo: z.enum(["DUPLICADO", "NO_ES_CONTRATO", "PENDIENTE_INFORMACION", "ESCALADO"]), nota: z.string().max(500).optional() }),
  run: ({ id_mensaje, motivo, nota }) => {
    const m = cargarMensaje(id_mensaje);
    const archivados = sharepoint.archivar(m.adjuntos.map((a) => a.ruta), `_Gestion/${motivo}/${id_mensaje}`);
    auditar("mensaje_archivado", { id_mensaje, motivo, nota });
    return { id_mensaje, motivo, archivados };
  },
});

export const reporteVencimientos = defineTool({
  name: "reporte_vencimientos",
  description: "Genera el reporte de alertas de vencimiento: contratos VIGENTES que vencen en los próximos N días (por defecto 90) agrupados en ≤30, 31–60 y 61–90 días y por comercial, más inconsistencias (marcados VIGENTE pero ya vencidos). Escribe markdown y CSV en /out/reportes/.",
  schema: z.object({ dias: z.number().int().positive().max(365).default(90) }),
  run: ({ dias }) => {
    const hoy = today();
    const filas = sharepoint.listar().map((c) => {
      const fin = parseDate(c.fechaFin);
      const restantes = fin ? daysBetween(hoy, fin) : undefined;
      const com = findComercial(c.comercialEmail);
      const nivel = restantes == null ? "SIN_FECHA" : restantes < 0 ? "VENCIDO" : restantes <= 30 ? "CRITICO (≤30)" : restantes <= 60 ? "ALTO (31–60)" : restantes <= 90 ? "MEDIO (61–90)" : restantes <= dias ? `BAJO (≤${dias})` : "OK";
      return { numero: c.numero, cliente: c.cliente, fecha_fin: c.fechaFin, dias_restantes: restantes, nivel, estado_maestro: c.estado, renovacion_automatica: c.renovacionAutomatica, valor: c.valor, moneda: c.moneda, comercial: com?.nombre ?? c.comercialEmail, email_comercial: c.comercialEmail, region: c.region };
    });
    const alertas = filas.filter((f) => f.dias_restantes != null && f.dias_restantes >= 0 && f.dias_restantes <= dias && !/vencido|terminado/i.test(f.estado_maestro ?? "")).sort((a, b) => a.dias_restantes! - b.dias_restantes!);
    const inconsistentes = filas.filter((f) => f.nivel === "VENCIDO" && /vigente/i.test(f.estado_maestro ?? ""));
    const porComercial: Record<string, typeof alertas> = {};
    alertas.forEach((a) => (porComercial[a.comercial ?? "?"] ??= []).push(a));
    const md = [
      `# Alertas de vencimiento de contratos`, ``, `Fecha de corte: ${iso(hoy)} · Ventana: ${dias} días · ${alertas.length} contrato(s) en alerta`, ``,
      `| Contrato | Cliente | Vence | Días | Nivel | Renov. auto | Comercial |`, `|---|---|---|---|---|---|---|`,
      ...alertas.map((a) => `| ${a.numero} | ${a.cliente} | ${a.fecha_fin} | ${a.dias_restantes} | ${a.nivel} | ${a.renovacion_automatica ?? ""} | ${a.comercial} |`),
      ``, `## Por comercial`, ...Object.entries(porComercial).map(([k, v]) => `- **${k}**: ${v.map((x) => `${x.numero} (${x.dias_restantes} d)`).join(", ")}`),
      ...(inconsistentes.length ? [``, `## Inconsistencias del maestro`, ...inconsistentes.map((i) => `- ${i.numero} figura VIGENTE pero venció el ${i.fecha_fin}`)] : []),
    ].join("\n");
    writeFileSync(out("reportes", "alertas-vencimiento.md"), md);
    writeFileSync(out("reportes", "alertas-vencimiento.csv"), toCsv(alertas as any));
    return { fecha_corte: iso(hoy), alertas, por_comercial: Object.fromEntries(Object.entries(porComercial).map(([k, v]) => [k, v.length])), inconsistentes, archivos: ["/out/reportes/alertas-vencimiento.md", "/out/reportes/alertas-vencimiento.csv"] };
  },
});

export const redactarRespuesta = defineTool({
  name: "redactar_respuesta",
  description: "Genera el BORRADOR de respuesta al remitente según la clasificación (registrado, actualizado, duplicado, no es contrato, falta información, escalado). No envía el correo.",
  schema: z.object({ id_mensaje: MsgId }),
  run: ({ id_mensaje }) => {
    const m = cargarMensaje(id_mensaje); const ex = extraer(m); const cl = clasificar(m, ex);
    const nombre = findComercial(m.de)?.nombre ?? "";
    const cuerpos: Record<string, string> = {
      REGISTRAR: `el contrato ${ex.contrato.numero} quedó registrado en el maestro y archivado en SharePoint.`,
      ACTUALIZAR: `el otrosí del contrato ${cl.contratoRelacionado} quedó aplicado en el maestro.`,
      DESCARTAR_DUPLICADO: `el contrato ya estaba registrado (${cl.contratoRelacionado}); no se creó un registro nuevo.`,
      RECHAZAR_NO_ES_CONTRATO: `el documento recibido es una ${cl.tipo === "COTIZACION" ? "cotización" : "comunicación"} y no un contrato firmado, por lo que no se registra en el maestro. Cuando el cliente firme, envía el contrato.`,
      SOLICITAR_INFORMACION: `para registrar el contrato nos faltan: ${ex.faltantes.join(", ")}. ${findComercial(m.de) ? "" : "Además, tu correo no está en el catálogo de comerciales: indica el comercial responsable."} Por favor envía el contrato firmado completo.`,
      ESCALAR: `el otrosí hace referencia al contrato ${cl.contratoRelacionado ?? "(no identificado)"}, que no existe en el maestro. Confirma el número o envía el contrato original.`,
    };
    return { para: m.de, asunto: `RE: ${m.asunto ?? id_mensaje}`, cuerpo: `Hola ${nombre},\n\nTe confirmamos que ${cuerpos[cl.accionSugerida]}\n\nSaludos,\nGestión de Contratos`, enviado: false, accion: cl.accionSugerida };
  },
});

export const listarComerciales = defineTool({
  name: "listar_comerciales",
  description: "Catálogo de comerciales (email, nombre, región) para resolver la autoría de los contratos.",
  schema: z.object({}),
  run: () => comerciales(),
});

export const contratosTools = [listarBuzon, leerMensaje, clasificarMensaje, extraerDatosContrato, buscarContrato, registrarContrato, actualizarContratoOtrosi, archivarMensaje, reporteVencimientos, redactarRespuesta, listarComerciales];
