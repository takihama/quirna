# ADR-0030: Servidor MCP — dos herramientas, y la regla de que solo `approved` es éxito

## Status

accepted — 2026-09-19 (ZUR-56).

## Context

Hoy la única forma de que un agente pida autorización a Quirna es que alguien
escriba código con `@quirna/sdk`. Eso es una barrera de una tarde, y deja el
producto fuera del lugar donde está la conversación: los clientes de agentes
(Claude Code, Cursor, Claude Desktop) suman herramientas con una línea de
configuración, no con una integración.

ZUR-56 pide un servidor MCP y decide la forma: **superficie mínima, una sola
herramienta** que cree la Approval Request y espere la decisión — el
equivalente de `approvals.require`. El razonamiento es el correcto y se
sostiene entero: el Kind, la Condition y el quórum ya viven en la Policy de la
org, así que no hay nada para configurar por agente. Es además la respuesta a
la objeción dominante que el barrido de X registró: *"si tenés que configurar
los permisos de cada agente, ya perdiste"*.

El ticket dejó dos cosas abiertas: cómo se resuelve la credencial, y qué pasa
cuando el agente corre desatendido y nadie decide.

## Decision

**Un paquete `@quirna/mcp` publicado en npm, ejecutable como `quirna-mcp` sobre
stdio, con dos herramientas.**

### Dos herramientas, no una

`request_approval` crea y espera. `check_approval` toma un `approval_id` y
espera esa request ya existente.

La segunda es la única desviación de ZUR-56 y existe por el caso que el ticket
dejó abierto. Un cliente de agentes corta una tool call por timeout en decenas
de segundos; un humano tarda minutos. Sin una forma de nombrar una request que
ya existe, un agente que vuelve de una llamada cortada solo puede llamar a
`request_approval` de nuevo — **poniendo la misma acción delante de un segundo
aprobador**, que es peor que cualquier cantidad de superficie de API.

Lo que sí se respeta del ticket es lo que importaba: ninguna de las dos
herramientas toma quórum, aprobadores ni expiración. Eso lo decide la org en el
Console, una vez, para todos los callers. Un agente que pudiera elegir sus
propios aprobadores no sería un control, y una inyección de prompt tampoco
puede elegirlos.

### Dos timeouts distintos, y solo uno vence la request

- `QUIRNA_WAIT_MS` (90s por defecto) es cuánto espera **la tool call** antes de
  devolver el id para que el agente retome. La request sigue viva.
- La expiración de la Policy es cuánto vive **la request**. Es la única que la
  puede dar por vencida.

Que una request expire porque el agente corría a las 3am y nadie miró el
teléfono **es el comportamiento correcto**, no un bug para rodear. Si un agente
necesita correr sin nadie despierto, la respuesta es una Policy cuya Condition
no pida humano para ese caso — no un timeout más largo. Queda documentado como
tal en el README del paquete.

### Solo `approved` es un resultado exitoso

`rejected`, `timed_out`, `cancelled`, "todavía pendiente" y "no se pudo llegar a
Quirna" vuelven todos como **tool error** (`isError: true`), con un texto que
le dice explícitamente al modelo que no ejecute.

Un rechazo no es un error —es el producto funcionando— así que esto merece
justificarse. El modo de falla que importa acá no es un rechazo ruidoso: es un
agente que lee un resultado tranquilo y sigue de largo igual. `isError` es la
única señal que todos los clientes MCP le muestran al modelo. Un rechazo
marcado de más cuesta un reintento; uno marcado de menos cuesta lo que el
agente estaba por hacer.

Es además la misma postura que el resto del sistema: `admitRequest` deja pasar
la request sobre el techo del plan pero **nunca auto-aprueba**, y una Condition
faltante o incomparable falla cerrada pidiendo humano (ADR-0009, `plans.ts`).
Esta es esa regla en el borde donde un modelo decide qué hacer después.

Ningún handler puede lanzar: una excepción se convierte en un error de
protocolo que la mayoría de los clientes le muestra al modelo como un string
opaco, y "la herramienta de aprobación se rompió" es el mensaje que jamás puede
confundirse con "dale".

### La credencial

Va en `QUIRNA_API_KEY`, en el bloque de env del cliente de agentes. Es el único
mecanismo que esos clientes tienen, así que no hay elección real; lo que sí hay
es cómo se acota el daño:

- **Una System key por agente**, no una compartida. El Console ya permite
  acotar por Kind (`systemForKey` → `kinds`), así que una key filtrada solo
  puede pedir lo que esa lista permite.
- **Una System key solo puede pedir, nunca decidir.** Decidir exige una sesión
  de usuario en el teléfono con biometría y challenge nonce. Es la propiedad
  que hace que esta credencial sea tolerable en un dotfile.
- **Rotación** en el Console (ADR-0004) cuando el archivo termina donde no
  debía.

### Dependencia del SDK oficial de MCP

`@modelcontextprotocol/sdk` es una dependencia, no un framework HTTP:
[ADR-0010](./0010-bun-native-http.md) prohíbe frameworks en `apps/api`, donde
el router propio nos ahorra una dependencia en la ruta crítica del producto.
Acá es al revés — el código corre en la máquina de un tercero y tiene que
hablar un protocolo versionado con clientes que no controlamos. Reimplementar
JSON-RPC a mano cambiaría una dependencia por incompatibilidades sutiles con
Claude Code y Cursor, que es exactamente lo que este paquete existe para evitar.
Las dependencias quedan externas en el bundle (`--packages external`), así que
el paquete publicado pesa ~16 KB.

## Consequences

- **`scripts/fix-dts-extensions.ts` se movió** de `packages/sdk/scripts/` a la
  raíz y toma el directorio como argumento: los dos paquetes publicados lo
  necesitan y la guía del repo prohíbe copiar código entre paquetes. El build
  del SDK cambió en consecuencia.
- **`@quirna/mcp` depende de `@quirna/sdk` por versión** (`^0.1.0`), no por
  `workspace:*`: es la que se publica, y la que un consumidor de npm instala.
  Su `prebuild` construye el SDK porque el emit de tipos resuelve contra el
  `dist/` del SDK, que es lo que ese consumidor va a ver.
- **El texto que devuelven las herramientas es superficie pública.** Lo lee un
  modelo que va a actuar en consecuencia; cambiarlo es un cambio de producto,
  no de redacción. `src/outcome.ts` es el único lugar donde vive.
- **Queda pendiente la secuencia de GTM.** `docs/plan-distribucion.md` pone el
  servidor MCP en la Capa 2, con disparador de 3 orgs con uso repetido. Este
  ADR construye el paquete; **no decide publicarlo en npm ni anunciarlo**. Esa
  es una decisión aparte, y el disparador del plan sigue en pie.
