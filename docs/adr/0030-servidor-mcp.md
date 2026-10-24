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

### `isError` significa que la tool no pudo correr, nunca que la respuesta fue no

Aprobado, rechazado, vencido, cancelado y "todavía pendiente" son todos
**llamadas exitosas**: en los cinco preguntamos y obtuvimos una respuesta.
`isError: true` queda reservado para los casos en que no llegamos a saber nada
—la API inalcanzable, una key rechazada, la llamada abortada—, que es la
semántica que el propio SDK de MCP usa (`McpServer.createToolError` lo pone
solo cuando el handler tira una excepción).

Primero se implementó al revés, marcando el rechazo como error con el argumento
de que el modo de falla que importa es un agente que lee un resultado tranquilo
y sigue de largo. El riesgo es real, pero el remedio estaba mal elegido y se
deja escrito porque **parece más seguro de lo que es**:

- **Se contradice con `idempotentHint: false`.** Ese flag existe porque
  reintentar `request_approval` le pide a un *segundo* humano que apruebe lo
  mismo — y `isError` es justamente la señal que empuja a un cliente a
  reintentar. Juntos le dicen al cliente que haga la única cosa que la
  herramienta no puede hacer.
- **Colapsa "Ana dijo que no" con "la API está caída"** en un solo bit. Son
  opuestos: una respuesta autoritativa contra no saber nada. El agente tendría
  que leer el texto para distinguirlos, que era exactamente la justificación
  para no confiar en el texto.

Lo que hace el trabajo es **el texto y su orden**: un modelo lee con más
fiabilidad el principio del resultado, así que todo desenlace no autorizado
—incluidos los fallos de infraestructura— abre con `NOT AUTHORIZED` antes que
cualquier otra cosa, y `structuredContent` lleva `authorized` para quien
parsea en vez de leer.

Fail-closed no cambia: no hay ningún camino distinto de `approved` que se lea
como permiso. Es la misma postura que el resto del sistema —`admitRequest` deja
pasar la request sobre el techo del plan pero **nunca auto-aprueba**, y una
Condition faltante o incomparable falla cerrada pidiendo humano (ADR-0009,
`plans.ts`)— expresada en el canal correcto.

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

### Cómo se publica: igual que el SDK, con su propio mirror

Publicar un servidor MCP **es** publicar un paquete npm: lo que lo hace
instalable en una línea es el `bin`, que el cliente del agente corre con
`npx -y @quirna/mcp`. No hay nada que subir a ningún lado central.

Se replica la maquinaria de [ADR-0020](./0020-sdk-release.md) tal cual, porque
las restricciones son las mismas: npm exige que el repo del workflow coincida
con `repository.url`, y no genera provenance para repos privados. **El monorepo
sincroniza y taggea; el mirror publica.**

- `.github/workflows/mcp.yml` — `workflow_dispatch` únicamente, corre el
  release check, se niega si no es `main` o si la versión ya está en npm,
  rsyncea `packages/mcp/` a `quirna/quirna-mcp` y taggea `v<version>`.
- `packages/mcp/.github/workflows/publish.yml` — inerte en el monorepo, activo
  en el mirror; publica con `--provenance` al ver el tag.
- Deploy key propia (`QUIRNA_MCP_DEPLOY_KEY`), write solo sobre ese repo.
- `packages/mcp/scripts/release-check.sh` — corre de los dos lados.
- `scripts/publish-mcp-setup.sh` — el wizard que hace la preparación de una
  sola vez: crear **y sembrar** el mirror, la deploy key, el placeholder
  publicado a mano, y el trusted publishing. Después de correrlo, un release es
  bump de versión, merge y apretar el botón.

### Lo que el primer release enseñó (2026-09-20)

`0.1.0` salió al cuarto intento. Ninguna de las cuatro fallas fue del código
del servidor, y las cuatro estaban tapadas por la anterior. Quedan escritas
porque la mitad venía de suponer que lo del SDK había sido como decía el ADR.

1. **Un mirror vacío no se puede clonar.** `actions/checkout` corre
   `git ls-remote --exit-code --symref <url> HEAD`, que sale 2 cuando no hay
   refs. El wizard decía de crear el repo *empty, no README*, y después el
   workflow no lo toleraba. El mirror del SDK no había nacido vacío —alguien lo
   sembró a mano— y eso nunca se escribió. **Ahora lo siembra el wizard.**

2. **El `bun.lock` del monorepo escondía un conflicto de dependencias.**
   `@quirna/mcp` pedía `zod: ^3.25.0` y `@modelcontextprotocol/sdk` pide
   `^3.25 || ^4.0`. Con el lockfile las dos se aplastan en una sola copia; sin
   él —el mirror, y **cualquier usuario que instale**— el SDK se resuelve su
   propio Zod 4 y los tipos dejan de ser asignables. El release check pasaba de
   un lado y fallaba del otro, con el tag ya pusheado. Se arregló pidiendo
   `^4.0.0`, y el check ahora **compila primero como compilaría un clon nuevo**,
   así que la próxima divergencia de este tipo se cae antes de que exista el tag.

