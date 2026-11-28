# SOLUCIÓN — Reto 2: Agente de Contratos (punto único de recepción)

> Agente conversacional en TypeScript (Node 20+) que recibe los correos de los comerciales, clasifica cada mensaje, extrae los datos del contrato con niveles de confianza, registra o actualiza el maestro de SharePoint (simulado), archiva los documentos y genera alertas de vencimiento.

- **URL pública:** `<<pegar URL de Railway>>`
- **Repositorio:** `<<pegar URL de GitHub>>`
- **Verificación sin LLM:** `npm run demo`

---

## 1. Arquitectura

```
Frontend (public/index.html)  chat · tool calls · tarjeta de confirmación · costo
        │  /api/chat  /api/confirm
Backend Hono (src/server.ts)
  ├─ src/core/agent.ts      ciclo del agente con Claude + pausa human-in-the-loop
  ├─ src/core/tool.ts       herramientas zod → JSON Schema, validación de entrada
  ├─ agent/prompt.md        system prompt separado del código
  ├─ src/tools/contratos.ts 11 herramientas tipadas
  └─ src/domain/
       documentos.ts        buzón · clasificador · extractor con confianza por campo
       sharepoint.ts        lista "Maestro" + biblioteca de documentos (mock) · catálogo de comerciales
fixtures/reto-02/           maestro congelado al 30-may-2026 · comerciales · buzón msg-001..006
out/sharepoint/             copia de trabajo del maestro, historial, documentos archivados
out/reportes/               alertas de vencimiento (md + csv)
```

**Principio:** el LLM conversa, explica y completa huecos con evidencia; las reglas (clasificación, extracción base, duplicados, obligatorios, vencimientos) son código determinista y auditable. Toda escritura en el maestro pasa por **confirmación humana** y por una **revalidación dentro de la herramienta**.

## 2. Ciclo del agente

1. `POST /api/chat` → `Agent.loop` llama al proveedor elegido: Claude `claude-opus-5-5` (thinking adaptativo, system prompt en caché) o Gemini.
2. Herramientas de lectura (clasificar, extraer, buscar, reporte, archivar en gestión, borrador) se ejecutan y su resultado vuelve al modelo.
3. Herramientas de escritura en el maestro (`registrar_contrato`, `actualizar_contrato_otrosi`) **pausan** el ciclo: el frontend muestra una tarjeta con los datos que se escribirán (con su confianza o antes → después).
4. `POST /api/confirm` aprueba o rechaza. Si se rechaza, el modelo recibe el comentario como resultado de error y replantea.
5. Fin en `end_turn`, con tope de 15 iteraciones, costo acumulado visible y errores de API manejados sin perder el historial.

## 3. Clasificación y extracción con confianza

**Clasificador (determinista, con puntaje):** combina el nombre del adjunto (`contrato.txt`, `otrosi.txt`, `cotizacion.txt`) con señales del texto ("cláusula", "objeto", "otrosí", "prórroga", "no constituye un contrato", "validez de la oferta"). Devuelve tipo, confianza, razones y **acción sugerida**:

| Acción | Cuándo |
|---|---|
| REGISTRAR | Contrato nuevo, todos los obligatorios presentes, sin duplicado |
| ACTUALIZAR | Otrosí cuyo contrato base existe en el maestro |
| DESCARTAR_DUPLICADO | Mismo número, o mismo cliente/NIT con mismo objeto o fechas |
| RECHAZAR_NO_ES_CONTRATO | Cotización, propuesta u otro |
| SOLICITAR_INFORMACION | Contrato con obligatorios faltantes o comercial desconocido |
| ESCALAR | Otrosí de un contrato inexistente |

**Extractor:** por cada campo devuelve `valor`, `confianza` (0–1), `nivel` (ALTA ≥ 0,85 · MEDIA ≥ 0,6 · BAJA), la `regla` usada y la `evidencia` textual. Ejemplos: número con etiqueta "Contrato No." = 0,95; código sin etiqueta = 0,65; fecha fin calculada a partir de inicio + plazo = 0,70; renovación sin cláusula = 0,50. La **confianza global** es el mínimo de los obligatorios.

**Obligatorios para registrar:** número, cliente, objeto, fecha de inicio, fecha de fin, valor y comercial (resuelto desde el remitente contra `comerciales.json`).

**Por qué no "solo LLM":** el extractor determinista hace la demo reproducible y da una línea base medible. El LLM agrega valor en los huecos (lee el texto y propone `correcciones`), pero esas correcciones quedan marcadas como "✎ corregido" en la tarjeta de confirmación y en el historial.

## 4. Resultado de `demo.ts`

