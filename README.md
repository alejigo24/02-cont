# Agente de Contratos Vigentes — Reto técnico 02

Agente conversacional que atiende el buzón único de contratos: clasifica cada correo, extrae los datos del contrato con nivel de confianza por campo, lo registra o actualiza en el maestro (SharePoint simulado), archiva el documento, deja historial y genera alertas de vencimiento y pólizas. Los campos de baja confianza se confirman con el usuario.

## Link de prueba

- **URL:** https://02-cont-production.up.railway.app
- **Código de acceso:** `<<CODIGO_DE_ACCESO>>`
- Prompts sugeridos: `Procesa todos los mensajes del buzón y dime qué quedó registrado`, luego `Procesa el msg-006` y `confirmo`, y `Genera las alertas con fecha 2026-09-01`.

## Levantar en local (un comando)

Requisitos: Node 20+ (o Bun).

```bash
npm install && cp .env.example .env   # pon tu GEMINI_API_KEYS (o ANTHROPIC_API_KEY)
npm run dev                            # http://localhost:3000 (front + backend)
```

Con Docker: `docker build -t agente-contratos . && docker run -p 3000:3000 --env-file .env agente-contratos`.

## Verificación sin modelo

```bash
npm run demo        # = npx tsx demo.ts  (también: bun run demo.ts)
```

Procesa los 6 mensajes del buzón en orden llamando directamente a las herramientas; msg-006 queda sin registrar en la primera pasada y luego se registra con `confirmado: true`; termina con `out/alertas.md` y el historial. No necesita ninguna clave. `out/` se limpia al inicio.

## Variables de entorno (`.env.example`)

| Variable | Uso |
|---|---|
| `LLM_PROVIDER` | `gemini` o `anthropic` |
| `GEMINI_API_KEYS` | Una o varias keys de Google AI Studio separadas por coma (rotan ante 429) |
| `GEMINI_MODEL` · `GEMINI_FALLBACK_MODELS` | Modelo principal (`gemini-4-hydrogen`) y respaldos ante saturación |
| `ANTHROPIC_API_KEY` · `ANTHROPIC_MODEL` | Alternativa Claude |
| `MAX_ITERACIONES` · `MAX_TOKENS_SESION` | Tope de iteraciones por turno (25) y de tokens por sesión |
| `ACCESS_CODE` | Si se define, el chat pide este código |
| `RATE_LIMIT_PER_HOUR` · `RATE_LIMIT_GLOBAL_PER_HOUR` · `SESSION_LIMIT_PER_HOUR` | Límites de uso del link público |
| `PORT` | Puerto HTTP (3000) |

Las claves solo se leen de variables de entorno del backend: nunca aparecen en el repositorio, el front, los logs ni las respuestas de la API.

## API

| Método | Ruta | Cuerpo / respuesta |
|---|---|---|
| `POST` | `/api/session` | `{ provider? }` → `{ sessionId, provider, model }` |
| `POST` | `/api/chat` | `{ sessionId, message }` → `{ reply, toolCalls[], needsConfirmation, events[] }` |
| `GET` | `/api/sessions/:id` | Historial completo de la sesión (mensajes, tool calls, confirmaciones) |
| `GET` | `/api/health` | `{ ok: true, provider, model }` sin exponer claves |
| `POST` | `/api/access` | `{ code }` → cookie de acceso (solo si `ACCESS_CODE` está definido) |

## Herramientas (`src/tools/contratos.ts`)

`contratos_leer_buzon`, `contratos_extraer`, `contratos_validar`, `contratos_registrar`, `contratos_alertas`. Cada una es `{ description, args (zod), execute(args, ctx) → string JSON {ok,data|error} }` y nunca lanza.

## Estructura

```
agent/prompt.md                 comportamiento (system prompt)
src/knowledge/registro-contratos.md      conocimiento del proceso
src/tools/contratos.ts          herramientas contratos_*
src/domain/extraccion.ts        buzón y extracción con confianza
src/domain/maestro.ts           RN1–RN7, maestro SharePoint, historial, alertas
src/llm/                        adaptador LLM: interfaz + Gemini + Claude
src/core/                       ciclo del agente, confirmaciones (CA3), contrato de tools, acceso/límites
src/server.ts                   API HTTP
public/                         front de chat
demo.ts                         verificación sin modelo
modulo/                         bonus: agente empaquetado reutilizable
```

Detalle de la solución, estrategia de extracción y regla de gobierno: [SOLUCION.md](SOLUCION.md).
