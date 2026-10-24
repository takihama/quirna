# VPS setup playbook

How to build Quirna's production server from zero, step by step. The target
is **OVHcloud VPS-1 in Canada East (Beauharnois)**.

> **Status: DNS cutover done (updated 2026-10-24).** Public IPv4
> **`40.160.103.34`**, IPv6 **`2604:2dc0:101:200::5d9c`**, Tailscale
> **`quirna-va1` = `100.110.149.13`**. Done: §2–§5, hostname, §7 Coolify
> **v4.5.0** (URL + cleanup + **2FA**), §8 Origin CA ECC for `quirna.com` /
> `*.quirna.com` (serial `1F4171FED1F5A41BE42ACD5D9A6ED137351420CB`,
> expires **2041-10-20**, Traefik `cloudflare-origin.yaml` +
> `coolify-lockdown` with `tls: {}`), Cloudflare SSL **Full (strict)**,
> §15 DNS cutover (A records → `40.160.103.34`, all proxied). Panel
> Tailscale-only at `:8000`. **Not done:** §6 OVH edge-firewall panel
> confirm, §9 GitHub App, §10–§12 apps / env / restore, §13–§14 backups /
> monitoring, §16 verify. Mac `Host quirna` → tailnet with
> `~/.ssh/quirna_ovh`. Key copy on Mac: `~/.config/quirna/origin-ca/`
> (save to password manager, then delete local). Record further changes in
> [ADR-0027](./adr/0027-seguridad-del-vps.md) and
> [`production-launch-todo.md`](./production-launch-todo.md).

**Decided by Quirna CoS (2026-10-23):**

- **Data:** restore the 2026-09-18 snapshot (§11).
- **Coolify SSH:** keep the key-only root exception for loopback and Docker
  networks (§3).
- **Uptime:** UptimeRobot, free tier, with ADR-0018 amended (§14).
- **TLS:** a Cloudflare Origin CA certificate, with SSL/TLS mode Full
  (strict) (§8).
- **Name:** `quirna-va1`.
- **OVH edge firewall:** off, with no rules (§6).

**Location (Daniel, 2026-10-24):** Canada East, Beauharnois (OVH region
`ca-east-bhs`, code BHS). Vint Hill was unavailable in the OVH configurator,
so that is the datacenter on the order. The server and Tailscale name stay
`quirna-va1`.

**Decided (Daniel, via Quirna CoS, 2026-10-24):**

- **IPv4:** `40.160.103.34`. **IPv6:** `2604:2dc0:101:200::5d9c`.
  **Tailnet:** `100.110.149.13`. **DNS cutover (2026-10-24):** A records
  for `coolify`, `api`, `console`, and apex `quirna.com` now point at
  `40.160.103.34`, all proxied (orange cloud). Previous origin was
  UpCloud `85.9.193.19`.
- **Signing key:** there is no saved copy of the old
  `QUIRNA_SIGNING_PRIVATE_JWK`. On restore, mint a new kid. The public half
  of `k_2026-09-10` stays in JWKS because the 2026-09-18 snapshot restore
  brings `platform_keys` back. After restore, JWKS lists both kids (§12).
- **R2:** free plan only. No paid R2. The 30-day bucket lock stays (§13).


**Done on host (Daniel + DevSecOps, 2026-10-24):**

- §2–§5 as in the status banner. SSH is key-only (`PasswordAuthentication no`).
- Hostname set to `quirna-va1` (`hostnamectl`).
- §7 Coolify **v4.5.0** installed; Docker subnet `10.0.1.0/24` (Coolify
  network). Admin user created; localhost server reachable; instance URL
  and Docker cleanup (threshold 70) set. Coolify **2FA confirmed** 2026-10-24.
- §8 Origin CA + Full (strict) + Traefik lockdown.
- §15 DNS cutover to `40.160.103.34` (proxied) for `coolify` / `api` /
  `console` / apex.
- Reminders still with Daniel: disable Tailscale **key expiry** on `quirna-va1`;
  remove offline `quirna-nyc1` (`100.95.25.81`); §6 confirm OVH edge firewall
  off with empty rules; Access ACME-bypass cleanup.

**History, in short.** Production ran on UpCloud (`quirna-nyc1`, US-NYC1, 2
vCPU / 4 GB / 50 GB, `85.9.193.19`) from 2026-09-10. The account never left
trial mode (ZUR-40), so its cloud firewall could never be edited. By the
2026-10 audit the VPS was unreachable, and the only backups were on the VPS
itself. The one copy of the data that survives is a pre-wipe snapshot on
Daniel's Mac (§11). The full UpCloud run is in this file's git history
(before this PR) and in ADR-0027's Context.

## 1. The server

