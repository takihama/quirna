# Plan de distribución

Cómo Quirna llega a la gente, en qué orden y con qué disparadores. La decisión
de fondo —cómo se consiguen los primeros usuarios— vive en
[ADR-0031](./adr/0031-primeros-usuarios-beta-cerrada.md); esto es la bajada
operativa a doce meses. La táctica de las primeras treinta conversaciones vive
en el ticket ZUR-52, no acá.

## La tesis, en una frase

Hay una enorme cantidad de flujos de trabajo que hoy se ejecutan **sin que nadie
los mire**, y eso no es una decisión: es una omisión que nadie registró. Un
agente con un token de escritura, un script de migración, un pago a proveedor
cuyo CBU cambió por mail, un refund de cinco cifras aprobado con un pulgar
arriba en un chat. En los cuatro casos el sistema confía a ciegas, y cuando algo
sale mal nadie puede decir quién dijo que sí.

Quirna vende exactamente eso: **el lugar donde una persona dice que sí, y la
prueba de que lo dijo.**

> **Nothing moves until someone says yes.**

Lo que hace que esto sea un producto y no una feature es la combinación que
nadie más junta: la decisión ocurre **fuera de la superficie que la pide**, la
toma **quien la política dice** (quórum, no una persona), y deja un **registro
que un tercero verifica sin confiar en nosotros**.

## Cómo se nombra la categoría (y cómo no)

- **No** abrir con "human-in-the-loop", "approval layer" ni "governance". El
  barrido de X del 2026-09-15 lo confirmó: en el mundo de agentes la
  conversación se llama *agent authorization* y *capabilities*; en el mundo de
  ops/finanzas se llama *maker-checker*, *segregación de funciones* o
  directamente "el circuito de aprobación".
- **Sí** abrir con la consecuencia: *"si un agente borra la base, ¿tu log dice
  'el agente borró la base' o dice 'el agente, actuando por Bob, borró la
  base'?"*. Es el mismo argumento que ya hace gente creíble en público, y entra
  sin pedir permiso a ninguna categoría.
- Regla permanente: **el nombre de la categoría se menciona después de que el
  interlocutor describió su caso**, nunca antes.

## Las cuatro capas, y en qué orden se abren

La distribución se abre por capas y cada una tiene un **disparador**: no se
enciende hasta que la anterior cumple su umbral. Encender todo junto con cero
usuarios es cómo se queman los canales que no se pueden repetir (Product Hunt,
Show HN, un partner de auditoría).

### Capa 0 — Fundaciones. Sin esto, todo canal desperdicia tráfico

Semanas 0-2. Ninguna es marketing; todas son la diferencia entre una
conversación que avanza y una que muere.

| Qué | Por qué es de distribución, no de producto |
| --- | --- |
| Sitio con CTA real y precio (ZUR-53) | Hoy el único destino es un formulario de waitlist. Todo tráfico que generemos se pierde ahí |
| Claims honestos (ZUR-54) | El primer prospecto técnico que descubra "attested devices" sin attestation no vuelve, y lo cuenta |
| `@quirna/sdk` publicado en npm (ZUR-34) | Un paquete instalable es distribución pasiva permanente; un repo privado no existe |
| Documentación pública (ZUR-50) | Es el único activo que trabaja mientras dormís, y el que deciden leer antes de contestarte |
| Backups (ZUR-20) | No se le pide a nadie que confíe su registro de decisiones a algo sin copia |
| Logo e icono (ZUR-39, ZUR-49) | El bot de Slack se ve como placeholder gris en cada canal donde aparece |
| Demo de 60 segundos | El activo más reutilizable que existe: entra en un DM, en un mail, en la landing y en un pitch |

**Disparador para pasar a la Capa 1:** sitio con CTA y precio, SDK publicado,
demo grabada.

### Capa 1 — Mano a mano. El único canal que produce aprendizaje

Meses 1-2. Treinta conversaciones, diez orgs, tres con uso repetido (ZUR-52).

Tres frentes, con canales distintos porque los compradores no comparten lugar:

- **Agentes** → X, respondiendo en los hilos de *agent authorization* e
  incidentes. Nunca DM frío de entrada.
- **Ops, finanzas y fintech** → LinkedIn y cold email, fuera de Argentina
  ([ADR-0032](./adr/0032-presencia-publica-afuera.md)). No están en X; el
  barrido lo confirmó.
- **DevOps/SRE** → comunidades donde ya se lee (Discords de frameworks, subs de
  SRE). Se lee y se responde; no se postea producto.

