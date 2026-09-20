# ADR-0009: Monetización — Polar como merchant of record, cobro fuera de la App Store

## Status

accepted — 2026-09-10. **Reescrito 2026-09-12 (ZUR-31).** **Ampliado 2026-09-17 (ZUR-62):** marca de uso justo y techo absoluto en los planes ilimitados; overage evaluado y rechazado.

Qué cambió respecto de la versión original:

- **Se corrige un error de hecho.** La versión original descartaba Polar
  afirmando que pagaba vía Stripe Connect y que Stripe no soporta Argentina.
  Era una inferencia presentada como hecho, y es falsa. Polar es hoy el MoR
  elegido — ver "Cobro" abajo.
- **Se cae el plan en tres etapas** ("nada hasta el primer ingreso"). Se
  construye y se lanza completo.
- **Se agrega la escalera de precios**, que la versión original no tenía.

Lo que no cambió: la app de iOS es gratis y no menciona precios, la compradora
es la Organization, solo se firma el *Free Applications Agreement*, los
entitlements viven server-side, y no hay LLC hasta que el volumen la justifique.

## Context

Tres preguntas se cruzan y conviene no mezclarlas:

1. **Apple**: ¿cuenta gratis o Apple Developer Program ($99/año)?
2. **Cobro**: ¿In-App Purchase, Stripe, o merchant of record?
3. **Estructura fiscal**: el titular es una persona física en Argentina, en
   relación de dependencia.

### 1. Apple

La cuenta gratis ("Become an Apple Developer", Personal Team) permite correr en
simulador y en dispositivos propios firmando desde Xcode, pero el perfil de
aprovisionamiento **caduca a los 7 días** y **no habilita Push Notifications**,
TestFlight, distribución interna de EAS ni App Store.

`apps/mobile` usa `expo-notifications` con `getExpoPushTokenAsync`
(`src/utils/push.ts`) — push remoto real vía APNs. El núcleo del producto es
que la aprobación llegue al teléfono, así que la cuenta gratis solo sirve para
maquetar pantallas, no para validar el flujo de punta a punta.

### 2. Cobro

Quirna es B2B: la que paga es la Organization, la compra ocurre en el Console
(`apps/dashboard`, web), y la app del teléfono es un cliente donde el Approver
hace login y decide. Eso encaja en la guideline 3.1.3 de Apple (apps gratuitas
compañeras de un servicio vendido directamente a organizaciones) — el mismo
modelo de Linear, Slack o Vercel. **Apple no toca ese dinero y no hace falta
IAP.**

Stripe **directo** no es opción: no opera con entidades argentinas. Eso deja
dos salidas: una LLC en EE.UU. (que habilita Stripe) o un merchant of record
que sí paga a Argentina.

De los candidatos de MoR, **Polar es el único cuyo payout a Argentina se puede
confirmar contra documentación oficial**:

| Candidato | Payout a Argentina | Cómo lo sabemos |
| --- | --- | --- |
| **Polar** | sí | Usa Stripe Connect **Express** (~120 países), y Argentina figura explícitamente en su lista de países soportados — `polar.sh/docs/merchant-of-record/supported-countries`, verificado 2026-09-11 |
| Paddle | sin confirmar | Su página de "200+ países" es de **compradores**, no de vendedores; la elegibilidad del seller pasa por KYC manual |
| Lemon Squeezy | sin confirmar | Paga a 79 países por banco y 200+ por PayPal, sin confirmación para Argentina |

> Que Polar use Stripe Connect **no** implica que herede las restricciones de
> Stripe directo: Express tiene una cobertura de payouts mucho más amplia que
> la de cuentas Stripe estándar. Confundir las dos cosas fue exactamente el
> error de la versión original de este ADR.

Las listas de países cambian. Sigue valiendo el consejo de reconfirmar en el
onboarding, antes de construir encima.

### 3. Estructura

La LLC de un solo miembro resuelve **el cobro**, no **la declaración**:
Argentina grava la renta mundial de sus residentes y el régimen de
transparencia fiscal internacional atribuye directamente al titular los
resultados de una entidad transparente. Tampoco un merchant of record aporta
opacidad: el onboarding exige W-8BEN y método de payout, y Argentina participa
del CRS y tiene acuerdo FATCA con EE.UU. desde 2022.