| | |
|---|---|
| Provider / plan | OVHcloud US, **VPS-1**: 2 vCore, 4 GB RAM, 40 GB NVMe |
| Location | Canada East, Beauharnois (OVH region `ca-east-bhs`, code BHS) |
| OS | Ubuntu 24.04 LTS (image's default user `ubuntu`, root login disabled) |
| Cost | Billed monthly, **USD 5.35/mo**, no engagement (cancel any month). Daniel creates the account and pays |
| Name | **`quirna-va1`**: the server and the Tailscale node. Kept as-is; the datacenter is Beauharnois |
| IPs | **`40.160.103.34`** (IPv4), **`2604:2dc0:101:200::5d9c`** (IPv6). Tailscale **`100.110.149.13`**. DNS cut over 2026-10-24 (§15) |

**Disk is 40 GB, not 50.** After a day of deploys UpCloud sat at 24 GB used.
Coolify's daily Docker cleanup is what keeps it there (§7), and the disk
alert in §14 is not optional.

### Who does what

- **Daniel only:**
  - the OVH account, payment and order;
  - all DNS and Cloudflare changes (§15);
  - approving the GitHub App;
  - holding the `age` private key and the signing key (§12, §13).
- **Anyone with Daniel's SSH key and the tailnet:** every step on the
  server.

### Order

1. Order the VPS with the SSH key (§2).
2. Harden SSH (§3).
3. Join Tailscale (§4).
4. Set up the host firewall (§5). The OVH edge firewall stays off (§6).
5. Install Coolify (§7), then the Origin CA certificate and the lockdown
   (§8).
6. Cut DNS over to the new IP, proxied from the start (§15). The GitHub
   App's callback needs `coolify.quirna.com` to answer.
7. Create the GitHub App (§9).
8. Create the three apps (§10).
9. Restore the snapshot and set the signing key (§11, §12).
10. Set up backups (§13) and monitoring (§14).
11. Verify (§16).

## 2. SSH key and first login

On the Mac, one key for this server:

```bash
ssh-keygen -t ed25519 -C "quirna-ovh" -f ~/.ssh/quirna_ovh
pbcopy < ~/.ssh/quirna_ovh.pub      # public half only
```

Paste the public key into the OVH order form, so the image installs it for
`ubuntu` and never emails a password. If the order went through without
one: log in once with the emailed password, add the key to
`~/.ssh/authorized_keys`, then continue with §3.

```bash
ssh -i ~/.ssh/quirna_ovh ubuntu@40.160.103.34
sudo apt update && sudo apt full-upgrade -y && sudo reboot
```

**Set a local password for `ubuntu`** and keep it in the password manager.
Once SSH stops accepting passwords it is only used on the OVH KVM console,
which is the emergency door (§6, "Emergency access"):

```bash
sudo passwd ubuntu
```

## 3. SSH hardening (closes ZUR-65 / ADR-0027 §5)

Goal: log in as `ubuntu` with a key, use `sudo` for root, and never log in as
root over SSH from the outside.

The image's `ubuntu` user already has `sudo`. Check `sudo -n true`; if it
asks for a password, keep it that way and type it. The Coolify connection
below does not use `ubuntu`.

`/etc/ssh/sshd_config.d/10-quirna.conf`:

```
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
PermitRootLogin no

# Coolify manages "this machine" by SSHing as root from its own container
# to the host. Allow that one path, key-only, from loopback and Docker's
# private networks. Nothing from the internet matches.
Match Address 127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12
    PermitRootLogin prohibit-password
```

```bash
sudo sshd -t && sudo systemctl reload ssh
sudo sshd -T | grep -E '^(passwordauthentication|permitrootlogin) '   # no / no
```

**Keep your current session open** and test a fresh `ssh` in a second
terminal before closing it.

**Decided: keep the `Match` block, and don't use Coolify's non-root mode.**
It's the one deviation from a plain `PermitRootLogin no`. Coolify 4's "This
machine" server connects as `root` through `host.docker.internal`, so
without the block deploys stop. Check the real subnet once Coolify is
installed (`docker network inspect coolify`) and narrow the block, and the
`ufw` rules in §5, to it.

`security-scan.sh` reads the global value (`sshd -T`), which stays `no`.
`/root/.ssh/authorized_keys` ends up holding **only** Coolify's own key. The
Mac's key lives on `ubuntu`.

## 4. Tailscale

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --hostname quirna-va1
tailscale ip -4      # this is <TAILNET_IP>
```

- In the Tailscale admin console, open the machine and choose **Disable key
  expiry**. Otherwise it drops off the tailnet after 180 days.
- Remove the dead `quirna-nyc1` node (`100.95.25.81`) from the tailnet.
- Tailscale's UDP port is **41641**. Inbound is optional: without it, peers
  fall back to DERP relays over outbound TCP 443. Allow it anyway so
  connections are direct (§5, §6).
- The Mac's `~/.ssh/config`:

  ```
  Host quirna
      HostName <TAILNET_IP>
      User ubuntu
      IdentityFile ~/.ssh/quirna_ovh
  ```

  Every `ssh quirna` in the repo then goes over Tailscale.

## 5. Host firewall

What may reach the server:

| From | To | How it's enforced |
|---|---|---|
| Internet | 80, 443 (Traefik) | Open. After the DNS cutover, ideally **Cloudflare ranges only** (below) |
| Internet | UDP 41641 (Tailscale) | Open |
| Tailnet | 22 (SSH), 8000/6001/6002 (Coolify) | Open on `tailscale0` |
| Internet | 22, 8000, 6001, 6002, 8080, anything else | Dropped |

There are two mechanisms, because Docker bypasses `ufw` (ADR-0027 Context):

**a) SSH and host ports: `ufw`.** SSH is not a Docker port, so `ufw` works
for it:

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow in on tailscale0 to any port 22 proto tcp
sudo ufw allow from 10.0.0.0/8 to any port 22 proto tcp      # Coolify → host (§3)
sudo ufw allow from 172.16.0.0/12 to any port 22 proto tcp   # idem, narrow after §7
sudo ufw allow 41641/udp
sudo ufw allow 80,443/tcp    # documentation only: Docker publishes these anyway
sudo ufw enable              # from a session over Tailscale, with the KVM console at hand
```

**b) Docker-published ports: `scripts/host-firewall.sh` and
`quirna-firewall.service`.** They drop internet traffic to 8000/6001/6002/8080
in `DOCKER-USER`. Install them as the script header says.

