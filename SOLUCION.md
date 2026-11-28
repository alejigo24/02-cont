# SOLUCIÓN — Reto 02 · Agente conversacional "Registro de Contratos Vigentes"

- **Link de prueba:** https://02-cont-production.up.railway.app (código de acceso en el [README](README.md))
- **Repositorio:** https://github.com/alejigo24/02-cont
- **Verificación sin modelo:** `npm install && npm run demo`

---

## 1. Problema en una frase

Desde el 2026-05-30 los contratos firmados no llegan de forma confiable al maestro corporativo: **Gestión de Contratos** no sabe qué está vigente, **Gerencia** se entera tarde de vencimientos y pólizas pendientes, y **Facturación** factura contra contratos que no existen en el registro.

## 2. Arquitectura

```
┌───────────────────────┐   HTTP (JSON)   ┌──────────────────────────────────────────────────────┐
│ Front: public/        │ ──────────────▶ │ Backend: src/server.ts (Hono, Node 20+)              │
│ - historial del chat  │ ◀────────────── │  ├─ src/core/agent.ts   ciclo del agente (tope 25)   │
│ - tarjeta por tool    │                 │  ├─ src/llm/            adaptador LLM (interfaz +    │
│   call (args/result)  │                 │  │                      Gemini + Claude)             │
│ - tarjeta naranja de  │                 │  ├─ src/core/confirmaciones.ts  CA3 (doble barrera)  │
│   revisión/confirmar  │                 │  ├─ src/core/guard.ts   código de acceso + límites   │
└───────────────────────┘                 │  └─ src/tools/contratos.ts  herramientas contratos_* │
                                          │        ├─ src/domain/extraccion.ts  buzón + extracción│
                                          │        └─ src/domain/maestro.ts  RN1–RN7, registro,   │
                                          │                                  historial, alertas   │
                                          └──────────┬─────────────────────────┬────────────────┘
                                                     │                         │
                                        fixtures/reto-02 (solo lectura)   out/ (escritura)
                                                                          ├─ sharepoint/maestro-contratos.csv
                                                                          ├─ sharepoint/Contratos/<año>/<cliente>/
                                                                          ├─ sharepoint/historial.jsonl
                                                                          ├─ procesados.json · log.jsonl
                                                                          └─ alertas.md
```

| Qué | Dónde |
|---|---|
| **Comportamiento** | `agent/prompt.md` |
| **Conocimiento** (esquema del maestro, RN1–RN7, alertas) | `src/knowledge/registro-contratos.md` (se concatena al system prompt) |
| **Ejecución** (lo único que produce valores) | `src/tools/contratos.ts` → `src/domain/*` |

API: `POST /api/session`, `POST /api/chat` → `{ reply, toolCalls[], needsConfirmation, events[] }`, `GET /api/sessions/:id`, `GET /api/health` → `{ ok, provider, model }`.

## 3. Ciclo del agente

Mismo núcleo probado en el reto 03 (`src/core/agent.ts`): bucle modelo → herramientas → modelo con **tope de 25 iteraciones** (`MAX_ITERACIONES`) y **tope de tokens por sesión** (`MAX_TOKENS_SESION`); argumentos validados con zod antes de ejecutar; herramientas que devuelven `{ ok, data | error }` y nunca lanzan; cada llamada en el chat, en `GET /api/sessions/:id` y en `out/log.jsonl` (RN7). Errores del proveedor se muestran en lenguaje claro y la sesión sigue.

**Confirmación humana (RN5 / CA3) con doble barrera:** si `contratos_validar` devuelve `requiere_revision`, el mensaje queda pendiente en la sesión y el agente termina el turno preguntando (el front muestra una tarjeta naranja). Solo el siguiente mensaje del usuario lo confirma; `contratos_registrar(confirmado=true)` verifica en el servidor que esa confirmación existió. Si el usuario corrige valores, se aplican **solo** a los campos que estaban en revisión.

## 4. Elección del modelo

Gemini `gemini-4-hydrogen` (tier gratuito de AI Studio) con respaldo automático a `gemini-3.5-flash-lite` / `gemini-3.8-flash` ante saturación y rotación de keys ante 429; Claude (`claude-opus-5-5`) seleccionable en el chat. La extracción es determinista, así que el modelo solo orquesta y redacta.

