# ADR-0013: Go-to-market — self-serve y sin ICP declarado

## Status

accepted — 2026-09-12. **Supersedes [ADR-0005](./0005-gtm-strategy.md).**
**Corregido por [ADR-0020](./0020-primeros-usuarios-beta-cerrada.md) — 2026-09-15:**
self-serve sigue siendo la forma del producto, pero deja de ser el mecanismo de
adquisición de los primeros usuarios, y el criterio de decisión de ICP ("30 orgs
o 2026-12-31") se reemplaza por el de ADR-0020.

## Context

ADR-0005 apostó a dos cosas al mismo tiempo, y conviene separarlas porque solo
una de las dos se cae:

1. **Un ICP concreto**: compliance/seguridad en startups Serie A/B preparando su
   primer SOC2 Type II.
2. **Una motion sales-led** derivada de ese ICP: *"Un solo CTA claro: agendar 15
   min, no 'sign up' ni trial self-serve"*, y en la lista de **no incluir**,
   *"pricing público (compliance compra por conversación, no por tarjeta)"*.

La apuesta del ICP era razonable —dolor con fecha límite, presupuesto ya
asignado, comprador identificable— pero nunca se ejecutó hasta una conclusión.
El propio ADR-0005 admitía no tener criterio numérico para saber cuándo
descartarla (*"Ningún criterio de éxito numérico definido todavía"*), así que
hoy no hay ni evidencia a favor ni evidencia en contra. Lo que hay es la
ausencia de las 4-6 semanas de cold email que iban a producirla.

Mientras tanto el producto se movió y dejó a ADR-0005 contradiciendo al repo en
cuatro lugares:

- `apps/api/src/plans.ts` implementa una escalera de planes con un tier **Free**
  real (3 Approvers, 2 Kind Policies, 100 requests por ventana móvil de 30 días)
  y un tier **Team** con precio por Approver. Eso es una motion self-serve
  escrita en código.
- Las columnas `polar_customer_id` / `polar_subscription_id` viven en `orgs`
  (migración en `apps/api/src/db/migrations.ts`): checkout con tarjeta, no
  contrato tras una llamada.
- `@quirna/sdk` se publica en npm ([ADR-0012](./0012-sdk-publishing.md)) — un
  canal de adopción bottom-up que no pasa por ningún comprador de compliance.
- Sobre el límite del plan la request **igual se crea** (`admitRequest`), porque
  del otro lado hay un pipeline pausado y no una persona. Esa decisión solo
  tiene sentido si asumimos gente evaluando el producto gratis, sola.

O sea: la motion ya cambió de hecho. Este ADR la registra y, sobre todo, decide
qué hacer con el ICP.

## Decision

**La motion es self-serve. Y no declaramos ICP: decimos explícitamente que no
lo sabemos, qué vamos a medir para saberlo, y cuándo lo llamamos.**

### Self-serve

El camino por defecto es registrarse, quedar en Free, y llegar al techo usando
el producto. Sin demo obligatoria, sin llamada previa, sin lista de espera.

El cold email **baja de motion a canal**. Sigue siendo una forma válida de
llevar tráfico a la landing; deja de ser el mecanismo por el que alguien se
convierte en cliente. La diferencia práctica: el email manda a `quirna.com`, no
a un calendario.

### Sin ICP

No reemplazamos "compliance/SOC2" por otro perfil inventado. Inventar un ICP de
repuesto sin datos es precisión falsa, y sale caro de la misma forma que salió
caro el anterior: tres meses de copy apuntado al lector equivocado.

Lo que sí declaramos es **el instrumento de medición**. El tier Free existe,
entre otras cosas, para responder cuatro preguntas:

| Pregunta | Señal concreta | De dónde sale |
| --- | --- | --- |
| ¿A qué tamaño de equipo le sirve? | Cantidad de Approvers invitados en los primeros 7 días | Meter `approvers` en `plans.ts` |
| ¿Para qué lo usan primero? | El `kind` de la primera Approval Request de cada org | `kind_policies` + la primera request creada |
| ¿Dónde aprieta el techo? | Cuál de los tres límites (approvers / policies / requests) se toca primero | Evento de auditoría `plan_limit_reached` |
| ¿Quién paga? | Qué tienen en común las orgs que pasan a Team | Cruce de las tres anteriores con `plan_status` |

**Cuándo decidimos:** cuando haya **30 orgs** con al menos una Approval Request
real creada, o el **2026-12-31**, lo que pase primero. En ese momento se escribe
un ADR que declara ICP con los datos, o que declara explícitamente que la señal
no alcanzó y extiende la ventana. Treinta no es un número estadístico: es la
cantidad a partir de la cual un patrón repetido deja de ser anécdota, y es
alcanzable en el horizonte en que el copy todavía se puede reescribir barato.

## Consequences

- **Pricing público, obligatorio.** ADR-0005 lo prohibía explícitamente. Se
  invierte: sin precio visible no hay self-serve, porque el usuario tiene que
  poder decidir solo. La escalera está en
  [ADR-0009](./0009-monetizacion-y-cuenta-apple.md) y el detalle operativo en
  [`docs/product-shape.md`](../product-shape.md).
- **El CTA de `apps/site` cambia** de "agendar 15 min" a registrarse. El sitio
  sigue lo que dice su canvas ([ADR-0008](./0008-public-site.md)); este ADR
  cambia qué tiene que decir el canvas, no quién manda sobre el copy.
- **El copy deja de ser compliance-first.** Los "hints para la landing" de
  ADR-0005 —hablar el idioma de auditoría, evitar el vocabulario del producto,
  liderar con SOC2— quedan sin efecto. Están escritos para un lector que ya no
  asumimos.
- **Hay que instrumentar antes de poder decidir.** Las cuatro señales de arriba
  salen de datos que la API ya tiene, pero nadie las está leyendo todavía. Sin
  eso, 2026-12-31 llega y no hay con qué llamar la decisión: el riesgo real de
  este ADR no es elegir mal el ICP, es llegar a la fecha sin haber medido.
- **Product Hunt sigue pospuesto**, por la misma razón que en ADR-0005 (lanzar
  sin audiencia propia lo hunde en el algoritmo). Lo que cambia es que ahora el
  tier Free es un camino plausible para juntar esa audiencia.
- Riesgo aceptado: self-serve sin ICP significa aceptar un período de
  adquisición difusa y probablemente lenta. Se elige eso por encima de seguir
  optimizando un mensaje cuyo destinatario nunca confirmamos.

## Cómo se leen las cuatro señales (2026-09-16, ZUR-55)

`bun run scripts/gtm-signals.ts [--db data/quirna.sqlite] [--exclude <org_ids>] [--json]`

Abre la SQLite en `readonly` y devuelve las cuatro respuestas por org más el
resumen. Se corre a mano, contra el archivo vivo o contra un snapshot de
`scripts/backup.ts`. No hay dashboard ni proveedor: ADR-0018 los difirió hasta
después de GTM, y esta es una decisión que se toma una vez.

Detalles que importan al leer la salida:

- Los Approvers se cuentan como los cuenta el meter de `plans.ts` (roles que
  pueden decidir), así que la señal y el límite del plan nunca discrepan.
- Un `*` en el primer `kind` significa que no tenía Kind Policy propia y cayó
  a la default: es cómo *llamaron* a la request, no un camino que configuraron.
- El tercer techo tenía un agujero: `plan_limit_reached` solo se escribía para
  el meter `requests`; approvers y policies se negaban con un 402 que no
  dejaba rastro, así que la pregunta "cuál se toca primero" no tenía respuesta
  en los datos. `checkLimit` ahora registra la **primera** negativa de cada
  meter (la segunda no es un dato nuevo, y el evento aparece en el Activity de
  la org). El meter `requests` conserva su regla propia —una vez por ventana
  móvil, porque también dispara el mail a los Admins— y el script toma el
  evento más viejo de cada meter en cualquier caso.
- El resumen imprime cuántas orgs tienen al menos una request real, que es el
  gatillo declarado arriba (30 orgs o 2026-12-31), no una métrica de vanidad.

Lo que el script **no** contesta es el riesgo de negocio de ADR-0020 §5: si el
segmento que aparece son equipos corriendo agentes, 1-2 aprobadores con miles
de requests nunca salen del Free y cobrar por Approver se rompe. Eso se ve
cruzando `APPR 7d` bajo con `REQS` alto en la misma fila, y si aparece va a un
ADR nuevo sobre la unidad de cobro.

## Lo que ADR-0005 dejó y sigue valiendo

- No fabricar logos ni testimonios falsos. Si todavía no hay clientes, "hecho
  por ingenieros que ya pasaron por esto" es mejor que mentir.
- Los ADRs de este repo son contenido reutilizable (hilos, posts). Eso no
  dependía del ICP.
- El canal orgánico (X, Reddit) sirve para credibilidad y primeros usuarios.
  Antes era "secundario al cold email"; ahora los dos son canales al mismo
  nivel, alimentando el mismo registro self-serve.
