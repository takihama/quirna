# ADR-0027: Seguridad del VPS: quién puede llegar a qué, y cómo está configurado

## Status

accepted — 2026-09-19. Cierra ZUR-64 y avanza ZUR-65. Complementa ADR-0007
(hosting en VPS + Coolify).

> **2026-10-23 / 2026-10-24: migración a OVH en curso.** Lo que sigue
> debajo del banner aún describe el servidor de UpCloud tal como quedó
> configurado (ya no responde). El estado del host nuevo y el corte de DNS
> están en [Migración a OVH](#migración-a-ovh-en-curso--dns-cutover-2026-10-24)
> y en `docs/vps-setup-playbook.md`. Cuando apps/restore y §16 cierren, este
> ADR se reescribe con el estado real en el mismo PR.
>
> **2026-10-24:** IPv4 `40.160.103.34`, IPv6 `2604:2dc0:101:200::5d9c`, Tailscale `quirna-va1`=`100.110.149.13` (Beauharnois). Host §2–§5 + hostname + Coolify **v4.5.0** + 2FA + Origin CA (expira 2041-10-20) + Full (strict) + lockdown Traefik + **DNS cutover** (A `coolify`/`api`/`console`/apex → `40.160.103.34`, proxied; previo `85.9.193.19`). Verificado: coolify → 302; api/console/apex → 503 hasta redeploy. Falta §6 edge firewall, GitHub App, apps/restore, backups, monitoring. No hay copia de la
> `QUIRNA_SIGNING_PRIVATE_JWK` de `k_2026-09-10`: el restore acuña un `kid`
> nuevo y JWKS conserva la mitad pública del snapshot del 2026-09-18. R2
> queda en el plan gratis, con bucket lock de 30 días.

> **Este ADR es un documento vivo.** Es la fuente de verdad sobre cómo está
> asegurado el servidor de producción. Cualquier cambio de configuración de
> seguridad (firewall, acceso al panel, SSH, Tailscale, Cloudflare,
> credenciales, usuarios) actualiza este archivo **en el mismo PR**, o en el
> mismo día si el cambio se hizo desde un panel. Si este documento y el
> servidor no coinciden, el documento está roto: corregirlo es parte del
> trabajo.
>
> Para comprobar que sigue siendo cierto, corré `scripts/security-scan.sh`
> desde la Mac. Cada regla de este ADR tiene un check en ese script.

## Context

El 2026-09-18 auditamos el VPS (`quirna-nyc1`, UpCloud NYC1, `85.9.193.19`)
y encontramos que la protección del panel de Coolify era más débil de lo que
creíamos:

- **Se podía saltar Cloudflare Access.** Access solo protege el tráfico que
  pasa por Cloudflare. Alguien que le hablaba directo a la IP, con el
  hostname del panel, llegaba al login de Coolify:
  `curl -sk --resolve coolify.quirna.com:443:85.9.193.19 https://coolify.quirna.com/login`
  devolvía 200. Coolify controla todo el servidor, así que su login era la
  única barrera real frente a algo equivalente a root.
- **Había dos tokens de API de Coolify**, los dos de la cuenta root. Uno tenía
  permisos de lectura, escritura y deploy, y ninguno se usaba.
- **Los puertos del panel (8000, 6001, 6002, 8080) escuchaban en todas las
  interfaces**, IPv4 e IPv6. Solo los cerraba el firewall de UpCloud, que
  vive fuera del repo y no se puede editar mientras la cuenta está en modo
  trial (ZUR-40).
- **`ufw` estaba apagado**, y aunque estuviera prendido no habría servido:
  Docker escribe sus reglas antes que las de `ufw`, así que `ufw deny` no
  afecta a los puertos que publica Docker.
- SSH recibía unos 900 intentos fallidos por día. Solo acepta llaves, así que
  ninguno podía entrar, pero confirma que el puerto está siendo escaneado.

## Decision

### 1. El panel de Coolify solo se abre por Tailscale

- **Cómo entrar:** conectado a Tailscale, abrir **`http://100.95.25.81:8000`**.
  El VPS está en la tailnet como `quirna-nyc1` y tiene el *key expiry*
  desactivado, para que no se caiga de la red a los 180 días.
- Es `http` sin TLS a propósito: el tráfico viaja cifrado dentro de
  WireGuard (Tailscale), y el puerto 8000 no se alcanza desde internet.
- Los logs en vivo andan sin configuración extra. Cuando el panel se abre
  en `host:puerto`, Coolify conecta los websockets a `host:6001`
  (`getRealtime()` en `bootstrap/helpers/shared.php`), y ese puerto también
  llega por la tailnet.
- **`coolify.quirna.com` queda público solo para `/webhooks/`**, que es por
  donde la GitHub App avisa de cada push. Cualquier otra ruta responde 403,
  entre por Cloudflare o directo por la IP.
- El *instance URL* de Coolify sigue siendo `https://coolify.quirna.com`.
  Cambiarlo rompería las URLs de webhook y callback registradas en la GitHub
  App.

El cierre es una *dynamic configuration* del proxy (Traefik v3.6), cargada
desde el panel: **Servers → localhost → Proxy → Dynamic Configurations**. En
el host es `/data/coolify/proxy/dynamic/coolify-lockdown.yaml..yaml` (el
doble `.yaml` lo agregó Coolify y no tiene efecto). Su contenido:

```yaml
http:
  middlewares:
    coolify-deny-public:
      ipAllowList:
        sourceRange:
          - 127.0.0.1/32
  routers:
    coolify-lockdown-https:
      entryPoints:
        - https
      rule: 'Host(`coolify.quirna.com`) && !PathPrefix(`/webhooks/`)'
      priority: 1000
      middlewares:
        - coolify-deny-public
      service: coolify
      tls:
        certresolver: letsencrypt
    coolify-lockdown-http:
      entryPoints:
        - http
      rule: 'Host(`coolify.quirna.com`) && !PathPrefix(`/webhooks/`)'
      priority: 1000
      middlewares:
        - coolify-deny-public
      service: coolify
```

Detalles de este archivo:

- **No se edita `coolify.yaml`.** Coolify lo regenera en cada arranque (lo
  comprobamos con el reinicio del 2026-09-19), así que cualquier cambio ahí
  se pierde en silencio.
- `priority: 1000` le gana a los routers que genera Coolify. En Traefik, la
  prioridad por defecto es el largo de la regla.
- El `ipAllowList` con `127.0.0.1/32` rechaza a todo el mundo: ningún pedido
  público llega desde localhost.
- Los certificados se siguen renovando: el router interno de ACME de Traefik
  tiene prioridad máxima.
- **Rollback:** borrar la dynamic config desde el panel. Traefik la recarga
  al instante.

Se descartaron dos alternativas:

- **Exigir Tailscale dentro de Cloudflare** (device posture). Detrás del
  proxy de Cloudflare, el origen ve IPs de Cloudflare y nunca una IP de la
  tailnet, así que habría que sumar WARP y reglas de posture de Zero Trust.
  Es más complejo y deja igual abierto el acceso directo a la IP.
- **Sacar el hostname público del todo.** GitHub necesita llegar a
  `/webhooks/` desde internet.

### 2. Los puertos del panel se bloquean también en el host

`scripts/host-firewall.sh`, instalado como
`/usr/local/sbin/quirna-firewall.sh` y aplicado en cada arranque de Docker
por `quirna-firewall.service` (`scripts/quirna-firewall.service`):

- Crea la cadena `QUIRNA-DOCKER` y la cuelga de `DOCKER-USER`, en IPv4 e
  IPv6. `DOCKER-USER` es la única cadena que Docker evalúa primero y nunca
  vacía.
- Descarta el tráfico nuevo a **8000, 6001, 6002 y 8080** que entra por
  `eth+`: `eth0` (IPv4 pública), `eth1` (red privada de UpCloud) y `eth2`
  (IPv6 pública).
- `tailscale0` y los bridges de Docker no se tocan, y por eso el panel sigue
  funcionando por la tailnet.
- 80 y 443 (las apps) no se tocan.
- Compara contra `--ctorigdstport`, el puerto que marcó el cliente, porque
  cuando el paquete llega a `DOCKER-USER` Docker ya le cambió el destino
  (8000 → 8080 del contenedor).

**Instalado y verificado el 2026-09-19.** `security-scan.sh` pasa en verde, con el panel accesible por Tailscale y las apps respondiendo. Falta probar que esta regla cierra los puertos por sí sola, sin el firewall de UpCloud; esa prueba se hace en ZUR-40, cuando se toque ese firewall.

Con esto, el firewall de UpCloud pasa a ser una segunda capa y no la única.
Se puede modificar en ZUR-40 sin exponer el panel.

### 3. Credenciales

| Credencial | Estado | Regla |
|---|---|---|
| Cuenta de Coolify (id 0, root; es la única) | 2FA activado el 2026-09-19. Códigos de recuperación en el gestor de contraseñas | Todo usuario de Coolify tiene 2FA |
| Tokens de API de Coolify | **Ninguno.** Los dos que había, de root y sin uso, se revocaron el 2026-09-18 | CI no los necesita: el deploy lo dispara el webhook (ADR-0010-ci). Si algún día hace falta uno, se crea un usuario de servicio sin root, se emite el token desde ahí con scopes mínimos y se agrega a esta tabla |
| Private keys de Coolify | `localhost's key` (Coolify → su propio host) y `github-app-…` (GitHub App) | **No se borran:** las dos están en uso y sin ellas no hay deploys |
| Llaves SSH en `/root/.ssh/authorized_keys` | Dos: `VPS` (la Mac) y `coolify` (la de Coolify para su host) | Solo llaves: `PasswordAuthentication no` |
| Cloudflare Access | Sigue delante de `coolify.quirna.com`, con bypass para las IPs de GitHub en `/webhooks` y para ACME | Ya no es la barrera principal (ver §1) |
| Token de organización de Polar (producción) | Vive solo en las variables de entorno de `quirna-api` en Coolify (`QUIRNA_POLAR_ACCESS_TOKEN`), junto con `QUIRNA_POLAR_WEBHOOK_SECRET`. Creado el 2026-09-19. **Vencimiento sin confirmar** (lo recomendado es ninguno) | Scopes mínimos (lista en `docs/production-launch-todo.md`). Conviene sin vencimiento: si vence, el checkout, el seat sync y el portal fallan sin más aviso que un log. Si se filtra, se revoca en Polar (Settings → Developers) y se emite otro; el secret del webhook se rota desde el endpoint en Polar |
| Service token de Cloudflare para `/api` | Existe pero no tiene uso: ya no hay token de Coolify detrás, y `/api` devuelve 403 | Borrar (pendiente, §5) |

### 4. Qué queda expuesto a internet, y por qué

| Puerto | Qué atiende | Por qué está abierto |
|---|---|---|
| 80, 443 | Traefik: `api.`, `console.`, `quirna.com`, y `coolify.quirna.com/webhooks/` | Son las apps. `/webhooks/` es el aviso de GitHub; cada endpoint verifica la firma del pedido |
| 22 | SSH como root, solo con llave | Pendiente de pasar a Tailscale (§5) |

**Todo lo demás está cerrado**, tanto por el firewall de UpCloud como por
`QUIRNA-DOCKER`.

Cloudflare además inyecta en el edge el script de **Web Analytics** en
`quirna.com` y `console.quirna.com` (activado desde el panel, 2026-09-27).
No abre nada ni toca el origen, así que no es una regla de seguridad y no
tiene check en `security-scan.sh`; se anota acá porque es configuración de
Cloudflare. Detalle en ADR-0018.

### 5. Pendiente (actualizar esta sección cuando cambie)

- **SSH solo por Tailscale:** `ufw` permitiendo 22 únicamente en
  `tailscale0`. Para SSH, `ufw` sí funciona porque no es un puerto de
  Docker. Antes de hacerlo, probar la consola web de UpCloud como acceso de
  emergencia.
- **Un usuario no-root para SSH**, y después `PermitRootLogin no` (ZUR-65).
- **El cron de backups corre como root** (ZUR-65). Tiene acceso al socket de
  Docker, que de todas formas equivale a root.
- **Borrar el service token y la Access app de Cloudflare** para
  `coolify.quirna.com/api`.
- **Salir del trial de UpCloud** y revisar su firewall (ZUR-40).
- **`fail2ban`:** no hace falta mientras SSH solo acepte llaves; con SSH
  detrás de Tailscale, directamente sobra.

## Migración a OVH (en curso — DNS cutover 2026-10-24)

Host bootstrap + Origin CA + DNS ya aplicados en el servidor; apps/restore
aún no. Pasos completos en `docs/vps-setup-playbook.md`. Decisiones de
Quirna CoS del 2026-10-23 incluidas. El 2026-10-24 Daniel cerró la llave
de firma, R2, IPv4/IPv6/Tailscale, y el corte de DNS.

- **Servidor:** OVHcloud US VPS-1 (2 vCore, 4 GB, 40 GB NVMe), Canada East
  (Beauharnois, región OVH `ca-east-bhs`, código BHS), Ubuntu 24.04. Se llama
  **`quirna-va1`**, igual que su nodo en la tailnet: el nombre se queda así.
  Vint Hill no estaba disponible en el configurador, así que el datacenter
  del pedido es Beauharnois. **IPv4:** `40.160.103.34`. **IPv6:**
  `2604:2dc0:101:200::5d9c`. **Tailscale:** `100.110.149.13`. Hecho en host:
  SSH key-only, apt upgrade, Tailscale, ufw + `quirna-firewall` (`ens+`),
  Coolify v4.5.0 + 2FA, Origin CA + Full (strict) + lockdown.
  **DNS cutover 2026-10-24:** A de `coolify` / `api` / `console` / apex →
  `40.160.103.34`, todos proxied (origen previo UpCloud `85.9.193.19`).
  Pendiente: edge firewall OVH (§6), GitHub App, apps/env/restore, backups,
  monitoring.
- **Datos:** se restaura el snapshot del 2026-09-18 (previo al wipe de e2e).
  Se prefiere la continuidad a una org de datos de prueba.
- **SSH (cierra el ítem de ZUR-65 de §5):**
  - se entra como `ubuntu` con llave y `sudo`;
  - `PasswordAuthentication no` y `PermitRootLogin no`;
  - **decidido:** queda la excepción de un bloque `Match` que deja a
    Coolify entrar como root, solo con llave, desde loopback y las redes de
    Docker, porque "This machine" se conecta así al host. No se usa el modo
    non-root de Coolify;
  - `/root/.ssh/authorized_keys` queda solo con la llave de Coolify.
- **SSH solo por Tailscale (cierra el otro ítem de §5):** `ufw` permite 22
  únicamente en `tailscale0` y desde las redes de Docker. 22 deja de estar en
  la tabla de §4.
- **Firewall del host (§2):**
  - mismo `host-firewall.sh`, pero la interfaz pública de OVH no es `eth+`
    (en Ubuntu 24.04 suele ser `ens3`);
  - el script ahora toma el patrón de `QUIRNA_PUBLIC_IFACES` (por defecto
    `eth+`, sin cambio en UpCloud) desde `/etc/default/quirna-firewall`;
  - planificado en otro PR: 80/443 solo desde los rangos de Cloudflare. Con
    el certificado de Origin CA se puede aplicar apenas los registros estén
    proxiados, porque nadie más necesita llegar al origen.
- **Firewall de OVH (Edge Network Firewall): apagado y sin reglas.**
  - Se activa solo durante un DDoS aunque esté apagado, así que reglas
    viejas volverían en medio de un ataque.
  - El control es el firewall del host más Tailscale.
  - Reemplaza al firewall de UpCloud, y ZUR-40 (trial de UpCloud) deja de
    aplicar.
- **TLS: certificado de Cloudflare Origin CA**, con SSL/TLS en Full (strict).
  - Cubre `quirna.com` y `*.quirna.com`, vale 15 años y Cloudflare no avisa
    cuando vence: la fecha va al calendario y a §3.
  - Archivos en `/data/coolify/proxy/certs/` (la clave con modo 600), cargados
    con una dynamic config `cloudflare-origin.yaml` como certificado por
    defecto del store.
  - La dynamic config `coolify-lockdown` cambia `tls: certresolver:
    letsencrypt` por `tls: {}`.
  - En Cloudflare Access se **borra la app de bypass de ACME** de
    `coolify.quirna.com`; quedan el bypass de IPs de GitHub en `/webhooks` y
    la raíz con email.
  - Let's Encrypt deja de ser necesario y ya no hay fase DNS-only en el
    corte de DNS.
- **Acceso de emergencia:** la consola KVM de OVH (usuario `ubuntu` con
  contraseña local, que SSH no acepta) y el modo rescue reemplazan la consola
  web de UpCloud.
- **Credenciales (§3):**
  - Coolify nuevo con 2FA y cero tokens;
  - una GitHub App nueva (la clave de la anterior se perdió con el
    servidor), y se borra la vieja;
  - la llave SSH de la Mac pasa de root a `ubuntu`;
  - **decidido (2026-10-24):** R2 solo en el plan gratis, sin plan de pago.
    Token con lectura y escritura sobre un solo bucket, y bucket lock de
    30 días;
  - **decidido (2026-10-24):** no hay copia de `QUIRNA_SIGNING_PRIVATE_JWK`
    del 2026-09-10. En el restore se acuña una llave nueva con `kid` nuevo.
    La mitad pública de `k_2026-09-10` vuelve a JWKS con el snapshot
    (`platform_keys`, snapshot del 2026-09-18). Después de restaurar, JWKS
    lista los dos `kid`: el viejo público y el nuevo.
- **Monitoreo:** UptimeRobot (plan gratis) sobre `/health` y una alerta de
  disco por Resend, según la enmienda de ADR-0018 del 2026-10-23. No suma
  reglas de red.
- **`scripts/security-scan.sh`:** sigue con la IPv4 de UpCloud
  (`85.9.193.19`) a propósito hasta el PR que registre la migración
  completa en este ADR (después de apps/restore). DNS ya apunta a OVH
  (`40.160.103.34` / IPv6 `2604:2dc0:101:200::5d9c` / Tailscale
  `100.110.149.13`). Su parte por SSH necesita `sudo` al entrar como
  `ubuntu`; se ajusta en ese mismo PR.

## Acceso de emergencia

- **Si Tailscale no anda:** `ssh -L 8000:localhost:8000 quirna` y abrir
  `http://localhost:8000`. Deja de servir cuando SSH pase a ser solo por
  Tailscale.
- **Si SSH no anda:** consola KVM del panel de OVHcloud (VPS `quirna-va1`). No depende
  de la red del servidor.
- **Si el cierre del panel rompe algo:** borrar `coolify-lockdown` en Dynamic
  Configurations, o
  `ssh quirna 'rm /data/coolify/proxy/dynamic/coolify-lockdown*'`.
- **Si el firewall del host rompe algo:** ver el rollback en la cabecera de
  `scripts/host-firewall.sh`.

## Consequences

- Para abrir el panel hay que estar en Tailscale. Desde un equipo nuevo, se
  instala Tailscale y se inicia sesión con la cuenta dueña de la tailnet.
- Cloudflare Access deja de ser la barrera de seguridad del panel. Queda
  como una capa extra delante de `/webhooks/`.
- Hay tres lugares de configuración fuera del repo: la dynamic config de
  Coolify, el firewall de borde de OVH y la cuenta de Tailscale. Este ADR los
  describe, y `scripts/security-scan.sh` comprueba desde afuera que siguen
  haciendo lo que dice acá.