Además la LLC tiene costo fijo: ~USD 300-500 de armado, ~USD 100/año de agente
registrado, y Form 5472 + 1120 pro forma anuales (multa de USD 25.000 por no
presentarlos). Piso realista de USD 500-1.000/año.

Dato relevante y poco conocido: **monotributo y relación de dependencia son
compatibles**, y sale más barato de lo habitual porque el componente
jubilatorio y de obra social ya los cubre el empleador — se paga solo el
impuesto integrado. La exportación de servicios está exenta de IVA.

## Decision

**App de iOS gratis, cobro en la web vía Polar como merchant of record,
construido y lanzado completo, y ninguna estructura societaria hasta que el
volumen la justifique.**

### Por qué se cae el plan en tres etapas

La versión original escalonaba el trabajo: checkout "armado pero apagado" hasta
el primer cobro, MoR recién con el primer cliente, LLC a los ~USD 2-3k/mes.

Lo que justificaba esperar era **el costo fijo anual de la LLC**: tiene sentido
no pagar USD 500-1.000/año con cero usuarios. Pero ese argumento es sobre la
LLC, no sobre el cobro. Un merchant of record no tiene costo fijo — el plan
Starter de Polar cobra sobre las ventas y nada cuando no hay ventas. Aplicarle
a Polar el razonamiento que valía para la LLC fue arrastrar una restricción que
no existía.

Y esperar tiene su propio costo: sin checkout no hay self-serve, y sin
self-serve no se produce la señal con la que [ADR-0013](./0013-gtm-self-serve-sin-icp.md)
se comprometió a decidir el ICP. El tier Free es el instrumento de medición; un
checkout apagado lo deja sin la mitad de los datos (quién convierte).

**La única etapa que sobrevive es la LLC**, y sigue atada al mismo disparador:
~USD 2-3k/mes recurrentes, o un cliente corporativo que exija contratar con una
entidad de EE.UU.

### La escalera de precios

| | **Free** | **Team** |
| --- | --- | --- |
| Precio | USD 0 | **USD 18 por Approver por mes** |
| Approvers | 3 | ilimitados |
| Kind Policies (además de la default) | 2 | ilimitadas |
| Requests | 100 por ventana móvil de 30 días | ilimitadas |
| Export firmado de evidencia | — | sí |

**`sso_only` salió de la escalera (ZUR-54, 2026-09-16).** Se vendía como
feature del plan Team sin IdP que lo hiciera cumplir: el único sign-in que
existe es Google (ADR-0003). El setting y la entitlement `sso` se sacaron del
Console y de `plans.ts`; el precio no cambia. Vuelve a la tabla el día que
haya un IdP de verdad detrás, en el mismo PR que lo implemente.

Tres decisiones dentro de la escalera:

- **Por Approver, nunca por request.** Cobrar por request le pone precio a usar
  el producto: un cliente que duda antes de mandar una aprobación la aprueba a
  mano en Slack, que es justo el comportamiento que Quirna existe para
  reemplazar.
- **Dos Kind Policies en Free, no una.** Con una sola al lado de la default
  nunca se ve la feature en sí, que es *elegir* entre kind policies.
- **Pasarse del límite no rompe nada.** Sobre el techo de requests la request
  igual se crea: del otro lado hay un pipeline pausado, no una persona.
  Auto-aprobar por encima del límite quedó rechazado de plano y no se
  reconsidera — un producto de seguridad que falla *abierto* cuando alguien no
  paga es el titular que termina con la empresa.

USD 18 es una hipótesis para mover con datos, no una convicción. El detalle
operativo (qué módulo decide, qué pasa en `past_due`, el guard de abuso a 10×)
vive en [`docs/product-shape.md`](../product-shape.md) y en
`apps/api/src/plans.ts`, que es el único lugar que responde "qué puede hacer
esta org".

### Ilimitado no es ilimitado: la marca de uso justo (ZUR-62, 2026-09-17)

"Ilimitado" en Team describe **el precio, no el sistema**. Hasta hoy describía
los dos, y eso era un error de dos lados:

- `admitRequest` salía temprano cuando el plan no tenía línea, así que el guard
  de abuso protegía únicamente a Free — el tier donde no hay nada en juego — y
  dejaba sin techo al tier que sí tiene integraciones de verdad detrás. Un loop
  desbocado en el pipeline de un cliente que paga podía llenar el archivo
  SQLite, que es exactamente la pared que [ADR-0021](./0021-quedarse-en-sqlite-indices-y-backups.md)
  dijo que había que mirar.
