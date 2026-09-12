# ADR-0005: Go-to-market — SOC2/compliance como ICP inicial, no DevOps genérico

## Status

**superseded por [ADR-0013](./0013-gtm-self-serve-sin-icp.md) — 2026-09-12.**

Se cae la motion sales-led (un solo CTA a agendar 15 min, sin pricing público)
y se cae el ICP de compliance/SOC2, que fue una apuesta razonable pero nunca
ejecutada hasta una conclusión. ADR-0013 decide self-serve y declara
explícitamente que no hay ICP, junto con qué se mide y cuándo se llama la
decisión. Lo de abajo queda como registro de por qué se apostó a eso; los
"hints para la landing" en particular **ya no se aplican** — están escritos
para un lector que ya no asumimos.

## Context

Quirna ya funciona (mobile, desktop console, quorum, roles, key rotation, Slack/API approval — ADR-0001 a ADR-0004). Lo que falta es conseguir los primeros clientes. No hay red de contactos previa para vender por referido, pero sí presupuesto para invertir en outbound/herramientas. El canal tiene que sostenerse solo: cold email + orgánico, sin depender de conocidos.

El candidato obvio de ICP es "equipos DevOps/SRE" (es quien de hecho usa la herramienta día a día), pero ese público compra por recomendación de pares y prueba social, no responde bien a cold email — no hay una fecha límite ni un presupuesto ya asignado que fuerce la decisión de compra.

## Decision

**El comprador inicial es compliance/seguridad en startups Serie A/B preparando su primer SOC2 Type II — no el SRE que usa Quirna día a día.**

Razón: un auditor de SOC2 pide evidencia de "change management" y "access control con aprobación". Hoy esas empresas lo resuelven a mano (capturas de Slack, planillas). Quirna (quorum, roles, logs de aprobación, key rotation con overlap explícito) es literalmente esa evidencia. Es un dolor con:
- **Fecha límite real** (la ventana del audit), a diferencia de "mejorar nuestro approval workflow" que no urge.
- **Presupuesto ya asignado** — estas empresas ya pagan Vanta/Drata/Secureframe, "compliance tooling" es una línea de gasto existente, no una que hay que crear.
- **Comprador identificable** (Head of Eng/Security) al que se le puede llegar por cold email con una señal de intención concreta (contratando "security engineer" / "SOC 2" en LinkedIn Jobs, o fondeo Serie A/B reciente en Crunchbase — ventana de 6-18 meses post-ronda).

DevOps/SRE queda como canal secundario, orgánico (X, Reddit r/sre, r/devops), no como motor de outbound. Sirve para credibilidad (los ADRs de este repo son contenido reutilizable como hilos) y para acumular testimonios de early users.

Product Hunt se pospone explícitamente hasta tener 5-10 usuarios reales dispuestos a dar upvote/comentario el día del lanzamiento — lanzar sin audiencia propia lo hunde en el algoritmo.

Landing page: la pieza que falta antes de mandar el primer cold email, porque necesita un lugar adonde mandar el tráfico. Encargada a Claude Design como canvas separado (no forma parte de este repo de producto). Ver "Hints para la landing" abajo.

## Consequences

- El copy y la propuesta de valor de la landing/emails debe hablar el idioma de auditoría/compliance primero (evidencia, change management, access control, segregation of duties), no el de "productividad del equipo de DevOps" — aunque el producto sea el mismo.
- La prospección se arma por señal de intención (job posts de SOC2, fondeo reciente), no por vertical/tamaño genérico.
- Riesgo aceptado: si el ángulo compliance no convierte en 4-6 semanas de cold email, hay que revisar si el ICP real es otro (ej. fintech/ops financieras con doble aprobación regulatoria) en vez de seguir iterando el mismo mensaje.

## Not done yet

- Landing page (en construcción con Claude Design, ver hints abajo).
- Lista de prospectos y secuencia de cold email de 3 toques (dolor → loom 60s → case/breakup).
- Ningún criterio de éxito numérico definido todavía para decidir cuándo pivotar el ICP.

---

## Hints para la landing (Claude Design)

**Audiencia:** Head of Eng/Security de una startup Serie A/B, mirando la página después de recibir un cold email. Llega escéptico y con poco tiempo — no está "explorando herramientas de DevOps", está evaluando si esto le resuelve el dolor puntual del email.

**Mensaje above the fold:** el dolor de auditoría, no la feature. Algo tipo "Evidencia de change management y aprobaciones lista para tu auditor de SOC2 — no otra planilla" en vez de "aprobaciones con quorum para tu equipo". El producto es el mismo; el framing es compliance-first.

**Debe incluir:**
- Un GIF/loom de ~60s del flujo real: quorum path, hold-to-confirm, log de aprobación quedando registrado. Mostrar el dato concreto que un auditor pediría (quién aprobó, cuándo, bajo qué condición) — eso es lo que vende, no la UI en sí.
- Un solo CTA claro: agendar 15 min, no "sign up" ni trial self-serve (todavía no hay volumen para soportar self-serve, y compliance compra después de hablar con alguien).
- Prueba social: si no hay clientes todavía, mejor ser honestos con "construido por ingenieros que ya pasaron por esto" que fabricar logos/testimonios falsos.
- Vocabulario: "change management", "access control", "segregation of duties", "audit trail" — términos que un auditor SOC2 reconoce, evitar jerga interna del producto (ej. no liderar con "Systems" o nombres de pantallas del dashboard).

**No incluir (por ahora):** pricing público (compliance compra por conversación, no por tarjeta), comparativas con competidores, ni un pitch amplio de "plataforma de aprobaciones para todo" — cuanto más específico al dolor de SOC2, mejor convierte en frío.

Contexto de producto para que Claude Design entienda qué está mostrando: ver ADR-0001 (Slack/API approval), ADR-0002 (desktop console), ADR-0004 (key rotation) en este mismo directorio.