**The OVH adaptation.** The script matched `eth+` (UpCloud's names). Ubuntu
24.04 on an OVH VPS names the public NIC differently, usually `ens3`. Check
with `ip -br link`. A rule on `eth+` would match nothing **and still look
installed**. The script now reads the pattern from `QUIRNA_PUBLIC_IFACES`
(default `eth+`, so a server that's already running is unchanged), and the
unit loads `/etc/default/quirna-firewall` if it exists:

```bash
echo 'QUIRNA_PUBLIC_IFACES=ens+' | sudo tee /etc/default/quirna-firewall
sudo install -m 755 scripts/host-firewall.sh /usr/local/sbin/quirna-firewall.sh
sudo install -m 644 scripts/quirna-firewall.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now quirna-firewall.service
sudo quirna-firewall.sh status    # rules on ens+, IPv4 and IPv6
```

Then, from the Mac **off** Tailscale, `nc -z -G 4 40.160.103.34 8000` must fail.
`tailscale0` and the Docker bridges are not touched, so the panel still
answers on `http://<TAILNET_IP>:8000`.

**80/443 from Cloudflare only (planned adaptation, not in the script).**
The origin serves a Cloudflare Origin CA certificate (§8), which only
Cloudflare trusts. Nothing legitimate reaches 80/443 except Cloudflare, and
Let's Encrypt doesn't need direct access either. So this can be applied as
soon as the records are proxied (§15). Design:

- Load https://www.cloudflare.com/ips-v4 and `/ips-v6` into two `ipset`s
  (`apt install ipset`).
- In `QUIRNA-DOCKER`, before `RETURN`, drop new TCP to `--ctorigdstport`
  80/443 on the public interface when the source is not in the set
  (`-m set ! --match-set cf4 src -j DROP`; use `cf6` for `ip6tables`).
- Refresh the sets weekly from a systemd timer. Cloudflare changes the list
  rarely, but it does change.
- Rollback is the same as the script's: unhook the chain.

This is a real change to `host-firewall.sh` with a lockout risk. It goes in
its own PR, with a `security-scan.sh` check (direct `curl --resolve` to
`40.160.103.34:443` from a non-Cloudflare IP must time out) and an ADR-0027
update.

## 6. OVH Edge Network Firewall: off

**Decided: off, with no rules.** The host firewall (§5) and Tailscale are the
control. In the Control Panel (**Network → Public IP Addresses → `⁝` →
Configure Edge Network Firewall**), check that it's disabled and that **the
rule list is empty**. Per OVH's guide, it switches itself on during a DDoS
and applies whatever rules exist, even when disabled. Stale rules would come
back in the middle of an attack.

Caveats from that guide
([Enabling and configuring the Edge Network Firewall](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/dedicated-servers/firewall-network),
updated 2026-08-11), in case it's ever reconsidered:

- **Stateless:** replies to outbound traffic need explicit rules, i.e. TCP
  `established` plus the UDP 53/123 replies.
- **IPv4 only**, and only for traffic from outside OVH.
- **At most 20 rules per IP.**
- **It can't open ports.**
- **QUIC and UDP fragments are dropped at the edge** regardless of rules.

The UpCloud-era proposal is in this file's git history.

### Emergency access

- **Tailscale down:** OVH Control Panel → the VPS → **KVM** console. Log in
  as `ubuntu` with the local password from §2. This doesn't depend on the
  server's network.
- **Server broken:** OVH **rescue mode** (reboots into a rescue system with
  the disk mounted).
- The ADR-0027 rollbacks still apply: remove `coolify-lockdown`, unhook
  `QUIRNA-DOCKER`, and `ufw disable` from the KVM console.

## 7. Coolify 4

Coolify's installer expects root, and the image has no root login, so use
`sudo -i`:

```bash
sudo -i
curl -fsSL https://cdn.coollabs.io/coolify/install.sh | bash
exit
```

**Status (2026-10-24):** Coolify **v4.5.0** is running. The Docker
`coolify` network is `10.0.1.0/24` (plus IPv6 `fdda:6200:c124::/64`).
Admin account exists; instance URL, Docker cleanup, and **2FA** are set.

Then, from the Mac on Tailscale:

1. Open `http://100.110.149.13:8000`. Create the single admin account; the
   password goes in the password manager. **Turn on 2FA at once** (ADR-0027
   §3).
2. On the server step, choose **This machine**.
3. Settings → General → **URL**: `https://coolify.quirna.com`. The GitHub
   App's webhook and callback URLs depend on it.
4. Server → Settings, Docker cleanup:
   - `docker_cleanup_frequency` daily;
   - force cleanup on;
   - threshold **70** (40 GB disk, down from 80 on 50 GB);
   - **`delete_unused_volumes` off**. Keep it off.
5. Keep **zero** Coolify API tokens (ADR-0027 §3). Record the Coolify version
   in ADR-0027 (now **v4.5.0**).

Coolify brings **Traefik** as its proxy (`coolify-proxy`). By default it
issues Let's Encrypt certificates over HTTP-01; here TLS comes from the
Cloudflare Origin CA certificate instead (§8).

## 8. TLS: Cloudflare Origin CA certificate, then the lockdown

**Decided: Cloudflare Origin CA with SSL/TLS mode Full (strict).** Don't rely
on Let's Encrypt renewing behind the proxy. Sources: Cloudflare,
[Origin CA](https://developers.cloudflare.com/ssl/origin-configuration/origin-ca/);
Coolify,
[Custom SSL certificates](https://coolify.io/docs/core/networking/proxy/traefik/custom-ssl-certs)
and
[Dynamic configuration](https://coolify.io/docs/core/networking/proxy/traefik/dynamic-config).

**1. Create the certificate (Daniel, Cloudflare dashboard).** SSL/TLS →
Origin Server → **Create Certificate**:

- let Cloudflare generate the key, as ECC;
- hostnames `quirna.com` and `*.quirna.com` (the default: the apex plus one
  wildcard level covers `api`, `console` and `coolify`);
- validity **15 years**;
- key format **PEM**.

The private key is shown **once**. Save the certificate and the key in the
password manager. Cloudflare sends **no expiry notifications** for Origin CA
certificates, so put the expiry date (about 2041) in the calendar and in
ADR-0027 §3.

**2. Install it on the server.** Coolify mounts `/data/coolify/proxy/` at
`/traefik/` inside the Traefik container. Never paste the key into the
Coolify dashboard; that's the Coolify docs' own warning.

```bash
ssh quirna 'sudo install -d -m 700 /data/coolify/proxy/certs'
# Copy both files from the Mac over Tailscale, then move them into place with sudo:
scp quirna-origin.pem quirna-origin.key quirna:/tmp/
ssh quirna 'sudo install -m 644 /tmp/quirna-origin.pem /data/coolify/proxy/certs/ &&
            sudo install -m 600 /tmp/quirna-origin.key /data/coolify/proxy/certs/ &&
            shred -u /tmp/quirna-origin.key && rm /tmp/quirna-origin.pem'
```

Delete the local copies on the Mac afterwards; the password manager holds
them.

**3. Load it in Traefik.** In **Servers → localhost → Proxy → Dynamic
Configurations**, add `cloudflare-origin.yaml`:

```yaml
tls:
  certificates:
    - certFile: /traefik/certs/quirna-origin.pem
      keyFile: /traefik/certs/quirna-origin.key
  stores:
    default:
      defaultCertificate:
        certFile: /traefik/certs/quirna-origin.pem
        keyFile: /traefik/certs/quirna-origin.key
```

Traefik watches that directory: no restart is needed, and it picks the
certificate by SNI. Making it the store's default certificate means it's
also served when no ACME certificate exists. Check from the server:

```bash
openssl s_client -connect 127.0.0.1:443 -servername api.quirna.com </dev/null 2>/dev/null | openssl x509 -noout -issuer -dates
# issuer mentions "CloudFlare Origin", notAfter ≈ 15 years out
```

**What this changes:**

- **Let's Encrypt is no longer on the critical path.** Coolify still labels
  each app router with the `letsencrypt` resolver, so Traefik may keep
  attempting HTTP-01. If an attempt works, the certificate is publicly
  trusted, which is also fine under Full (strict). If it fails, it's only
  log noise (`docker logs coolify-proxy | grep -i acme`), not an outage.
  Never use Redeploy to "fix" it.
- **Direct-to-origin requests get an untrusted certificate**, and that's
  expected: only Cloudflare trusts it. `security-scan.sh` already uses `-k`.
  Pausing Cloudflare or setting a record to DNS-only would show visitors
  certificate errors (Cloudflare's own caution), so DNS-only is no longer a
  debugging step (§15).
- **`coolify.quirna.com`:**
  - it's covered by the same wildcard;
  - the lockdown routers must not request a resolver (below);
  - the Cloudflare Access **ACME bypass app is no longer needed: delete
    it**;
  - the GitHub-IP bypass for `/webhooks` and the email-gated root stay.

**4. The Coolify lockdown (ADR-0027 §1).** Same file as ADR-0027 §1, with
one change: in `coolify-lockdown-https`, replace

```yaml
      tls:
        certresolver: letsencrypt
```

with `tls: {}`. That terminates TLS with the store's certificate instead of
asking Let's Encrypt. Everything else is identical: it denies
`coolify.quirna.com` except `/webhooks/`, on both `http` and `https`, at
priority 1000. Check from outside the tailnet once `coolify.` resolves
(§15):

```bash
curl -sk -o /dev/null -w '%{http_code}\n' --resolve coolify.quirna.com:443:40.160.103.34 https://coolify.quirna.com/login   # 403
```

## 9. GitHub App (`takihama/quirna` only)

The old App's private key lived in the dead Coolify, so **create a new one**.
Coolify → Sources → **+ Add** → GitHub App:

- personal account (no organization), not system-wide, default github.com
  fields;
- a globally unique name (e.g. `quirna-coolify-va1`);
- install it on **Only select repositories → `takihama/quirna`**.

The manifest exchange needs `coolify.quirna.com` reachable through
Cloudflare (proxied, with the Origin CA certificate behind it), so this comes
after §15 step 2. The redirect lands under
`/webhooks/`, which the lockdown leaves open.

Afterwards, delete the old App in GitHub (Settings → Developer settings →
GitHub Apps). Its key is gone with the server.

## 10. The three apps

One Coolify project `Quirna`, environment `production`. All three apps
deploy from `takihama/quirna` through the GitHub App:

- branch **`production`** (ADR-0011);
- `build_pack: dockerfile`, base directory `/`;
- `dockerfile_location` must start with `/`.

| App | Domain | Dockerfile | Storage |
|---|---|---|---|
| `quirna-api` | `https://api.quirna.com` | `/apps/api/Dockerfile` | Volume mount, host `/data/quirna-api` → `/app/data` |
| `quirna-dashboard` | `https://console.quirna.com` | `/apps/dashboard/Dockerfile` | none |
| `quirna-site` | `https://quirna.com` | `/apps/site/Dockerfile` | none |

**The bind mount needs uid 1000.** Docker creates `/data/quirna-api` as
`root:root`, and the image's `bun` user (uid 1000) can't open SQLite in it
(`SQLITE_CANTOPEN`). Fix it once:

```bash
sudo mkdir -p /data/quirna-api && sudo chown -R 1000:1000 /data/quirna-api
```

### Environment variables (names only)

Set the values in Coolify from the password manager or the provider
consoles. Never paste them into a file, a chat or a PR. Coolify doesn't
reload env vars in place, so **redeploy** after any change.

**`quirna-api`**

- **Signing:** `QUIRNA_SIGNING_PRIVATE_JWK`, `QUIRNA_SIGNING_KID` (§12).
- **Admin:** `QUIRNA_ADMIN_TOKEN`.
- **URLs and origins:** `QUIRNA_PUBLIC_URL`, `QUIRNA_DASHBOARD_ORIGINS`,
  `QUIRNA_SITE_ORIGINS`.
- **Production safety:** `QUIRNA_DEV` (`0`),
  `QUIRNA_ALLOW_INSECURE_CALLBACKS` (`0`). Never set `QUIRNA_DEV_OTP`;
  boot-guard refuses dev flags in production.
- **Mail:** `RESEND_API_KEY`, `QUIRNA_INVITE_FROM`,
  `QUIRNA_WAITLIST_NOTIFY_TO`, `QUIRNA_OPERATOR_NOTIFY_TO`.
- **Google:** `QUIRNA_GOOGLE_CLIENT_ID`.
- **Slack:** `QUIRNA_SLACK_CLIENT_ID`, `QUIRNA_SLACK_CLIENT_SECRET`,
  `QUIRNA_SLACK_SIGNING_SECRET`.
- **Polar:** `QUIRNA_POLAR_ACCESS_TOKEN`, `QUIRNA_POLAR_WEBHOOK_SECRET`,
  `QUIRNA_POLAR_PRODUCT_ID`, `QUIRNA_POLAR_SERVER`.
- **Optional, defaults are fine:**
  - `QUIRNA_DB_PATH`;
  - `QUIRNA_LOG_LEVEL`, `QUIRNA_LOG_FORMAT`;
  - `QUIRNA_APP_SCHEME`;
  - the rate-limit pairs `QUIRNA_*_RATE_LIMIT` / `QUIRNA_*_RATE_WINDOW_MS`;
  - `QUIRNA_FAIR_USE_REQUESTS`, `QUIRNA_UNLIMITED_REQUEST_CEILING`.

**`quirna-dashboard`**: `QUIRNA_API_URL` (must be set: without it the Console
calls `127.0.0.1`), `QUIRNA_GOOGLE_CLIENT_ID`.

**`quirna-site`**: `QUIRNA_PUBLIC_API_URL`, `QUIRNA_CONSOLE_URL`.

**Losing the server means losing every value that lived only in its
Coolify.** Rotate what can be re-issued: `QUIRNA_ADMIN_TOKEN` (new random
value), `RESEND_API_KEY`, the Polar token and webhook secret, and the Slack
client secret, if no copy exists. Revoke the old ones at each provider. The
signing key is the one that can't simply be re-issued (§12).

## 11. Restore from the 2026-09-18 snapshot

The only surviving copy of production data is
`~/quirna-backups/quirna-prod-2026-09-18.sqlite` on Daniel's Mac (300 KB).
Read-only checks run on it on 2026-10-23:

- `integrity_check` = `ok`;
- journal mode `delete`, so the file is self-contained with no WAL to carry;
- 1 org, 1 user;
- newest Approval Request 2026-09-15, newest audit event 2026-09-16 23:59 UTC;
- `platform_keys` holds `k_2026-09-10` (public half only) and 2 signed
  Decisions with that kid.

**What it lacks:**

- Everything after it. It was taken on 2026-09-18 00:20 UTC, *before* the
  end-to-end wipe of production. The e2e test data, and every org, user,
  device, Decision, audit event and Polar or Slack change since, is gone.
- Phones enrolled after it must re-enroll, and every session is long
  expired.
- Billing state may disagree with Polar. Re-check the org's plan against
  Polar after the restore.
- It holds session and API-key hashes. Treat the file as a secret, and
  delete the copy in `/tmp` on the server once restored.

**Decided: restore it.** Continuity matters more than one org of test data.
It brings back the pre-wipe org, and `platform_keys` with it, which keeps
`k_2026-09-10` in JWKS (§12).

Steps, after `quirna-api` has been deployed once (so the container and
`/data/quirna-api` exist):

```bash
# Mac → server, over Tailscale
scp ~/quirna-backups/quirna-prod-2026-09-18.sqlite quirna:/tmp/quirna-restore.sqlite

ssh quirna 'sudo -i bash -s' <<'SH'
set -euo pipefail
C=$(docker ps -q --filter label=coolify.resourceName=quirna-api | head -1)
docker stop "$C"                                   # 1. nothing writes during the swap
install -o 1000 -g 1000 -m 600 /tmp/quirna-restore.sqlite /data/quirna-api/quirna.sqlite   # 2. place + chown
rm -f /data/quirna-api/quirna.sqlite-wal /data/quirna-api/quirna.sqlite-shm               # 3. no stale sidecars
docker start "$C"                                  # 4. migrate() brings the schema forward at boot
shred -u /tmp/quirna-restore.sqlite
SH
```

Verify:

- `curl -s https://api.quirna.com/health` returns `{"ok":true}`. Before DNS,
  use `--resolve api.quirna.com:443:40.160.103.34 -k`.
- The boot log has `api.signing_key` with the expected `kid` and `source:
  env` (§12).
- `/v1/.well-known/jwks.json` lists **`k_2026-09-10`** next to the current
  kid.
- A Decision signed before the move still verifies: run the restore-drill
  check in `docs/backup-runbook.md`.

Migrations added since 2026-09-18 run on boot (ADR-0021: append-only,
idempotent). Watch the first boot's log for a migration error before
anything else.

## 12. The signing key (ADR-0014, ADR-0016)

**Operator runbook (mint, Coolify env, historical public, verify):** `docs/mint-signing-kid.md`. Prefer that doc for the day-of restore; this section keeps the decision record and the “why”.

`QUIRNA_SIGNING_PRIVATE_JWK` lived only in the old Coolify's env vars (§10).

**Decided (Daniel, via Quirna CoS, 2026-10-24): there is no saved copy of
the 2026-09-10 private JWK.** On restore, mint a new key and a new kid.
Leave `k_2026-09-10` as the public key restored from the snapshot. Set
`QUIRNA_SIGNING_KID` to `k_<date of the move>`, the new kid.

**A new key with a new kid. Never reuse `k_2026-09-10`.**

- **How to make it.** Use `bun run scripts/mint-signing-kid.ts` (see
  `docs/mint-signing-kid.md`). The API also mints an Ed25519 key when no
  env key is set, but that path stores the *private* key in SQLite, which
  ADR-0016 and `production-launch-todo.md` §3 warn against — and production
  boot now refuses to start without a pinned env key. Generate on the Mac
  and paste straight into Coolify (or the one-liner below):

  ```bash
  bun run scripts/mint-signing-kid.ts
  # or:
  bun -e 'const { generateKeyPairSync } = require("node:crypto");
  const { privateKey } = generateKeyPairSync("ed25519");
  console.log(JSON.stringify(privateKey.export({ format: "jwk" })))' | pbcopy
  ```

  Set it as `QUIRNA_SIGNING_PRIVATE_JWK` with `QUIRNA_SIGNING_KID=k_<date of
  the move>`, and save a copy in the password manager **the same day**.
  Don't echo it into a terminal or a file.
- **Why the kid must change.** With an env key, `keys.ts` does `INSERT OR
  IGNORE` of the public half under `QUIRNA_SIGNING_KID`, and `jwks()` lists
  the current key first under its kid. Reusing `k_2026-09-10` with a new key
  would **shadow the old public key in JWKS**, and every earlier signature
  would fail to verify.
- **The old public key comes back with the restore.** It is in no repo file,
  doc or SDK constant, and the Wayback Machine has no copy of the JWKS. It
  **is** in the 2026-09-18 snapshot: `platform_keys` holds `k_2026-09-10`
  with its public half (the private half is empty). Restoring the snapshot
  (§11) puts it back, and since `platform_keys` rows are never deleted, JWKS
  keeps publishing it next to the new kid **forever**. That is ADR-0014's
  rule. Decisions and exports signed with it keep verifying.
- **Verify after the restore:** `curl -s
  https://api.quirna.com/v1/.well-known/jwks.json` must list **both kids**:
  `k_2026-09-10` and the new one. If it lists only the new one, stop: the
  restore didn't take, or the new key reused the old kid.
- **The gap, honestly:**
  - The private key is gone (decided 2026-10-24). Nothing new can be signed
    as `k_2026-09-10`.
  - Rows signed by the old server after the snapshot (2026-09-18 to the
    outage) are gone anyway. An export someone downloaded in that window
    still verifies, because its `kid` stays in JWKS.
- Write the new `kid`, its date and where its private copy lives (not the
  value) into ADR-0027 §3.

## 13. Backups

**On the host, first.** Install `scripts/host-backup.sh` exactly as its
header says. It is an hourly `VACUUM INTO` with `integrity_check`, written to
`/var/backups/quirna`, mode 700, with 168 kept. Use root's crontab:
`sudo crontab -e`. Then run it once by hand and read
`/var/log/quirna-backup.log`. **Tick nothing until a snapshot exists**
(`backup-runbook.md`, "A rule this cost us").

**Off-site: Cloudflare R2 + `age` (ZUR-20, ZUR-61). Planned, not built.**
The 2026-10 outage is exactly the case on-host snapshots can't cover.

1. **Bucket** (Daniel): a private R2 bucket `quirna-backups`, no public
   access.
   - **Size:** the free tier covers it (10 GB-month of Standard storage, 1M
     Class A operations a month;
     [R2 pricing](https://developers.cloudflare.com/r2/pricing/)), so the
     expected cost is zero. Use Standard storage: the free tier doesn't
     apply to Infrequent Access.
   - **Decided (Daniel, via Quirna CoS, 2026-10-24): free plan only.** No
     paid R2. Create the bucket on the free plan.
   - **Bucket lock (decided 2026-10-24): keep 30 days.** One rule with no
     prefix, `Age` 30 days, set under Settings → **Bucket lock rules**
     ([R2 bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/)).
     It blocks deletes and overwrites for 30 days, so a compromised server
     with the token can't erase the history. It doesn't block new uploads;
     snapshot names are timestamped, so nothing overwrites.
   - **Lifecycle:** delete objects after **31 days**. Bucket lock wins over
     lifecycle, so a lifecycle shorter than the lock simply waits for the
     lock to expire.
   - A locked bucket **can't be emptied** until its rules are removed. Note
     that before planning any cleanup.
2. **Token** (Daniel): an R2 API token with **Object Read & Write on that
   one bucket only**. It goes in root's environment for the backup job,
   never in the repo or in Coolify's app env.
3. **Encryption key, kept off the server:**
   - On the Mac, `age-keygen -o ~/.config/quirna/backup-age.key`. Keep that
     file, plus a copy in the password manager.
   - Only the **public recipient** (`age1…`) goes on the server, e.g. in
     `/etc/quirna/backup.env`. A stolen server can then encrypt new backups
     but read none.
4. **Job:** extend the hourly host job, or add a second one at :47. It
   takes the newest local snapshot and runs
   `age -r <recipient> -o <file>.sqlite.age`, then uploads it with `rclone`
   (or `aws s3 cp --endpoint-url https://<account>.r2.cloudflarestorage.com`),
   then logs `backup.offsite.ok` or `backup.offsite.failed`.
   - A plaintext snapshot never leaves the host.
   - `scripts/backup.ts` still refuses `QUIRNA_BACKUP_REMOTE` on purpose; the
     upload is the host's job, not the app's.
   - The Coolify scheduled task (ADR-0021's "Converging back") can replace
     the cron later.
5. **Restore drill, monthly and after any change to the job:**
   - download the newest `.age` to the Mac;
   - `age -d -i ~/.config/quirna/backup-age.key`;
   - check `PRAGMA integrity_check` = `ok`;
   - open it with `bun run api` locally;
   - check that a signed Decision verifies against production JWKS.

   Record the date in `backup-runbook.md`. A backup nobody has restored is
   a hope.

The scripts for step 4 are a separate PR. That one updates ADR-0021,
`backup-runbook.md` and ADR-0027 §3 (the new token).

## 14. Monitoring: uptime only

**Decided: UptimeRobot, free tier.** ADR-0018 is amended in this PR to allow
exactly this: an uptime check and a disk alert, and still no observability
vendor.

- **`/health` (Daniel creates the account):**
  - a **keyword** monitor on `https://api.quirna.com/health` expecting
    `"ok":true`, every 5 minutes (the free interval), alerting Daniel by
    email;
  - plain HTTP monitors for `https://console.quirna.com` and
    `https://quirna.com`.

  The free plan has 50 monitors and allows commercial use: *"UptimeRobot is
  available for any use, including commercial and business use"*
  ([terms](https://uptimerobot.com/terms/),
  [pricing](https://uptimerobot.com/pricing/)). It was briefly restricted
  to non-commercial use in late 2024; check the terms again when
  registering.

  The check sees only the public `/health` response, with no request data
  and no personal data. privacy.html doesn't change (ADR-0019).
- **Disk:** a host cron every 15 minutes. If `/` is over **80%**, it mails
  Daniel through **Resend**, which is already a processor, so there's no new
  vendor.
  - It keys on `RESEND_API_KEY`, kept in a root-only file
    (`/etc/quirna/alert.env`, mode 600), never in the repo.
  - UptimeRobot's heartbeat (cron) monitors aren't in the free plan, so the
    disk alert doesn't go through it.
  - A full disk stops SQLite writing, so an approval would not be recorded.
- **Not included:** metrics, log shipping, error tracking and status pages
  stay out until GTM. Logs stay on stdout in Coolify (ADR-0018).

## 15. DNS cutover (Daniel only)

**Done 2026-10-24 (Daniel OK; Grok Bot via Cloudflare connector).** A
records for `coolify.quirna.com`, `api.quirna.com`, `console.quirna.com`,
and apex `quirna.com` now point at **`40.160.103.34`**, all **proxied**
(orange cloud). Previous origin was UpCloud **`85.9.193.19`** (no longer
answering). SSL/TLS stayed **Full (strict)**; records were never flipped
to DNS-only (Origin CA only Cloudflare trusts).

**Verified after cutover:**

| Host | Result |
|---|---|
| `https://coolify.quirna.com` | **302** (panel / Access path OK) |
| `https://api.quirna.com` | **503** until apps are redeployed (§10) |
| `https://console.quirna.com` | **503** until apps are redeployed (§10) |
| `https://quirna.com` (apex) | **503** until apps are redeployed (§10) |

The 503s are expected: Traefik is up, but Coolify has no production apps
yet. The pre-cutover timeouts were the dead UpCloud origin.

With an Origin CA certificate there's **no DNS-only phase**. No public
certificate has to be issued, and DNS-only would show visitors an untrusted
certificate.

Procedure that was followed (kept for replay / next host):

1. **Before:** Origin CA loaded (§8); Full (strict); note prior record
   targets (`85.9.193.19`).
2. **`coolify` first:** target → `40.160.103.34`, keep proxied; confirm
   panel answers through Cloudflare.
3. **Apps:** `api`, `console`, and apex → `40.160.103.34`, still proxied.
4. **Still open after cutover (not DNS):**
   - create the GitHub App (§9) once `coolify.` is reachable;
   - deploy the three apps (§10) so api/console/apex leave 503;
   - Access clean-up: delete the **ACME bypass** Access app; delete the
     unused `/api` service token and its Access app (ADR-0027 §5); keep
     the GitHub-IP `/webhooks` bypass and the email-gated root;
   - Cloudflare-only 80/443 host rule (§5) in its own PR;
   - re-confirm Slack, Polar, Google, Resend hostnames (§16).

**Rollback.** There's no old server to fall back to; it doesn't answer. If
the new origin misbehaves, restore the noted record settings (outage). Debug
over Tailscale, or with `--resolve` plus `-k`, not by switching records to
DNS-only. Never disable the Access apps as a rollback.

## 16. Verification checklist

Run everything after §15. Tick it in `production-launch-todo.md` only when
it actually passes.

- [ ] `curl -s https://api.quirna.com/health` returns `{"ok":true}`.
      `console.` and `quirna.com` return 200, with the Console serving
      `window.QUIRNA_API_URL = "https://api.quirna.com"`.
- [ ] The boot log has `api.signing_key`, with `source: env` and the
      expected `kid`. `database` or `generated` would mean the private key
      lives in SQLite: stop and fix it (§12).
- [ ] `/v1/.well-known/jwks.json` lists **both kids**: `k_2026-09-10`
      (restored with the snapshot) and the new one (§12).
- [ ] The origin certificate is Cloudflare Origin CA with a ~15-year
      `notAfter` (§8), and its expiry is in the calendar.
- [ ] The Polar 401 probe: an unsigned `POST /v1/billing/polar/webhook`
      returns **401**. 503 means billing isn't configured; 2xx means there's
      no check at all.
- [ ] `scripts/security-scan.sh` passes, **after** its constants are updated
      (below).
- [ ] Backups: a local snapshot from the last hour; an `.age` object in R2
      once §13 is built; one restore drill done.
- [ ] The uptime check and the disk alert have each fired once on purpose
      (stop the check target, or lower the threshold) and reached Daniel.
- [ ] The end-to-end smoke test in `production-launch-todo.md` §9:
  - a fresh org;
  - Register system;
  - an SDK request;
  - a push on a real device;
  - a biometric approve;
  - the webhook lands;
  - Slack (`scripts/slack-prod-verify.sh`);
  - Google sign-in with an external account.

### `scripts/security-scan.sh` once the server exists

It hard-codes the UpCloud addresses (`IPV4=85.9.193.19`, `IPV6`,
`TAILNET_IP`). DNS cutover to OVH is done (§15); update the script's
constants to `40.160.103.34`, `2604:2dc0:101:200::5d9c`, and Tailscale
`100.110.149.13` in the same PR that records the migration as complete in
ADR-0027 (after apps/restore, not before). Until then the scan still
targets the dead UpCloud host on purpose.

Its SSH half also runs root-only commands (`iptables`, `sshd -T`, `docker
exec`) as whoever `ssh quirna` logs in as. With `User ubuntu` they need
`sudo`, either with the remote block wrapped in `sudo -n bash -c '…'`
(passwordless `sudo` for `ubuntu`) or by entering the password interactively.
Same PR.

## Reusable gotchas (from the UpCloud run)

- **Two firewalls in series.** The provider's firewall and the host's are an
  AND, and Docker bypasses `ufw` for published ports (§5).
- **A trial account can block firewall edits.** An SSH tunnel
  (`ssh -L 8000:localhost:8000`) gets your browser past it. It doesn't help
  external callbacks like the GitHub App manifest.
- **Coolify regenerates `coolify.yaml`** on every start. Change the proxy
  only through Dynamic Configurations.
- **Coolify API quirks** (4.3.x):
  - `dockerfile_location` must start with `/`;
  - env vars go one at a time;
  - persistent storage is set through `…/storages`;
  - values are redacted without `read:sensitive`.
- **Bind-mount ownership:** chown to uid 1000 (§10).
- **Let's Encrypt rate limit:** don't use Redeploy as a retry. Five failed
  authorizations per hostname per hour locks you out (§8).

## Status 2026-10-24 (OVH run)

- Apps deployed with deploy key `quirna-deploy-va1`; api/console/apex 200.
- §11 restore (Sep-18) and §12 kid `k_2026-10-24` done; JWKS has both kids.
- api Coolify healthcheck disabled: image has no `curl`; rely on §14 uptime.
- §13 host-cron backup installed and run once (`backup.ok`); off-site R2
  still pending Daniel.

## Still open after DNS

DNS cutover (§15) is done. Next reversible steps, in order (§9+):

1. **§9 GitHub App** — create `quirna-coolify-va1` (or similar) on
   `takihama/quirna` only. Needs Daniel to approve the App install in
   GitHub. Delete the old App afterwards.
2. **§10 three apps** — Coolify project `Quirna` / `production`:
   `quirna-api`, `quirna-dashboard`, `quirna-site` from branch
   `production`. Env vars from the password manager (Daniel holds secrets;
   never paste into chat/PR). `chown 1000:1000 /data/quirna-api` once.
3. **§11–§12 restore + signing key** — restore
   `~/quirna-backups/quirna-prod-2026-09-18.sqlite`; mint a **new**
   `QUIRNA_SIGNING_KID` (never reuse `k_2026-09-10`); JWKS must list both
   kids. Daniel OK for paste into Coolify + password-manager copy.
4. **§13 backups** — host cron first; R2 bucket + token + `age` key need
   Daniel (free plan only, 30-day lock). Off-site upload scripts = separate
   PR.
5. **§14 monitoring** — UptimeRobot account (Daniel); disk alert via
   Resend on the host.
6. **§16 verification** — full checklist once apps answer 200.
7. **Reminders (Daniel):** §6 confirm OVH edge firewall off/empty;
   Tailscale **Disable key expiry** on `quirna-va1`; remove offline
   `quirna-nyc1`; Access ACME-bypass cleanup (§15 step 4).

Closed on 2026-10-24 (Daniel, via Quirna CoS): no saved copy of the old
private JWK, so the restore mints a new kid and JWKS keeps public
`k_2026-09-10` from the 2026-09-18 snapshot (§12); R2 is the free plan
only, with the 30-day bucket lock (§13); DNS cutover to `40.160.103.34`
proxied (§15).