| Modelo | USD / 1M tokens | Por mensaje procesado (≈ 12k entrada · 1,5k salida) | 500 mensajes/mes |
|---|---|---|---|
| gemini-4-hydrogen (tier gratuito, el configurado) | 0 · 0 | $0 (con límites de tasa) | $0 |
| gemini-4-hydrogen (tier pago) | 1,50 · 7,50 | ≈ $0,03 | ≈ $15 |
| gemini-3.5-flash-lite (tier pago) | 0,30 · 2,50 | ≈ $0,008 | ≈ $4 |
| Claude Opus 5.5 | 4 · 20 | ≈ $0,08 | ≈ $40 |

## 5. Estrategia de extracción

Determinista sobre `contrato.txt` / `otrosi.txt` (`src/domain/extraccion.ts`), un campo a la vez, cada uno con `{ valor, confianza, fuente }`:

| Campo | Cómo | Confianza |
|---|---|---|
| `id_contrato` | `CONTRATO … No. CT-2026-015` (también "CONTRATO MARCO", y "OTROSÍ … AL CONTRATO … No.") | 1.0 |
| `cliente`, `nit_cliente` | Primera parte tras "Entre (los suscritos,) …, identificada con NIT/RUC/RTN …"; NIT sin DV ni puntos | 0.9 / 1.0 |
| `pais` | NIT → CO, RUC 13 dígitos → EC, RUC 11 → PE, RTN → HN; si no, domicilio | 0.95 (0.7 por domicilio) |
| `objeto` | Cláusula OBJETO, sin el verbo inicial, ≤ 200 caracteres | 0.9 |
| `valor`, `moneda` | Cifra entre paréntesis `(COP $265.000.000)` / `(USD 120,000.00)`; separadores según moneda. "No tiene un valor determinado" → `valor 0`, `valor_indeterminado` | 0.95 · **0.6** si indeterminado |
| `fecha_inicio` / `fecha_fin` | "desde el primero (1) de agosto de 2026 hasta el …" | 0.95 |
| … plazo en meses | inicio = fecha de firma (si solo hay mes, día 1 → 0.8); fin = inicio + N meses − 1 día | **0.6** (derivada) |
| `requiere_poliza`, `tipo_poliza` | Cláusula GARANTÍAS: cumplimiento, responsabilidad civil, calidad, salarios | 0.9 (0.8 si es condicional por orden de servicio) |

- Umbral: **< 0.8 → `requiere_revision`**. Ausente → `null` con confianza 0 (nunca inventado).
- **Otrosí:** solo trae lo que modifica (valor, fecha_fin); objeto, inicio y póliza se heredan del maestro y no se exigen.
- **Dónde entra el modelo:** explicar, pedir confirmación y transcribir las correcciones del usuario a `contratos_registrar`. **Dónde no:** no decide la clasificación ni escribe valores sin que pasen por `contratos_validar`.

**Resultado de `demo.ts` con los fixtures:**

| Mensaje | Clasificación | Revisión | Acción |
|---|---|---|---|
| msg-001 | nuevo | — | CT-2026-015 registrado, póliza cumplimiento `pendiente` |
| msg-002 | nuevo | — | CT-2026-016 registrado, `no_aplica` |
| msg-003 | actualizacion (otrosí) | — | CT-2026-011: valor 350.000 → 520.000 PEN, fin 2027-05-01 → 2027-11-01, historial |
| msg-004 | duplicado | — | Sin escritura (RN1) |
| msg-005 | rechazado | — | Cotización, sin contrato (RN4) |
| msg-006 | nuevo | valor, fecha_fin | Sin registrar en la 1.ª pasada; tras confirmación → CM-2026-03. Remitente desconocido reportado |

## 6. Regla de gobierno para el manejo corporativo de contratos

