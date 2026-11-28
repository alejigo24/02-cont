---
name: registro-contratos
description: Conocimiento del proceso de registro de contratos vigentes de Periferia (esquema del maestro, reglas RN1–RN7, pólizas y alertas). Úsalo al clasificar o registrar un contrato.
---

# Registro de contratos vigentes — conocimiento

## Contexto
Desde el 2026-05-30 los contratos dejaron de registrarse de forma confiable (el gap). Los comerciales envían los contratos al buzón único `contratos@periferia-ficticia.com`; el agente los registra en el maestro (SharePoint simulado: `out/sharepoint/maestro-contratos.csv`) y archiva el documento.

## Maestro (una fila por contrato)
`id_contrato, cliente, nit_cliente (sin DV ni puntos), pais (CO|EC|PE|PA|HN), objeto (≤200), valor (0 si es por demanda), moneda (COP|USD|PEN|PAB|HNL), fecha_inicio, fecha_fin, requiere_poliza, tipo_poliza (lista con ;), estado_poliza (vigente|pendiente|vencida|no_aplica), comercial, ruta_sharepoint, fecha_registro, fuente (buzon|manual|migracion)`.
- Nuevo registro con póliza → `estado_poliza = pendiente`; sin póliza → `no_aplica`.
- Sin número de contrato → `AUTO-<año>-<secuencia>`.
- País: NIT → CO; RUC de 13 dígitos → EC; RUC de 11 → PE; RTN → HN; si no, por domicilio.

## Reglas de negocio
| Regla | Qué dice |
|---|---|
| RN1 Duplicado | Mismo id_contrato y mismos valor, fecha_inicio y fecha_fin. No se escribe; se reporta. |
| RN2 Actualización | Mismo id (o mismo NIT + objeto con similitud ≥ 0.9) y algún campo distinto, o es un otrosí. Se actualiza la fila y se registra el cambio en `historial.jsonl`. |
| RN3 Nuevo | Sin coincidencia. Se inserta. |
| RN4 Rechazado | Sin adjunto de contrato, o sin partes ni objeto identificables. |
| RN5 Revisión | Confianza < 0.8 → requiere revisión; registrar sin confirmación lo rechaza. |
| RN6 | El fixture del maestro es solo lectura; se trabaja sobre la copia en `out/sharepoint/`. |
| RN7 | Toda llamada queda en `out/log.jsonl`. |

## Archivo
`out/sharepoint/Contratos/<año_inicio>/<cliente-slug>/<id_contrato>.<ext>`; los otrosíes se archivan junto al contrato original.

## Alertas (gerencia)
`out/alertas.md` con: contratos que vencen en ≤ 60 días, contratos con póliza no vigente y contratos registrados desde el 2026-05-30.

## Comerciales
Laura Gómez Restrepo (Colombia), Carlos Ruiz Medina (Andina y Centroamérica), Andrés Molina Pardo (sector público). Un remitente desconocido se reporta pero no bloquea.
