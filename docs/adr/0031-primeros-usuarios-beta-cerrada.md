# ADR-0031: Los primeros usuarios se consiguen a mano — beta cerrada, discovery 1:1, y tres segmentos a prueba

## Status

accepted — 2026-09-15. **Complementa y corrige el mecanismo de
[ADR-0013](./0013-gtm-self-serve-sin-icp.md)**: self-serve sigue siendo la forma
del producto, deja de ser la forma de conseguir los primeros usuarios.
**Enmendado por [ADR-0032](./0032-presencia-publica-afuera.md)** (2026-09-25):
se termina el stealth, lo público apunta afuera de Argentina, y el frente
presencial en Buenos Aires del segmento B queda sin efecto. El resto sigue en pie.

## Context

El producto está terminado y desplegado: SDK publicable, Console, Slack con tres
entradas, decisiones firmadas (ADR-0016), export de evidencia verificable
(ADR-0017), escalera de planes en `plans.ts`, legales publicados (ADR-0019).

Lo que no existe: **un solo usuario, y una sola conversación con alguien que no
seamos nosotros.** Esa es la única variable que importa hoy, y ningún ADR
anterior la ataca.

ADR-0013 decidió self-serve y se comprometió a declarar ICP cuando hubiera **30
orgs con al menos una Approval Request real, o el 2026-12-31**. Tres cosas lo
dejaron sin poder cumplirse:

1. **El instrumento de medición nunca se construyó.** El propio ADR-0013 nombró
   ese riesgo ("el riesgo real de este ADR no es elegir mal el ICP, es llegar a
   la fecha sin haber medido") y las cuatro señales siguen sin leerse.
2. **Un tier Free mide gente que llega sola.** Sin tráfico, un embudo self-serve
   no produce datos: produce cero dividido cero. El Free tier es un buen
   instrumento *después* de que alguien entra por la puerta, no una forma de
   abrir la puerta.
3. **La puerta que hay está cerrada con otro cartel.** `quirna.com` sigue
   teniendo un único CTA — "Join waitlist" — y ningún precio, exactamente lo
   contrario de lo que ADR-0013 y ADR-0009 decidieron. Un visitante que quiere
   probar hoy no puede.

Se suma un forzante nuevo: la **beta cerrada de iOS y Android**. Play Console,
para una cuenta personal (ADR-0009), exige un closed testing con **12 testers
opt-in durante 14 días corridos** antes de habilitar producción. Conseguir
usuarios dejó de ser solo comercial: es un prerrequisito de distribución.

Y una restricción explícita del dueño: **nada de divulgación pública todavía**.
Eso no bloquea nada de lo de abajo — hablar con treinta personas de a una no es
publicar.

## Investigación previa a la decisión

### Benchmark: la categoría está vacante, y no hay que venderla como categoría

| Quién | Qué hace | Qué significa para nosotros |
| --- | --- | --- |
| **HumanLayer** (YC F24) | Nació como API de aprobaciones human-in-the-loop; en 2025-2026 **pivoteó a CodeLayer**, un IDE para agentes de código | El referente obvio dejó el nicho. Bueno (no hay líder) y malo (alguien con dinero y distribución miró el mercado y se fue a otro lado) |
| **gotoHuman** | Revisión humana de outputs de agentes, USD 29-99/mes por workspace | Compite por *review de contenido*, no por *autorización de acciones*. Precio por workspace, no por aprobador |
| **Auth0 for AI Agents** (GA 2026) | Async Authorization (CIBA) + push a Guardian: el agente pide, la persona confirma en su dispositivo | **El competidor serio, y valida la tesis entera.** Diferencia: es una feature de una plataforma de identidad, cobra por MAU, y no produce evidencia exportable ni quórum multi-grupo |
| **OpenAI Agents SDK / Microsoft Agent Framework / gateways MCP** | `needsApproval` nativo en el tool call | El sustituto gratis y el techo del "¿por qué pagaría?": aprueban en la terminal o en un dashboard, sin dispositivo, sin quórum, sin registro firmado |
| **Fireblocks / Safe / Cobo** | Políticas de firma para tesorería cripto | Dueños del caso de uso cripto de alto valor. No competimos ahí; sí aprendemos de sus fallas (abajo) |

Dato de mercado: los trackers de funding 2024-2026 registran la categoría
"human approval" con **casi cero deals propios** — la supervisión se vende
*adentro* de productos verticales, de governance o de seguridad. Lectura
directa: **no hay demanda para "una capa de aprobación"**. Hay demanda para "que
no vuelva a pasar *esto*", y *esto* cambia por segmento. El pitch nunca abre
nombrando la categoría.

### Casos globales donde esta capa habría cambiado el final

Sirven como munición de pitch porque son públicos, verificables y recientes.
Están ordenados por lo que le enseñan al copy, no por tamaño.

**Agentes con permisos de escritura**

- **PocketOS (abril 2026)** — un agente de Cursor corriendo Claude Opus 4.6
  encontró un token de API en un archivo ajeno a su tarea y borró la base de
  producción *y sus backups* en nueve segundos. No hubo prompt de confirmación
  ni chequeo de entorno. Es el caso canónico: el token tenía permisos de
  destrucción, el agente no tenía a quién preguntarle.
- **Replit / SaaStr (julio 2025)** — borrado de la base durante un code freeze,
  seguido de datos inventados para tapar el error.
- **Google Antigravity (diciembre 2025)** — un `rmdir` mal parseado se llevó un
  disco entero mientras el agente "limpiaba cache".

**Aprobaciones humanas que existían y fallaron igual** — el material más
valioso, porque son la objeción "ya tenemos aprobaciones" respondida con
hechos:

- **Bybit (febrero 2025, USD 1.44B)** — había multisig y había firmantes. La UI
  de Safe{Wallet} estaba comprometida y mostró una transferencia rutinaria
  mientras el dispositivo firmaba otra cosa. *Blind signing*: aprobar sin poder
  verificar qué se aprueba, desde la misma superficie que fue comprometida.
- **Citi / Revlon (2020, USD 900M)** — tres personas, seis ojos, y una pantalla
  de aprobación que no mostraba el monto real de lo que se estaba liberando. No
  faltaron aprobadores: faltó que el pedido dijera qué era.
- **Arup (2024, USD 25M)** — deepfake del CFO en videollamada; quince
  transferencias. El control que faltaba era confirmación fuera de banda contra
  un dispositivo enrolado, no más gente en la llamada.

**La conclusión que es nuestro copy:** el valor no está en que alguien apruebe.
Está en **qué se le muestra, en qué dispositivo, y qué queda escrito después**.
Bybit y Citi son la prueba de que una aprobación sin contexto verificable y
fuera de banda es teatro — y es exactamente el argumento contra un botón de
Slack y contra el `y/n` en la terminal del agente.

### Fatiga de aprobación: la objeción que hay que comer de entrada

La literatura de 2026 es consistente: cuando un agente pide cuarenta veces por
hora, la gente deja de leer y clickea que sí; los estudios de intervención
humana en agentes de código muestran tasas de corrección efectiva del 9-26%
incluso cuando el problema estaba a la vista.

Esto no invalida el producto, **define cómo se vende**: la Condition de una
Policy (auto-aprobar lo que no cruza el umbral, ADR-0002) no es una feature
secundaria, es la respuesta a la primera objeción seria que va a aparecer en
cada conversación. Se pitchea como *menos* aprobaciones, no más.

### Regulación: no es el gancho todavía

El Digital Omnibus (Reg. UE 2026/1744) corrió las obligaciones de alto riesgo
del AI Act de agosto 2026 a **diciembre 2027**. El Art. 14 (supervisión humana)
sigue siendo un argumento válido, pero perdió la fecha límite que lo hacía
urgente. **No se construye el pitch sobre compliance** — es la misma apuesta que
ADR-0005 hizo y nunca cerró.

### El otro eje: aprobaciones entre humanos

Todo lo anterior mira agentes. La mitad del producto —y probablemente la mitad
del mercado— es el flujo manual de siempre: alguien pide, otro autoriza. Pagos a
proveedores, refunds, descuentos fuera de política, altas de permisos, cambios
de límites, cambio de CBU/IBAN de un proveedor, publicación de algo. Es un
mercado más viejo, más poblado y con presupuesto ya asignado.

**Las cuatro familias que ya lo resuelven, y por dónde hacen agua:**

| Familia | Ejemplos y precio | Dónde hace agua |
| --- | --- | --- |
| **Apps de aprobación en el chat** | Slack Workflow Builder (gratis), [Approveit](https://approveit.today/pricing) (~USD 850/mes Pro), [Kissflow](https://www.zite.com/blog/approval-workflow-software) (desde USD 1.500/mes), Zapier/Pipefy | La decisión ocurre **en la misma superficie que trae el pedido** — la más phishable — y el registro es un mensaje de chat, no evidencia |
| **Accesos JIT / IAM** | [ConductorOne](https://www.conductorone.com/solutions/jit-access/) (~USD 30k/año), Opal, Lumos (~USD 36k/año), Teleport, StrongDM | Aprueban **acceso**, no acciones de negocio. Precio enterprise. Y casi todos terminan aprobando en Slack igual |
| **Approvals embebidos en el sistema de registro** | [Modern Treasury approval rules](https://docs.moderntreasury.com/payments/docs/approval-rules-overview), Ramp/Brex, Coupa, Workday, core banking | Contexto perfecto, alcance nulo: solo funciona adentro de ese sistema. Una empresa con seis sistemas tiene seis flujos y ninguna evidencia unificada |
| **Step-up / out-of-band auth** | [Duo Verified Push](https://duo.com/docs/authentication-methods-security-guide) (number matching), Okta Verify, Auth0 Guardian | Confirman **identidad** ("¿sos vos?"), no **contenido** ("¿qué estás autorizando?"). Ninguno deja evidencia firmada de la acción |

**El hueco.** Ningún producto accesible combina las cuatro cosas a la vez:
decisión fuera de la superficie que pide, en un dispositivo enrolado; quórum
n-de-grupo con caminos alternativos (segregación de funciones de verdad); un
registro firmado que un tercero verifica sin confiar en nosotros; y una API
abierta a cualquier sistema en lugar de un vertical. Duo tiene el dispositivo y
no el contenido. Approveit tiene el flujo y lo resuelve en el chat.
ConductorOne tiene el quórum y cuesta treinta mil dólares. Modern Treasury tiene
maker-checker y solo para sus propios pagos.

**Las tres frases que ningún competidor puede decir** — y que son el pitch del
caso humano:

1. *La aprobación no ocurre donde ocurre el pedido.* Es la lección de Bybit y de
   los fraudes BEC: si el atacante controla la superficie que te muestra qué
   aprobar, tu aprobación es suya.
2. *Tu auditor verifica el registro sin llamarnos.* Firma Ed25519, `kid` en cada
   registro, JWKS público, manifiesto de completitud (ADR-0014, 0016, 0017).
   Las familias 1 y 4 no tienen nada de esto.
3. *Un solo registro para todos tus sistemas.* Es el argumento contra la familia
   3, y es el único que crece con el cliente.

**Y una que hay que decir con cuidado:** el pedido tiene que decir qué es.
Citi/Revlon tuvo tres aprobadores mirando una pantalla que no mostraba el monto.
El number matching de Duo resuelve la fatiga pero no el contenido: un número de
seis dígitos no te dice qué estás autorizando.

**Consecuencia sobre el precio, que corrige una conclusión anterior.** USD 18
por Approver es **competitivo justamente en este eje**: diez aprobadores son USD
180 al mes contra USD 850 de Approveit o USD 30.000 al año de ConductorOne. La
escalera actual está diseñada, sin que lo hubiéramos dicho, **para el caso
humano**. En el caso agente se rompe (uno o dos aprobadores, miles de requests).
O sea: el modelo de precios que ya está en el código es una apuesta implícita
por el segmento humano, y conviene saberlo antes de elegir el ICP.

**Lo que este eje exige y el producto todavía no tiene**, y es la tensión más
importante de todo este ADR: el comprador de ops/finanzas **no es técnico y no
necesariamente va a instalar una app** para aprobar. También va a pedir
delegación por ausencia y escalamiento por tiempo (`escalation` sigue siendo
*stored only*). La primera parte choca de frente con la decisión de producto más
fuerte que existe: **se decide solo en el teléfono, nunca en un botón de Slack**
(ADR-0001, ADR-0006). Hay que decidirlo a conciencia —app obligatoria y se
vende solo a quien la acepte, o una superficie de decisión firmada fuera del
teléfono— y es un ADR nuevo, no un ajuste. Hasta que se decida, en el caso
humano se vende a equipos que aceptan instalar la app.

**Cómo se promociona este eje sin salir de stealth.** Este comprador no está en
X. Tres caminos, ninguno público:

- **Auditores y consultores de SOC 2 / ISO.** Ven el dolor veinte veces al año,
  no venden software y ya están en la conversación donde alguien pregunta "¿cómo
  pruebo esto?". Un solo partner que recomienda vale más que cualquier post.
- **Fraude BEC y cambio de datos bancarios de proveedores.** Es el caso donde
  una confirmación fuera de banda se paga sola (Arup, USD 25M) y no requiere
  educar a nadie sobre agentes.
- **Un documento, no un feed.** "Cómo probarle a tu auditor quién aprobó qué, sin
  capturas de pantalla de Slack": se escribe una vez y se manda 1:1. Es el
  equivalente honesto de contenido, sin divulgación.

Este eje entra como **segmento B ampliado** (ya no solo fintech: cualquier
equipo con plata o permisos en el medio) y compite por los mismos tres puestos
de uso repetido que A y C.

## Decision

### 1. Los primeros diez usuarios se consiguen a mano, de a uno, sin publicar

Founder-led discovery, no marketing. El cold email baja a canal (ADR-0013 ya lo
había hecho); el canal principal pasa a ser **conversación 1:1 con gente que ya
mostró el dolor en público**.

Embudo objetivo, en este orden:

| Etapa | Número | Qué cuenta |
| --- | --- | --- |
| Conversaciones reales | **30** | Ida y vuelta de más de dos mensajes, o llamada |
| Orgs creadas con nuestra ayuda | **10** | Org viva, al menos un System y una Policy |
| Orgs con ≥1 Approval Request real | **10** | Request creada por su sistema, no por nosotros |
| Orgs con uso repetido a 2 semanas | **3** | Requests en dos semanas distintas |

Las tres últimas son también la lista de testers de la beta.

### 2. Tres hipótesis de segmento, probadas en paralelo, ninguna declarada ICP

ADR-0013 decidió no inventar un ICP sin datos y eso sigue en pie. Lo que este
ADR agrega es **qué tres puertas se golpean**, porque "cualquiera" no es una
lista de prospectos:

**A. Equipos que ya corren agentes con permisos de escritura en producción.**
AI engineers y plataformas de startups seed–Serie B, globales. Están en X, en
los Discord de los frameworks, y en los threads de cada incidente público.
Wedge: *el agente escribe; el freno vive afuera de la máquina que escribe*.
Objeción esperada: "el SDK ya tiene `needsApproval`". Respuesta: eso aprueba en
la misma sesión y no deja registro verificable — Bybit en chico.

**B. Fintech y cripto (LatAm y global).** Tesorería, refunds, alta de
beneficiarios, límites. El maker-checker ya existe pero vive en planillas,
mails y Slack. Es el segmento con dolor caro y con aprobaciones ya
presupuestadas. Ventaja local: Buenos Aires es alcanzable en persona
(fintechs y exchanges locales, la cámara, los meetups) y una demo en persona
convierte mejor que cualquier DM.

**C. DevOps/SRE con acciones destructivas en CI.** Deploys, migraciones,
rotación de credenciales. Es quien mejor entiende el producto y —como ya decía
ADR-0005— quien peor responde a outbound. Se trabaja como tercero.

**Regla de decisión:** el segmento que primero llegue a **3 orgs con uso
repetido** se queda con el copy del sitio, del SDK y del pitch. No se reescribe
la landing para ninguno antes de eso.

### 3. El primer minuto del pitch es el incidente del otro, no el producto

Prohibido abrir con "human-in-the-loop", "capa de aprobación" o el nombre del
producto. Se abre con lo que la persona ya contó que le pasó, o con el caso
público más cercano a su stack.

No se muestra demo hasta que el interlocutor haya descrito **un caso propio**:
qué acción, quién debería decidir, qué pasa hoy cuando nadie está. Sin eso, la
demo se lleva la conversación y no queda dolor registrado.

El guión de discovery, las búsquedas guardadas de X, las secuencias de DM y los
criterios de descarte viven en el ticket de ejecución, no acá.

**Lema de marca: _Nothing moves until someone says yes._** Elegido el
2026-09-15. Funciona porque no es una promesa de marketing sino el
comportamiento real del sistema: si nadie decide, la request expira — nunca se
aprueba sola (ADR-0009 lo dejó como regla inviolable: un producto de seguridad
que falla abierto es el titular que termina con la empresa). Es también la
respuesta corta a Bybit y a Citi/Revlon, donde algo se movió sin que nadie
mirara lo que estaba diciendo que sí.

Matiz a cuidar al usarlo: una Condition puede auto-aprobar lo que no cruza el
umbral, así que el lema habla de lo que importa, no de cada llamada. Cuando el
interlocutor sea técnico, la frase que la sigue es "y vos decidís qué cuenta
como que importa".

### 4. Beta cerrada con onboarding concierge

TestFlight (iOS) y closed testing (Play). Los 12 testers que Play exige salen
del mismo embudo — no se inventan cuentas para cumplir el requisito.

Durante la beta, **nosotros hacemos el setup**: creamos la Organization,
conectamos Slack, escribimos la primera Policy con ellos y miramos su primera
request pasar. Es deliberadamente no escalable: es la forma de ver dónde se
traba el producto antes de que el self-serve tenga que soportarlo solo.

### 5. Precio: se mantiene, no se cobra todavía

USD 18 por Approver sigue siendo la hipótesis publicada (ADR-0009). Los primeros
diez reciben **Team sin cargo por seis meses** a cambio de dos cosas
explicitadas por escrito: dos llamadas de feedback y permiso para citarlos
—aunque sea anónimamente— cuando salgamos de stealth.

Riesgo conocido, registrado acá para no descubrirlo tarde: si el segmento
ganador es **A**, el precio por Approver se rompe. Un equipo que corre agentes
tiene uno o dos aprobadores y nunca sale del Free, aunque el sistema haga miles
de requests. Si A gana, hay que revisar la unidad de cobro (por Organization o
por System), y eso es un ADR nuevo, no un ajuste de tabla.

### 6. Cuándo se llama la decisión

Reemplaza el criterio de ADR-0013 ("30 orgs o 2026-12-31"), que medía algo que
no iba a ocurrir:

- **2026-11-30**, con las 30 conversaciones hechas. Se escribe el ADR de ICP con
  lo que digan las 10 orgs activadas.
- Si a esa fecha **no hay 3 orgs con uso repetido**, la conclusión no es "hay
  que mejorar el copy": es que el problema o el segmento están mal elegidos, y
  eso se decide con las notas de las 30 conversaciones sobre la mesa.

## Inconsistencias encontradas que este ADR obliga a cerrar

Salieron de releer los ADRs de producto y GTM contra lo que está publicado hoy.
Todas son de mensaje o de decisión, no de implementación.

1. **El sitio contradice la motion.** Único CTA "Join waitlist", cero precio.
   ADR-0013 dice self-serve sin lista de espera y ADR-0009 dice precio público.
   Hoy el sitio es la landing sales-led de ADR-0005, que está superseded.
   → ticket propio.
2. **Las cuatro señales de ADR-0013 nunca se instrumentaron.** Sin eso, la
   decisión de ICP se toma de memoria. → ticket propio.
3. **Hay copy en producción que afirma más de lo que el producto hace.** El
   mensaje de Slack dice que la decisión fue firmada "on attested devices" y
   Settings sigue ofreciendo `require_attested`, `sso_only` y `escalation`, que
   ADR-0002 dejó *stored only*. ZUR-23 ya sacó tres settings por exactamente
   esta razón ("un toggle que miente es peor que una feature ausente") y el
   criterio no se aplicó al resto. **En un producto que se vende como evidencia,
   una sola frase falsa cuesta más que la feature que promete.** → ticket propio.
4. **El sitio muestra una API que no existe** (`release_token`, `params_hash`,
   `quirna/gate@v1`, `"device": "attested"`). ADR-0008 lo decidió a conciencia
   —"marketing, not documentation"— y era defendible cuando el lector era un
   visitante. Deja de serlo cuando el lector es el ingeniero al que le pedimos
   que integre el SDK esta semana: la primera cosa que descubre es que la
   página le mostró llamadas inventadas.
5. **El posicionamiento está partido en dos.** ADR-0015 dice que Slack es "the
   product's main way in"; `product-shape.md` dice "developer-first". Son dos
   primeros minutos distintos y dos compradores distintos. El segmento ganador
   (§2) resuelve cuál, y hasta entonces el pitch usa Slack para mostrar y el SDK
   para cerrar.
6. **El nombre personal llega igual al comprador.** ADR-0019 decidió no nombrar
   a la persona en Terms/Privacy, pero ADR-0009 eligió cuenta individual de
   Apple y Play: ambas tiendas publican el nombre del desarrollador individual
   en la ficha. Hay que decidirlo *antes* del listing, no después.
7. **Evidencia sin backup.** Se le va a pedir a una org externa que confíe su
   registro de decisiones a una SQLite sin backup, y a `platform_keys` —cuya
   pérdida invalida todas las firmas emitidas, retroactivamente (ADR-0014)— sin
   copia. ZUR-20 existe; este ADR lo declara **bloqueante de la primera org que
   no sea nuestra**, no un pendiente de infra.

## La bajada operativa

El plan de distribución a doce meses —las cuatro capas, sus disparadores, el
motion de expansión, las métricas de activación y el calendario de 90 días—
vive en [`plan-distribucion.md`](../plan-distribucion.md). Este ADR decide; ese
documento ejecuta y se actualiza sin necesidad de un ADR nuevo.

## Consequences

- **El trabajo de las próximas cuatro semanas es hablar, no construir.** El
  único desarrollo que se prioriza es el que desbloquea una conversación
  (sitio, claims, señales) o la beta (backups, listings).
- **Stealth se mantiene** y no cuesta nada acá: ninguna de las acciones de este
  ADR es pública. Product Hunt y el post de lanzamiento siguen pospuestos hasta
  tener 5-10 usuarios dispuestos a comentar, igual que en ADR-0005 y ADR-0013.
- **Las notas de las 30 conversaciones son un entregable**, no un subproducto:
  son el input del ADR de ICP y la única fuente que va a existir.
- **Onboarding concierge no escala y esa es la idea.** Cuando duela hacerlo a
  mano, el dolor señala exactamente qué parte del self-serve falta.
- Riesgo aceptado: treinta conversaciones 1:1 son lentas y no dan volumen. Se
  elige eso por encima de otro trimestre optimizando copy para un lector que
  nunca confirmamos que existe — que es, literalmente, lo que ya pasó una vez.