- No existía ningún momento en que nos enteráramos de que una cuenta corre a
  volumen industrial. El cliente de 3 Approvers y 200.000 requests por mes
  pagaba USD 54 y nadie lo sabía.

Se agregan dos números absolutos, los dos configurables por entorno:

| | Valor por defecto | Qué hace | Quién se entera |
| --- | --- | --- | --- |
| `QUIRNA_FAIR_USE_REQUESTS` | 5.000 / 30 días | **nada** — solo avisa | nosotros |
| `QUIRNA_UNLIMITED_REQUEST_CEILING` | 50.000 / 30 días | refusa con `429` | el caller |

La marca de uso justo **no cobra, no limita y no se le muestra al cliente**:
es el disparador de una conversación comercial, no una notificación de
producto. Tampoco se escribe como evento de auditoría, a diferencia del soft
cap de Free — los eventos a nivel org entran en el export firmado de evidencia
([ADR-0017](./0017-evidence-export.md)), y una señal comercial nuestra no
tiene nada que hacer adentro de un artefacto de cumplimiento que el cliente le
entrega a un auditor. Una línea de log (ADR-0018) y un mail al operador son
todo el mecanismo.

El techo sí refusa, y refusar a alguien que paga es peor que refusar a alguien
que no paga. Por eso la marca está 10× por debajo: una cuenta real que crece
hacia ese volumen cruza la marca semanas antes y se reprecia a mano; un loop
desbocado recorre la misma distancia en minutos. Si una org paga y llega al
techo por una razón legítima, el que falló fue el que no tuvo la conversación.

### Cuándo se vuelve a discutir el eje de precio (2026-09-19)

"Se revisa con datos" no se ejecuta solo, así que el gatillo queda escrito:

- **Cuándo:** con **10 organizaciones pagas**, o antes si llegan **tres**
  avisos de uso justo de orgs distintas en una misma ventana de 30 días.
- **Qué se mira:** la distribución de `requests_per_approver`, que el aviso
  ya calcula y loguea (`plans.recordFairUse`). Es el número que esta decisión
  no tenía: cobramos por Approver y entregamos requests, y nadie sabe todavía
  cómo se mueven juntos.
- **Qué se decide:** si la mediana de requests por Approver crece mientras la
  cantidad de Approvers no, el precio se está desacoplando del valor —
  el cliente que más rutea por Quirna es el que menos paga. La respuesta a
  eso **no es overage** (ver la sección siguiente, que sigue vigente): es un
  escalón por arriba vendido por otra cosa (retención del rastro, SSO,
  ambientes, soporte).
- **Qué no es gatillo:** una sola org ruidosa. Para eso está la conversación
  comercial que el aviso dispara.

El aviso es el único instrumento para juntar esa distribución, así que tiene
que llegar a una casilla que se lea: `QUIRNA_OPERATOR_NOTIFY_TO`. Si no está
seteada cae a `QUIRNA_WAITLIST_NOTIFY_TO` y la señal se mezcla con las altas
de la waitlist. En producción, al 2026-09-19, está sin setear.

### Por qué no hay cobro por request excedente

Se evaluó explícitamente (2026-09-17) poner un tope de 5k en Team con cargo por
request adicional, y se rechazó. El overage es cobrar por request con un bloque
gratis adelante: arriba del tope el cliente vuelve a tener un contador
corriendo en la cabeza, que es el comportamiento que el bullet "por Approver,
nunca por request" existe para evitar. Y en Quirna el daño es peor que en un
SaaS común, porque el export firmado de evidencia vale en la medida en que el
rastro esté **completo** — un cliente que elige qué aprobaciones rutear para no
gastar cuota rompe el producto que le vendimos.

Aparte, un medidor obliga a asumir hoy el ICP que
[ADR-0013](./0013-gtm-self-serve-sin-icp.md) decidió no declarar. Un gate de
deploy con 30 devs son ~1.500 requests/mes y entra cómodo en 5k; aprobación de
accesos más exports más refunds son miles por día y lo queman en una semana.
Elegir el número antes de tener la distribución es fijar el eje de
monetización a ciegas, y si se elige bajo el overage pasa a ser el precio real
sin que nadie lo haya decidido. Facturas variables son además un bloqueador de
compra conocido para el equipo de plataforma que tiene que defender el
presupuesto.