**Disparador para pasar a la Capa 2:** 3 orgs con uso repetido, y saber cuál de
los tres frentes las produjo.

### Capa 2 — Distribución por producto. Donde el esfuerzo empieza a componer

Meses 2-4. Es la capa que convierte el aprendizaje en alcance sin exponerse.

**1. Un servidor MCP de Quirna — la apuesta más barata y más alta.** Hoy
cualquiera que corre un agente puede sumar herramientas con una línea de
configuración. Un servidor MCP que exponga una sola herramienta —*pedir
autorización humana y esperar*— pone a Quirna dentro del loop del agente sin
que nadie escriba código de integración. El ecosistema es exactamente donde está
el segmento A, la instalación es de dos minutos, y el diferencial (dispositivo
enrolado + registro firmado) aparece la primera vez que alguien aprueba. Es,
además, la respuesta natural a ZUR-51 ("dónde más va crear request y esperar").

**2. Las superficies donde el gate ya se espera.** En orden de esfuerzo:

- Acción de GitHub Actions: frenar un deploy o una migración esperando una
  decisión.
- Adaptadores para los frameworks de agentes (el `needsApproval` de los SDKs
  delegado en Quirna en vez de resuelto en la terminal).
- Nodo para las plataformas de automatización que usan los equipos de ops
  (n8n, Make, Zapier): es la puerta del segmento humano sin pedirle código a
  nadie.
- Slack App Directory, que [ADR-0015](./adr/0015-slack-app-distribution.md)
  pospuso a conciencia. Su prerrequisito real no es la review: es el flujo
  instalar → aterrizar en Quirna → elegir org. Se reconsidera cuando un
  prospecto lo pida por nombre.

**3. Quickstarts que se copian y pegan.** Uno por caso, no uno genérico:
"refund con dos aprobaciones", "gate de deploy", "acceso temporal a producción",
"pago a proveedor con confirmación fuera de banda". Cada uno es una página de
documentación y la respuesta completa a un DM.

**Disparador para pasar a la Capa 3:** una integración instalada por alguien que
no conocemos.

### Capa 3 — Confianza. El activo que no se puede copiar con IA

Meses 3-6. Para un producto de evidencia, la distribución **es** la confianza.

La parte de contenido de esta capa se adelantó: desde el 2026-09-25 `@getquirna`
publica en X, en inglés y para una audiencia fuera de Argentina
([ADR-0032](./adr/0032-presencia-publica-afuera.md)). Los partners y la
especificación del formato de evidencia siguen esperando su disparador.

- **El formato de evidencia y su verificador, públicos.** Ya están diseñados
  para eso: firma Ed25519, `kid` por registro, JWKS abierto, manifiesto de
  completitud, y un script que corre sin nuestro paquete
  ([ADR-0017](./adr/0017-evidence-export.md)). Publicarlo como especificación
  —no como feature— es lo que permite que alguien lo verifique, lo critique y lo
  cite. Nadie de la competencia barata tiene qué mostrar acá.
- **Auditores y consultores de SOC 2 / ISO como canal.** Ven el dolor veinte
  veces al año, no venden software y ya están sentados en la conversación donde
  alguien pregunta "¿y esto cómo lo pruebo?". Un partner que recomienda vale más
  que cualquier campaña. Empezar con uno, no con un programa.
- **Los incidentes ajenos, reescritos con honestidad.** "Qué habría cortado esto
  y qué no" sobre casos públicos (PocketOS, Bybit, Citi/Revlon, Arup). La parte
  de *qué no* es la que hace creíble la de *qué sí*: una firma prueba
  integridad, no presencia ni intención, y eso ya está escrito en
  [ADR-0014](./adr/0014-signed-evidence-export.md).
- **Estar donde se discute la seguridad de agentes** (OWASP Agentic Top 10,
  podcasts del tema, hilos de autorización). Participar, no anunciar.

**Disparador para pasar a la Capa 4:** 5-10 usuarios activos y al menos un caso
citable, aunque sea anónimo.

### Capa 4 — Amplificación pública. Una sola vez, y bien

Mes 5 en adelante. Ya no hay stealth del que salir (ADR-0032): esta capa es el
lanzamiento puntual, no el primer contacto público.

Product Hunt y Show HN siguen pospuestos por la razón de siempre: sin audiencia
propia, el algoritmo entierra el lanzamiento y el canal no se puede repetir. El
orden correcto el día que se abre: primero los usuarios que ya usan el producto
(avisados con anticipación), después los partners, después el público.