1. **Canal único:** `contratos@periferia-ficticia.com`, administrado por **Gestión de Contratos** (dueño del proceso), con el agente como primer receptor. Ningún otro canal (chat, carpetas personales) cuenta como entrega.
2. **Obligación del comercial:** enviar el **PDF firmado por ambas partes** del contrato, cada **otrosí** y el **acta de terminación**, dentro de **3 días hábiles desde la firma**, con asunto `CONTRATO | <Cliente> | <N.º contrato>` (o `OTROSÍ` / `TERMINACIÓN`). Sin registro en el maestro no se habilita la facturación.
3. **Acuse automático:** el agente responde en **menos de 1 hora hábil** con el resultado: registrado (id, ruta, estado de póliza), actualizado, duplicado, rechazado (motivo) o "en revisión" con los campos de baja confianza.
4. **Excepciones y escalamiento:** contrato sin firmar o sin valor/plazo identificable → se rechaza o queda en revisión y se devuelve al comercial; si no se corrige en 5 días hábiles, escala a su **gerente comercial**; contratos con póliza pendiente a más de 15 días del inicio escalan a **Jurídica**.
5. **Cierre del gap (junio–agosto 2026):** campaña única de 2 semanas: Facturación entrega la lista de clientes facturados en el periodo; cada comercial reenvía al buzón los contratos de su cartera; el agente los procesa en lote (los duplicados no ensucian el maestro) y Gestión de Contratos concilia lo faltante contra facturación.
6. **Indicador mensual:** **% de contratos facturados que existen en el maestro** (meta ≥ 98 %), más el tiempo medio firma → registro (meta ≤ 3 días hábiles).

## 7. Decisiones y trade-offs

| Decisión | Alternativa descartada | Por qué |
|---|---|---|
| Extracción **determinista** con confianza por campo | Pedirle al modelo que extraiga todo | Reproducible, probable sin modelo (demo.ts) y sin datos inventados; la confianza es explicable por regla. |
| Las herramientas **releen el buzón** y solo aceptan correcciones del usuario en campos en revisión | Registrar el `contrato` que manda el modelo | El modelo no puede colar un valor que no pasó por validación. |
| Otrosí = actualización que **hereda** los campos que no trae | Exigir todos los campos y mandarlo a revisión | El otrosí solo modifica cláusulas; pedir revisión de campos ausentes sería ruido. |
| Similitud de objeto por **coeficiente de Dice** sobre bigramas | Embeddings / modelo | Sin dependencias ni costo, determinista; suficiente para "mismo NIT + objeto casi igual". |
| Sesiones en memoria y maestro en CSV | Base de datos | El PRD lo permite; simplicidad. |

### Dependencias y por qué

| Dependencia | Para qué / alternativa descartada |
|---|---|
| `zod` | Obligatorio por el PRD: esquemas de argumentos de herramientas, del paquete/payload y validación antes de ejecutar. |
| `hono + @hono/node-server` | Servidor HTTP mínimo (≈ 15 kB), tipado, con middleware para el código de acceso y límites; corre igual en Node y Bun. Descartado Express (más pesado, sin tipos nativos) y Next.js (innecesario para una API + HTML plano). |
| `@google/genai` | SDK oficial de Gemini (proveedor por defecto, tier gratuito): function calling y manejo de errores tipados (429/503) para rotar keys y modelos. |
| `@anthropic-ai/sdk` | SDK oficial de Claude, proveedor alternativo seleccionable; demuestra que el adaptador `src/llm/` desacopla el proveedor del ciclo. |
| `tsx + typescript` | Ejecutar TypeScript sin paso de compilación (`npm run dev`, `npm run demo`) y `tsc --noEmit` para verificar tipos en modo estricto. |

Sin base de datos ni frameworks de agentes: el ciclo del agente son ~150 líneas propias en `src/core/agent.ts`, para poder explicar cada línea.

## 8. Supuestos