Si el patrón se repite, la forma correcta de capturar el uso pesado es un tier
con precio cerrado negociado por volumen — bandas, no unidades. Eso se decide
con el dato, no ahora: `scripts/gtm-signals.ts` reporta **requests por
Approver** sobre la ventana móvil de 30 días, que es la razón exacta de la que
depende esta pregunta, y marca las orgs que pasaron la marca de uso justo.

### Apple

Se paga el **Apple Developer Program ($99/año)** cuando se vaya a conectar el
push con la API, no antes. Hasta ahí alcanza la cuenta gratis para UI y
navegación. El titular es **persona física** (bundle id `com.quirna.app`)
— la inscripción como organización requiere número D-U-N-S y demora semanas.

Se firma únicamente el *Free Applications Agreement*. El *Paid Applications
Agreement* (que exige W-8BEN, datos bancarios y declarar ingresos ante Apple)
**no se firma nunca** mientras el cobro sea externo.

## Consequences

- **Regla dura en `apps/mobile`**: la app de iOS no menciona precios, no tiene
  botón de suscripción y no linkea al checkout. Solo login. Romper esto es
  rechazo en App Review.
- **El precio ahora es público**, porque self-serve lo exige
  ([ADR-0013](./0013-gtm-self-serve-sin-icp.md)). Eso invierte lo que decía
  ADR-0005, y el sitio tiene que mostrarlo.
- **El merchant of record cobra más** (del orden de 4-5% vs ~3% de Stripe) y eso
  es deliberado: a cambio emite la factura al cliente y absorbe IVA/sales tax de
  cada país, que es justo lo que un titular sin estructura no puede resolver.
- **El entitlement vive server-side**, en la Organization (`plan`, `plan_status`,
  límites), y se chequea en `apps/api` — nunca en el cliente. `plans.ts` es la
  única costura; si se esparcen chequeos tipo `isPro` por la UI móvil o el
  Console, esto se vuelve caro. La API reporta `plan` y `usage` en
  `/v1/dashboard/overview` y `/v1/dashboard/plan` **solo para mostrar**.
- **El primer ingreso dispara obligaciones fiscales reales**: monotributo cat. A
  con reducción por relación de dependencia. *Actualizado 2026-09-18:* el alta
  se resuelve antes del **primer retiro de payouts**, no antes de abrir el
  checkout. Polar es merchant of record y retiene el saldo, así que un cliente
  puede pagar antes del alta; los USD recién nos llegan al retirar. El momento
  exacto se confirma con el contador (ver abajo).
- **Migrar del MoR a Stripe es molesto** (hay que rehacer las suscripciones
  activas) y se acepta a sabiendas: es un problema que solo aparece si el
  producto funciona.
- Esto **no es asesoramiento fiscal**. La parte impositiva argentina se mueve
  rápido; validar con un contador que haga exportación de servicios antes del
  primer cobro.

## Alternativas descartadas

- **IAP de Apple**: 15-30% de comisión, y además obligaría a modelar la compra
  por usuario individual cuando la que paga es la Organization. Innecesario: la
  guideline 3.1.3 exime a este modelo.
- **LLC desde el día cero**: USD 500-1.000/año de costo fijo con cero usuarios,
  y no evita declarar en Argentina. Es infraestructura de cobro, no un escudo.
- **Stripe directo**: imposible con entidad argentina.
- **Paddle / Lemon Squeezy**: ninguno de los dos permite confirmar el payout a
  Argentina contra documentación pública (ver la tabla en "Cobro"). Quedan como
  alternativas si Polar falla en el KYC.
- **Tope de 5k en Team con cargo por request excedente**: rechazado el
  2026-09-17 — ver "Por qué no hay cobro por request excedente". En una línea:
  es cobrar por request con un bloque gratis adelante, le pone precio al acto
  de usar el producto justo donde el export de evidencia necesita que el rastro
  esté completo, y obliga a elegir el número del medidor antes de tener la
  distribución de requests por Approver.
- **Checkout apagado hasta el primer cliente**: era la decisión original. Se
  revierte porque el argumento que la sostenía —costo fijo— no aplica a un MoR,
  y porque sin checkout no se mide quién convierte.