3. **Un token de npm no puede hacer el primer publish.** npm dejó de permitir
   que los tokens saltéen 2FA, así que CI come `EOTP` y un runner no tiene cómo
   contestar un OTP. El paquete se crea publicando un `0.0.0` **a mano**, y
   recién sobre un paquete que existe se puede configurar trusted publishing.
   Es exactamente lo que había pasado con `@quirna/sdk@0.0.0` y nadie lo había
   anotado. El wizard pedía un token que nunca iba a servir.

4. **Al trusted publisher hay que tildarle `Allow npm publish`.** Sin ese tilde
   solo puede *stagear*, y `publish.yml` corre `npm publish` directo.

El estado final no tiene ninguna credencial de larga vida: el mirror no guarda
ningún secret de npm y publica por OIDC. Se verifica con
`npm view @quirna/mcp@<v> _npmUser`, que tiene que decir
`GitHub Actions <npm-oidc-no-reply@github.com>`.

**El release check no verifica un import, verifica el ejecutable.** Es la
diferencia con el del SDK y es donde está el valor: empaqueta el tarball, lo
instala en un proyecto Node pelado, typechequea la superficie de librería con
`nodenext`, comprueba que sin `QUIRNA_API_KEY` sale distinto de cero nombrando
la variable, y después **levanta `quirna-mcp` por stdio como lo hace Claude
Code** y exige las dos tools con sus schemas de entrada y salida. Un `import`
que funciona no prueba nada acá: los modos de falla son un shebang que se
perdió, una dependencia que se empaquetó de más o de menos, un `bin` que apunta
a la nada, o un servidor que se muere en el handshake.

Consecuencia de la regla de autocontención, que mordió dos veces: `prebuild`
construye el SDK **solo si `../sdk` existe**. En el workspace hace falta porque
el symlink apunta al fuente sin construir; en el mirror ese directorio no
existe y `@quirna/sdk` viene de npm con su `dist/` ya hecho.

## Consequences

- **Un paquete publicado tiene que ser autocontenido, y eso gana sobre "no
  copiar código".** `@quirna/mcp` tiene el mismo problema de extensiones en los
  `.d.ts` que [ADR-0020](./0020-sdk-release.md) documenta para el SDK. El
  primer intento fue mover `fix-dts-extensions.ts` a `scripts/` en la raíz y
  compartirlo. **Estaba mal y habría roto el release del SDK**: el workflow
  hace `rsync -a --delete packages/sdk/ mirror/`, así que al mirror solo viaja
  ese directorio y `../../scripts/…` no existe ahí — el `prepublishOnly` habría
  fallado en el próximo release.

  La salida no fue duplicar el script sino no necesitarlo: `@quirna/mcp`
  escribe los specifiers relativos ya con `.js` en el fuente
  (`from "./config.js"`). El SDK no puede hacer eso porque Metro lee su `src/`
  a través de la condición `react-native` y no mapea `.js` a `.ts`; este
  paquete es un CLI de Node que Metro nunca toca. `packages/sdk` queda
  **exactamente como estaba**, sin script de post-proceso nuevo y sin tocar su
  ruta de publicación.

  La regla general que queda: cualquier paquete que se sincronice solo a un
  mirror no puede depender de nada fuera de su directorio.
- **`@quirna/mcp` depende de `@quirna/sdk` por versión** (`^0.2.0` desde
  0.1.3; antes `^0.1.0`, que en 0.x no alcanzaba la 0.2), no por
  `workspace:*`: es la que se publica, y la que un consumidor de npm instala.
  Su `prebuild` construye el SDK porque el emit de tipos resuelve contra el
  `dist/` del SDK, que es lo que ese consumidor va a ver.
- **El texto que devuelven las herramientas es superficie pública.** Lo lee un
  modelo que va a actuar en consecuencia; cambiarlo es un cambio de producto,
  no de redacción. `src/outcome.ts` es el único lugar donde vive.
- **Publicado en npm y en el MCP Registry oficial.** Este ADR no decidía
  publicarlo; la decisión se tomó después, cuando Quirna salió público
  (2026-09-25), y el disparador de `docs/plan-distribucion.md` quedó superado.
  Desde 0.1.1 el paquete lleva `mcpName: io.github.quirna/mcp` y un
  `server.json`, y el `publish.yml` del mirror, después de `npm publish`, lo
  registra en `registry.modelcontextprotocol.io` con `mcp-publisher login
  github-oidc`: el token OIDC del run prueba que es de la org `quirna`, dueña
  del namespace `io.github.quirna/`. Sin secretos ni login interactivo.
  `release-check.sh` exige que `server.json` coincida con `package.json`,
  porque el registry valida después de que npm ya publicó.