| Mensaje | Tipo | Acción | Resultado |
|---|---|---|---|
| msg-001 | CONTRATO_NUEVO | REGISTRAR | PER-2026-018 registrado y archivado |
| msg-002 | OTROSI | ACTUALIZAR | PER-2025-003: fin 2026-07-31 → 2027-01-31; valor 640 M → 760 M |
| msg-003 | CONTRATO_NUEVO | DESCARTAR_DUPLICADO | Ya existe PER-2025-012 |
| msg-004 | COTIZACION | RECHAZAR_NO_ES_CONTRATO | Archivado en gestión |
| msg-005 | CONTRATO_NUEVO | SOLICITAR_INFORMACION | Faltan número, fechas, valor y comercial |
| msg-006 | OTROSI | ESCALAR | Contrato base PER-2024-099 no existe |

> `<<actualizar con la salida real sobre los fixtures oficiales>>`

También prueba: que reprocesar un mensaje no duplica, que zod rechaza entradas inválidas, que no se registra un contrato incompleto y que no se aplica un otrosí huérfano. Al final genera las alertas de vencimiento.

## 5. Alertas de vencimiento

- Fecha de corte = `FECHA_REFERENCIA` (2026-05-30, la fecha en que se congeló el maestro). Así el reporte es reproducible.
- Niveles: **CRÍTICO ≤30 días**, **ALTO 31–60**, **MEDIO 61–90**; incluye renovación automática y comercial responsable, agrupado por comercial.
- Detecta **inconsistencias**: contratos marcados VIGENTE con fecha de fin pasada.
- Salida: `out/reportes/alertas-vencimiento.md` y `.csv`, enlazables desde el chat.
- En producción: job diario (cron) que envía a cada comercial su lista (Graph `sendMail` o Teams) y al líder comercial un consolidado.

## 6. Decisiones de diseño

- **Copia de trabajo del maestro.** El CSV entregado no se toca; las escrituras van a `out/sharepoint/` con `historial.jsonl` (antes/después, origen). `sharepoint.reset()` vuelve al estado inicial.
- **Mapeo de columnas por alias.** El maestro se lee y se escribe respetando el encabezado original del CSV. Si el oficial usa `fecha_vencimiento` en vez de `fecha_fin`, funciona igual.
- **Duplicados por más que el número.** Mismo NIT o cliente con el mismo objeto o las mismas fechas cuenta como duplicado: cubre reenvíos ("RV:") y contratos sin número.
- **Otrosí ≠ contrato nuevo.** Solo actualiza fecha de fin y valor total, conserva el resto y guarda el historial.
- **Archivo ordenado.** `Documentos/Contratos/<cliente>/<número>/` (y `/Otrosies`), y `_Gestion/<motivo>/<mensaje>` para lo que no genera registro.
- **Borradores, no envíos.** El agente nunca envía correos; deja el borrador para un humano.

## 7. Análisis de costos del modelo

Supuestos por mensaje procesado en chat: ~4 llamadas, ~7.000 tokens de entrada por llamada (60 % desde caché) y ~800 de salida por llamada.

| Modelo | $/MTok entrada · salida | Por mensaje | 500 mensajes/mes |
|---|---|---|---|
| Claude Opus 5.5 (actual) | 4 · 20 | ≈ $0,11 | ≈ $55 |
| Claude Sonnet 5.5 | 2 · 10 | ≈ $0,055 | ≈ $28 |
| Claude Haiku 5.5 | 0,10 · 0,50 | ≈ $0,003 | ≈ $1,5 |
| Gemini 4 Hydrogen (tier pago) | 1,50 · 7,50 | ≈ $0,04 | ≈ $21 |
| Gemini 3.5 Flash-Lite (tier pago) | 0,30 · 2,50 | ≈ $0,011 | ≈ $5,5 |
| Gemini (tier gratuito de AI Studio, el configurado) | 0 · 0 | $0 (con límites de tasa) | $0 |

**Proveedor alternativo: Gemini.** El agente funciona igual con Google Gemini (`LLM_PROVIDER=gemini`), que se elige por conversación en el selector del chat. La capa `src/core/llm.ts` abstrae el proveedor: las herramientas, la confirmación humana y el frontend no cambian. Con el tier gratuito de AI Studio el costo es $0 (precios de referencia en tier pago, según aistudio.google.com/docs/pricing a noviembre de 2026: `gemini-4-hydrogen` $1,50 · $7,50; `gemini-3.8-flash` $0,75 · $3,75 hasta el 31-dic-2026; `gemini-3.5-flash-lite` $0,30 · $2,50; los Gemini 4 más caros, Carbon/Argon $2 · $10, que suben a $4 · $20 desde el 1-dic-2026, y Neon $3 · $15, no están en el tier gratuito y no se usan), a cambio de límites de solicitudes por minuto y por día (por eso las keys rotan ante un 429) y de que Google puede usar los datos del tier gratuito para mejorar sus productos. En producción con datos reales de clientes, conviene un tier pago o Vertex AI, o Claude con un acuerdo empresarial.

