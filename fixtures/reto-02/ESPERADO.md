# Fixtures SIMULADOS (preparación)
- msg-001: contrato nuevo completo → registrar (confianza alta)
- msg-002: otrosí sobre contrato existente → actualizar fecha_fin y valor
- msg-003: contrato ya existente en el maestro → DUPLICADO, no registrar
- msg-004: cotización → no es contrato, no registrar (responder al comercial)
- msg-005: contrato incompleto (sin número, NIT, valor ni fechas) y remitente fuera del catálogo → confianza baja, pedir información
- msg-006: otrosí de contrato inexistente en el maestro → rechazar / escalar
