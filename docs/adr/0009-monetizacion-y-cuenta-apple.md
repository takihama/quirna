# ADR-0009: Monetización — cobro fuera de la App Store, sin estructura hasta el primer ingreso

## Status

accepted — 2026-09-10

## Context

Quirna necesita eventualmente cobrar, y la app de iOS necesita eventualmente
publicarse. Hoy no hay ni un usuario: `apps/api` no tiene ningún concepto de
`plan`, `quota` ni `billing`, y la app móvil no está publicada. Las decisiones
se tomaron ahora para no cerrarse puertas, no para ejecutarlas ya.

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

Stripe directo no es opción: **no opera con entidades argentinas**. Las dos
salidas son una LLC en EE.UU. (que habilita Stripe) o un merchant of record
que sí paga a Argentina.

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

**App de iOS gratis, cobro en la web mediante merchant of record, y ninguna
estructura fiscal ni societaria hasta que haya un primer ingreso real.**

En tres etapas:

| Etapa | Disparador | Qué se hace |
| --- | --- | --- |
| **Hoy** | cero usuarios | App gratis, waitlist, checkout armado pero apagado. Cero ingresos, cero obligaciones. |
| **Primeros clientes** | primer cobro | Merchant of record (Lemon Squeezy o Paddle) + monotributo cat. A con reducción por relación de dependencia. |
| **Escala** | ~USD 2-3k/mes recurrentes, o un cliente corporativo que exija contratar con entidad de EE.UU. | LLC + Stripe, con contador. |

Sobre Apple: se paga el **Apple Developer Program ($99/año)** cuando se vaya a
conectar el push con la API, no antes. Hasta ahí alcanza la cuenta gratis para
UI y navegación. El titular es **persona física** (bundle id
`com.takihama.quirna`) — la inscripción como organización requiere número
D-U-N-S y demora semanas.

Se firma únicamente el *Free Applications Agreement*. El *Paid Applications
Agreement* (que exige W-8BEN, datos bancarios y declarar ingresos ante Apple)
**no se firma nunca** mientras el cobro sea externo.

## Consequences

- **Regla dura en `apps/mobile`**: la app de iOS no menciona precios, no tiene
  botón de suscripción y no linkea al checkout. Solo login. Romper esto es
  rechazo en App Review.
- **Corrección (2026-09-11): Polar NO está descartado.** La versión original
  de este ADR decía que Polar quedaba afuera porque "paga vía Stripe Connect,
  que tampoco soporta payouts a Argentina". Eso era una inferencia, no un
  hecho, y es falso: Polar usa Stripe Connect **Express**, cuya cobertura es
  mucho más amplia (~120 países), y Argentina figura explícitamente en su
  lista de países soportados
  (https://polar.sh/docs/merchant-of-record/supported-countries, verificado
  2026-09-11). De los tres candidatos es el único cuyo payout a Argentina se
  puede confirmar contra documentación oficial: la página de "200+ países" de
  Paddle es de **compradores**, no de vendedores, y la elegibilidad del seller
  pasa por KYC manual; Lemon Squeezy paga a 79 países por banco y 200+ por
  PayPal, sin confirmación para Argentina. Sigue valiendo el consejo de
  verificar en el onboarding antes de construir encima — las listas cambian.
- **El merchant of record cobra más** (~5% vs ~3% de Stripe) y eso es
  deliberado: a cambio emite la factura al cliente y absorbe IVA/sales tax de
  cada país, que es justo lo que un titular sin estructura no puede resolver.
- **Nada que construir hoy en el código.** La única costura a respetar cuando
  llegue: el entitlement vive server-side en la Organization (`plan`, `status`,
  límites) y se chequea en `apps/api`, nunca en el cliente. Como todo ya está
  scopeado por `org_id`, es un campo y un middleware. Si se esparcen chequeos
  tipo `isPro` por la UI móvil, esto se vuelve caro.
- **Migrar del MoR a Stripe es molesto** (hay que rehacer las suscripciones
  activas) y se acepta a sabiendas: es un problema que solo aparece si el
  producto funciona.
- Esto **no es asesoramiento fiscal**. La parte impositiva argentina se mueve
  rápido; validar con un contador que haga exportación de servicios antes del
  primer cobro.

## Alternativas descartadas

- **IAP de Apple**: 15-30% de comisión, y además obligaría a modelar la compra
  por usuario individual cuando el que paga es la Organization. Innecesario:
  la guideline 3.1.3 exime a este modelo.
- **LLC desde el día cero**: USD 500-1.000/año de costo fijo con cero usuarios,
  y no evita declarar en Argentina. Es infraestructura de cobro, no un escudo.
- **Stripe directo**: imposible con entidad argentina.