- La contraparte es la **primera parte** del contrato (EL CONTRATANTE); Periferia es siempre EL CONTRATISTA.
- `cliente` en una actualización conserva el nombre del maestro; en un nuevo se normaliza desde mayúsculas ("INDUSTRIAS DELTA S.A.S." → "Industrias Delta S.A.S.").
- Contrato marco con pólizas solo para órdenes > 100 M: se registra `requiere_poliza = true` (cumplimiento) con confianza 0.8, para que gerencia lo vea en alertas.
- Si la firma solo trae mes y año, `fecha_inicio` = día 1 de ese mes (confianza 0.8) y la `fecha_fin` derivada queda en revisión.
- Los otrosíes se archivan junto al contrato original (`<id>-otrosi.txt`) y la fila conserva la ruta del contrato.
- `fecha_registro` = fecha del sistema al registrar; `alertas` recibe `hoy` como argumento.
- Duplicados y rechazados se marcan en `procesados.json` al pasar por `contratos_registrar` (no escriben en el maestro).

## 9. Cobertura

| HU | Estado | Notas / qué falta para producción |
|---|---|---|
| HU-1 Leer buzón | ✅ | Lista no procesados con `tiene_contrato`. Producción: Microsoft Graph sobre el buzón real. |
| HU-2 Extraer | ✅ | Confianza por campo; `contratos_leer_pdf` (P1) no implementada. |
| HU-3 Validar y clasificar | ✅ | RN1–RN5, comercial resuelto, remitente desconocido reportado. |
| HU-4 Registrar y archivar | ✅ | Maestro, archivo por año/cliente, historial, procesados. Producción: SharePoint vía Graph. |
| HU-5 Alertar | ✅ | `out/alertas.md` con las 3 secciones. |
| HU-6 Errores | ✅ | `{ ok:false, error }`; un mensaje malo no aborta el lote. |
| Front / API / CA1–CA5 | ✅ | Tool calls visibles, revisión resaltada, `/api/sessions/:id`, topes configurables. |
| Bonus `modulo/` | ✅ | Generado de las mismas fuentes; demo.ts verifica que no diverja. |

## 10. Uso de IA

- **Asistente:** Claude Code (Claude Opus 5.5) como par de programación.
- **Revisión independiente:** Antigravity (agente de IA de Google) para auditar la calidad del código y el cumplimiento frente al PRD, por separado del asistente que construyó: ejecutó typecheck, `demo.ts`, revisión de fixtures, historial Git y pruebas contra el link desplegado. Sus hallazgos se verificaron uno a uno; los válidos se corrigieron (confirmación explícita más estricta, registro de intentos bloqueados/pendientes, textos del dominio en el front, rutas del módulo, justificación de dependencias, casos borde) y quedan en el historial de commits.
- **Antes de la prueba** (solo con los PDF de instrucciones): base propia del agente (ciclo, adaptadores LLM, chat, despliegue, protección). Visible en el historial.
- **Durante la prueba:** se reutilizó el núcleo ya adaptado al PRD en el reto 03 (contrato de herramientas, CA3, topes, log) y se escribieron con la IA la extracción, RN1–RN7, el registro/historial, las alertas, la demo, esta documentación y el módulo.
- **Descartado:** (1) el clasificador/extractor genérico de la base preparada (no coincidía con el esquema 7.2 ni con RN1–RN7); (2) confirmación por botón que ejecutaba la herramienta (no cumple CA3); (3) que el modelo pudiera sobrescribir cualquier campo al confirmar → solo los campos en revisión; (4) dejar `moneda` en revisión en el contrato marco → se toma de la mención "COP" del texto.

## 11. Riesgos de producción y mitigación

| Riesgo | Mitigación |
|---|---|
| Formatos de contrato distintos a los de los fixtures | Confianza baja → revisión humana; ampliar patrones con cada caso; P1: modelo como extractor de segunda opinión que también pasa por validar. |
| PDF escaneados | OCR (fuera de alcance) antes de extraer; confianza máxima 0.7 para texto OCR. |
| Duplicados por reenvíos | RN1/RN2 + `procesados.json`; en producción, hash del documento. |
| Prompt injection en correos | Documentos tratados como datos; las decisiones están en código. |
| Abuso del link / gasto de la clave | Código de acceso, límites por IP y global, topes de iteraciones y tokens. |
| Escrituras concurrentes en SharePoint | Bloqueo por fila / ETag de Graph; historial append-only. |
| Datos de clientes en un LLM de tier gratuito | Tier pago / Vertex AI o Claude con acuerdo empresarial. |