El activo de lanzamiento no es un post: es **la demo de 60 segundos y un caso
real contado en detalle**. Todo lo demás lo hace la gente que ya lo usa.

## El motion de expansión (land & expand)

Es el que define el precio y las métricas, y hoy está implícito en el código:

1. **Entra** un desarrollador solo: SDK o MCP, tier Free, un Kind, una Policy.
2. **Se vuelve real** cuando invita al segundo aprobador — ahí deja de ser un
   experimento personal y pasa a ser un circuito del equipo.
3. **Se expande por Kinds y por Systems**, no por usuarios: el segundo caso de
   uso (de "refunds" a "deploys") es lo que multiplica el valor.
4. **Choca el techo** en aprobadores, policies o requests, y ahí aparece Team.

De eso salen las tres métricas que importan más que cualquier número de tráfico:

| Métrica | Qué contesta | Umbral sano |
| --- | --- | --- |
| Tiempo hasta la primera aprobación real | ¿El producto se entiende solo? | < 30 min desde el signup |
| % de orgs con un segundo aprobador a 7 días | ¿Es un juguete o un circuito? | > 50% |
| % de orgs con un segundo Kind a 30 días | ¿Se expande o queda en un caso? | > 30% |

Las cuatro señales que [ADR-0013](./adr/0013-gtm-self-serve-sin-icp.md) declaró
y nunca se instrumentaron (ZUR-55) son la versión cualitativa de lo mismo, y
siguen haciendo falta.

## Precio: lo que este plan obliga a revisar

La escalera actual (Free 3 aprobadores / 2 kind policies / 100 requests por 30
días; Team USD 18 por Approver) es **competitiva en el eje humano** —diez
aprobadores son USD 180 al mes contra USD 850 de Approveit o USD 30.000 al año
de un ConductorOne— y **se rompe en el eje agente**, donde hay uno o dos
aprobadores y miles de requests.

Si la Capa 2 funciona vía MCP, el usuario típico va a ser justamente ese: pocos
aprobadores, mucho volumen. Dos cosas a vigilar y decidir con datos, no ahora:

- El tope de 100 requests por 30 días es generoso para un equipo humano y
  apretado para un agente activo. No bloquea (el soft cap deja pasar la request,
  [ADR-0009](./adr/0009-monetizacion-y-cuenta-apple.md)), pero sí determina
  cuándo aparece la conversación de pago.
- Si el volumen de agentes domina, la unidad de cobro tiene que moverse a la
  Organization o al System. Eso es un ADR nuevo, disparado por la señal, no por
  la intuición.

## Los cuatro riesgos de este plan

1. **Commoditización del gate.** Los frameworks ya traen `needsApproval`. La
   defensa no es el gate: es el dispositivo enrolado, el quórum y el registro
   verificable. Si el pitch se apoya en "pausamos al agente", perdemos contra
   algo gratis que ya está instalado.
2. **Que un grande lo absorba.** Auth0 ya vende autorización asincrónica con
   push. La respuesta no es competir en identidad —perdemos— sino en evidencia
   y en quórum, que es lo que un producto de identidad no modela.
3. **Morir por ruido.** Si Quirna genera demasiadas interrupciones, el equipo
   empieza a aprobar sin leer y el producto se desinstala solo. Las Conditions
   son la respuesta y tienen que estar en el onboarding, no escondidas en una
   pantalla de configuración.
4. **Pedir confianza antes de merecerla.** Vender "el registro que prueba quién
   dijo que sí" mientras ese registro vive en una SQLite sin backup es el riesgo
   que hunde todo lo demás. Capa 0 existe por esto.

## Calendario de 90 días

| Semanas | Foco | Cierra con |
| --- | --- | --- |
| 1-2 | Capa 0: sitio con precio, claims honestos, SDK en npm, demo de 60s, backups | Un lugar a donde mandar gente sin pedir disculpas |
| 3-6 | Capa 1: 30 conversaciones por los tres frentes; onboarding concierge de las primeras orgs | 10 orgs creadas, notas escritas |
| 7-8 | Beta cerrada: TestFlight y closed testing con los 12 testers que salen del mismo embudo | Builds distribuidos, push real funcionando |
| 9-12 | Capa 2: servidor MCP + un quickstart por caso; documentación pública | Una integración instalada por alguien que no conocemos |
| 13 | Corte: ADR de ICP con los datos de las 30 conversaciones y las métricas de activación | Segmento elegido, copy reescrito una sola vez |

Después de ese corte —y solo después— se abren Capa 3 y Capa 4, ya con un
destinatario confirmado en lugar de tres hipótesis.