- Costo en vivo en el encabezado del chat.
- El reporte de vencimientos diario **no usa LLM** (es la herramienta llamada por un cron).
- Optimización: clasificación y extracción base sin LLM; el modelo solo interviene en casos con campos de confianza media o baja. Con Haiku para el triage y Opus solo para casos dudosos, el costo baja sin perder calidad donde importa.

## 8. Propuesta de regla de gobierno para el manejo corporativo de contratos (obligatoria)

**Regla: "Ningún contrato existe para Periferia hasta que está en el maestro, y solo entra por la ventanilla única."**

1. **Ventanilla única.** Todo contrato, otrosí, renovación o terminación firmado se envía a `contratos@periferiaitgroup.com` en un plazo máximo de **3 días hábiles** desde la firma. No se aceptan registros por chat, carpetas personales ni enlaces.
2. **Responsable único.** Cada contrato tiene un **comercial responsable** del catálogo. Si el comercial sale de la compañía, el líder comercial reasigna sus contratos en un plazo de 5 días.
3. **Mínimos de calidad para registrar:** documento firmado por ambas partes, número único con formato `PER-AAAA-NNN`, NIT del cliente, objeto, fecha de inicio y de fin, valor y moneda. Si falta algo → estado *Pendiente de información* y el comercial tiene 5 días hábiles para completarlo.
4. **Cotizaciones y propuestas no son contratos.** Se gestionan en el CRM, nunca en el maestro.
5. **Otrosíes:** solo sobre contratos registrados y referenciando su número; se archivan con el contrato base y dejan historial antes/después.
6. **Validación humana obligatoria** para crear o modificar registros (el agente propone y una persona de Gestión de Contratos confirma). Lo que se extrajo con confianza media o baja se verifica contra el documento.
7. **Vencimientos:** alertas automáticas a 90, 60 y 30 días al comercial y a su líder. A los 30 días sin decisión (renovar, terminar u otrosí) se escala a la Gerencia Comercial. Los contratos con renovación automática requieren decisión explícita de "no renovar" antes del plazo de preaviso.
8. **Fuente de verdad y auditoría:** SharePoint es el maestro oficial; ningún área lleva una copia propia. Cada cambio queda con quién, cuándo, desde qué mensaje y qué cambió. El acceso de edición se limita a Gestión de Contratos; los comerciales solo leen.
9. **Indicadores mensuales:** % de contratos registrados en ≤3 días, % de registros con datos completos al primer envío, número de duplicados o rechazos por comercial, y contratos vencidos sin decisión (meta: 0).
10. **Confidencialidad:** los contratos se clasifican como *Confidencial*; el agente solo lee el buzón corporativo y nunca envía documentos fuera del dominio.

## 9. Consideraciones de producción

- **Protección del despliegue público:** las keys solo viven en variables del servidor (nunca llegan al navegador ni al repositorio). Para que un tercero no agote la cuota usando el chat: límite de mensajes por IP y global por hora (`RATE_LIMIT_PER_HOUR`, `RATE_LIMIT_GLOBAL_PER_HOUR`), límite de sesiones nuevas, mensajes de máximo 4.000 caracteres y código de acceso opcional (`ACCESS_CODE`) que entrega una cookie HttpOnly firmada con HMAC y también protege los archivos de `/out`. Implementado en `src/core/guard.ts`.
- **Ingesta real:** Microsoft Graph (suscripción a `/users/{buzón}/messages` con webhooks) y adjuntos PDF/Word → texto (Document Intelligence o Claude con PDF), manteniendo el extractor determinista como validación cruzada.
- **SharePoint real:** Graph `/sites/{id}/lists/{list}/items` (con `If-Match`/ETag para evitar escrituras concurrentes) y `/drives/{id}/root:/Contratos/...:/content` para documentos. Autenticación con aplicación de Entra ID (`Sites.Selected`).
- **Idempotencia:** `internetMessageId` del correo como clave de procesamiento.
- **Persistencia** de sesiones y pendientes (Redis o Postgres); SSO para el chat; roles (solo Gestión de Contratos confirma).
- **Evaluación continua:** `demo.ts` en CI, más un set etiquetado de contratos reales anonimizados para medir precisión por campo.

## 10. Cómo ejecutar

```bash
npm install
cp .env.example .env     # ANTHROPIC_API_KEY
npm run demo             # determinista, sin LLM
npm run dev              # http://localhost:3000
```

Despliegue en Render: Build `npm ci` · Start `npx tsx src/server.ts` · variables `ANTHROPIC_API_KEY` y `FECHA_REFERENCIA=2026-05-30`.
