// Genera fixtures SIMULADOS del reto 2 (solo preparación; se reemplazan por los oficiales).
const fs = require("fs");
const R = "fixtures/reto-02";
const B = `${R}/buzon`;
fs.mkdirSync(B, { recursive: true });
const P = "@periferiaitgroup.com";

fs.writeFileSync(`${R}/comerciales.json`, JSON.stringify([
  { email: "diana.castro" + P, nombre: "Diana Castro", region: "Andina" },
  { email: "felipe.morales" + P, nombre: "Felipe Morales", region: "Caribe" },
  { email: "valentina.rios" + P, nombre: "Valentina Ríos", region: "Centroamérica" },
  { email: "santiago.herrera" + P, nombre: "Santiago Herrera", region: "Andina" },
], null, 2));

const maestro = [
  ["numero_contrato", "cliente", "nit_cliente", "pais", "objeto", "fecha_inicio", "fecha_fin", "valor", "moneda", "comercial_email", "region", "estado", "renovacion_automatica", "ruta_documento", "fecha_registro"],
  ["PER-2024-015", "Banco Andino S.A.", "860002964-4", "CO", "Fábrica de software y mantenimiento evolutivo", "2024-07-01", "2026-06-30", "1850000000", "COP", "diana.castro" + P, "Andina", "VIGENTE", "NO", "/Contratos/Banco Andino/PER-2024-015", "2024-06-25"],
  ["PER-2025-003", "Seguros del Pacífico S.A.", "890903407-9", "CO", "Pruebas automatizadas y QA", "2025-02-01", "2026-07-31", "640000000", "COP", "felipe.morales" + P, "Caribe", "VIGENTE", "SI", "/Contratos/Seguros del Pacifico/PER-2025-003", "2025-01-28"],
  ["PER-2025-021", "Retail Express S.A.S.", "901234567-1", "CO", "Soporte aplicaciones e-commerce", "2025-06-01", "2026-05-31", "420000000", "COP", "santiago.herrera" + P, "Andina", "VIGENTE", "NO", "/Contratos/Retail Express/PER-2025-021", "2025-05-20"],
  ["PER-2025-030", "Cooperativa Agro Sula", "08019012345678", "HN", "Implementación ERP agrícola", "2025-09-01", "2026-08-31", "185000", "USD", "valentina.rios" + P, "Centroamérica", "VIGENTE", "NO", "/Contratos/Agro Sula/PER-2025-030", "2025-08-20"],
  ["PER-2023-044", "Energía Caribe E.S.P.", "800123987-2", "CO", "Mesa de servicio TI", "2023-03-01", "2026-02-28", "980000000", "COP", "felipe.morales" + P, "Caribe", "VENCIDO", "NO", "/Contratos/Energia Caribe/PER-2023-044", "2023-02-20"],
  ["PER-2026-002", "Logística Istmo Corp.", "155612345-2-2019", "PA", "Integración WMS y analítica", "2026-01-15", "2027-01-14", "320000", "USD", "valentina.rios" + P, "Centroamérica", "VIGENTE", "SI", "/Contratos/Logistica Istmo/PER-2026-002", "2026-01-10"],
  ["PER-2025-012", "Universidad del Norte Andino", "890101234-5", "CO", "Licenciamiento y soporte plataforma académica", "2025-04-01", "2026-09-30", "275000000", "COP", "diana.castro" + P, "Andina", "VIGENTE", "NO", "/Contratos/U Norte Andino/PER-2025-012", "2025-03-25"],
];
fs.writeFileSync(`${R}/maestro-contratos.csv`, maestro.map((r) => r.map((c) => (/[",]/.test(c) ? `"${c}"` : c)).join(",")).join("\n") + "\n");

const msg = (id, correo, files) => {
  fs.mkdirSync(`${B}/${id}`, { recursive: true });
  fs.writeFileSync(`${B}/${id}/correo.json`, JSON.stringify(correo, null, 2));
  for (const [f, t] of Object.entries(files)) fs.writeFileSync(`${B}/${id}/${f}`, t);
};

msg("msg-001", { de: "diana.castro" + P, para: "contratos" + P, asunto: "Contrato firmado - Clínica Santa María", fecha: "2026-05-26T10:12:00-05:00", cuerpo: "Hola equipo, adjunto contrato firmado con Clínica Santa María para registrar en el maestro. Gracias.", adjuntos: ["contrato.txt"] }, {
  "contrato.txt": `CONTRATO DE PRESTACIÓN DE SERVICIOS No. PER-2026-018

Entre los suscritos, CLÍNICA SANTA MARÍA S.A.S., identificada con NIT 900456789-3, en adelante EL CLIENTE, y PERIFERIA IT GROUP S.A.S., identificada con NIT 900111222-5, en adelante EL CONTRATISTA, se celebra el presente contrato.

CLÁUSULA PRIMERA - OBJETO: Desarrollo e implementación de la plataforma de agendamiento médico y soporte evolutivo.
CLÁUSULA SEGUNDA - VALOR: El valor total del contrato es de QUINIENTOS SESENTA MILLONES DE PESOS ($560.000.000) M/CTE, más IVA.
CLÁUSULA TERCERA - PLAZO: El plazo de ejecución será de doce (12) meses contados a partir del 1 de junio de 2026, es decir, hasta el 31 de mayo de 2027.
CLÁUSULA CUARTA - FORMA DE PAGO: Pagos mensuales a 30 días.
CLÁUSULA QUINTA - RENOVACIÓN: El contrato no se renovará automáticamente.

Firmado en Bogotá, el 22 de mayo de 2026.
`,
});

msg("msg-002", { de: "felipe.morales" + P, para: "contratos" + P, asunto: "Otrosí No. 1 contrato PER-2025-003 Seguros del Pacífico", fecha: "2026-05-27T15:30:00-05:00", cuerpo: "Adjunto otrosí que amplía plazo y valor del contrato con Seguros del Pacífico.", adjuntos: ["otrosi.txt"] }, {
  "otrosi.txt": `OTROSÍ No. 1 AL CONTRATO No. PER-2025-003

Entre SEGUROS DEL PACÍFICO S.A., NIT 890903407-9, y PERIFERIA IT GROUP S.A.S., acuerdan modificar el contrato No. PER-2025-003 así:

PRIMERO: Prorrogar el plazo de ejecución hasta el 31 de enero de 2027.
SEGUNDO: Adicionar el valor del contrato en CIENTO VEINTE MILLONES DE PESOS ($120.000.000), para un valor total de SETECIENTOS SESENTA MILLONES DE PESOS ($760.000.000).
TERCERO: Las demás cláusulas permanecen sin modificación.

Firmado el 26 de mayo de 2026.
`,
});

msg("msg-003", { de: "santiago.herrera" + P, para: "contratos" + P, asunto: "RV: Contrato Universidad del Norte Andino", fecha: "2026-05-28T09:00:00-05:00", cuerpo: "Reenvío el contrato de la Universidad por si no quedó registrado.", adjuntos: ["contrato.txt"] }, {
  "contrato.txt": `CONTRATO No. PER-2025-012

Entre UNIVERSIDAD DEL NORTE ANDINO, NIT 890101234-5, en adelante EL CLIENTE, y PERIFERIA IT GROUP S.A.S.

OBJETO: Licenciamiento y soporte de la plataforma académica.
VALOR: $275.000.000 (doscientos setenta y cinco millones de pesos).
PLAZO: Desde el 1 de abril de 2025 hasta el 30 de septiembre de 2026.
`,
});

msg("msg-004", { de: "diana.castro" + P, para: "contratos" + P, asunto: "Cotización servicios cloud - Grupo Éxito Andino", fecha: "2026-05-28T11:45:00-05:00", cuerpo: "Les comparto la cotización que enviamos al cliente, para que la tengan en cuenta.", adjuntos: ["cotizacion.txt"] }, {
  "cotizacion.txt": `PROPUESTA ECONÓMICA / COTIZACIÓN No. COT-2026-077
Cliente: Grupo Comercial Andino S.A.
Servicio: Migración a nube y operación gestionada
Valor estimado: $310.000.000 + IVA
Validez de la oferta: 30 días
Esta cotización no constituye un contrato.
`,
});

msg("msg-005", { de: "carolina.mejia" + P, para: "contratos" + P, asunto: "contrato nuevo cliente", fecha: "2026-05-29T17:05:00-05:00", cuerpo: "Hola, adjunto el contrato del nuevo cliente. Saludos.", adjuntos: ["contrato.txt"] }, {
  "contrato.txt": `CONTRATO DE SERVICIOS

Entre TRANSPORTES DEL SUR LTDA. y PERIFERIA IT GROUP S.A.S. se acuerda:

OBJETO: Soporte y mantenimiento de la aplicación de rastreo de flota.
VALOR: Según órdenes de servicio mensuales.
VIGENCIA: Un año a partir de la firma.

Firma: ______________________
`,
});

msg("msg-006", { de: "valentina.rios" + P, para: "contratos" + P, asunto: "Otrosí 2 - contrato PER-2024-099 Café Volcán", fecha: "2026-05-30T08:20:00-05:00", cuerpo: "Adjunto otrosí para actualizar el maestro.", adjuntos: ["otrosi.txt"] }, {
  "otrosi.txt": `OTROSÍ No. 2 AL CONTRATO No. PER-2024-099

Entre CAFÉ VOLCÁN S.A., y PERIFERIA IT GROUP S.A.S. acuerdan:
PRIMERO: Prorrogar el plazo hasta el 30 de junio de 2027.
`,
});

fs.writeFileSync(`${R}/ESPERADO.md`, `# Fixtures SIMULADOS (preparación)
- msg-001: contrato nuevo completo → registrar (confianza alta)
- msg-002: otrosí sobre contrato existente → actualizar fecha_fin y valor
- msg-003: contrato ya existente en el maestro → DUPLICADO, no registrar
- msg-004: cotización → no es contrato, no registrar (responder al comercial)
- msg-005: contrato incompleto (sin número, NIT, valor ni fechas) y remitente fuera del catálogo → confianza baja, pedir información
- msg-006: otrosí de contrato inexistente en el maestro → rechazar / escalar
`);
console.log("ok");
