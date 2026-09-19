# VPS setup playbook

Reusable step-by-step for provisioning a VPS + Coolify, distilled from
setting up `quirna-nyc1`. Two parts: (1) the generic checklist — reuse for
any future project on any provider, and (2) the exact state of *this*
provisioning run, so a next session can pick up where it left off instead
of re-deriving decisions.

## Part 1 — Generic checklist (reuse this for the next VPS)

### 1. Pick a provider

- Hetzner and UpCloud are both reasonable. Hetzner is usually cheaper for
  equivalent specs, but is known to reject/suspend new accounts registered
  from outside Europe/North America without much warning — if that's a
  risk for you, UpCloud is a safer bet to get moving without a signup
  fight, for a modest price premium.
- Don't anchor on old price numbers (yours or anyone else's) — pricing
  tiers change. Re-check current pricing at decision time.

### 2. Pick a region

- No wrong answer for a small project — differences between US regions are
  tens of ms, not something that breaks anything.
- General default: **US East (e.g. NYC)** — highest density of US
  startups/traffic, and if you ever administer or test from Latin America,
  US East has the best-connected submarine cable landing points back home.
  Only deviate if you have a concrete reason (your actual users/admin are
  clustered on a specific coast).

### 3. Pick a plan tier

- If the provider has a "budget/testing" tier vs a "production-grade"
  tier at similar specs, **pay for the production tier** once you're
  actually going to point real users/prospects at it — shared/burstable
  CPU on the cheapest tier is fine for dev, not for something you're
  demoing to a paying customer's Head of Eng/Security. The price delta
  (usually ~$10-15/mo) is not where to save money at this stage.
- Match specs to what you're actually running. A single Bun API + a
  static dashboard + Coolify itself doesn't need much — 2 vCPU / 4GB RAM
  is comfortably enough to start.
- Storage: don't pay for more than you need day one; most providers let
  you expand the disk later without recreating the server.

### 4. Server config decisions (the stuff every provider asks)

- **Disk type**: VirtIO (paravirtualized, low overhead, works out of the
  box with any modern Linux). IDE/SCSI are legacy compatibility options —
  don't need them with a modern OS.
- **OS**: Ubuntu Server **LTS**, and prefer the release that's been out a
  while over a brand-new LTS release — Coolify's install script and most
  guides are best-tested against the settled version, not the one that
  shipped last month.
- **Storage encryption**: skip for now unless you have a specific
  compliance requirement already in hand; adds I/O overhead, not needed to
  get started.
- **Backups (provider-level disk snapshots)**: skip at server-creation
  time. This is whole-disk snapshotting, not app-level backup. The app-level
  story is settled: `scripts/backup.ts` takes hourly `VACUUM INTO` snapshots
  onto a separate volume (ADR-0021). Provider snapshots would be a third
  layer, not a substitute — and the gap ADR-0021 leaves open is off-site,
  which a same-host disk snapshot does not close either.
- **Private/SDN network**: skip with a single server. Only relevant once
  you split services (e.g. DB) across multiple boxes that need to talk
  privately.
- **Metadata service / cloud-init**: leave enabled, no downside.
- **Anti-affinity groups**: skip with a single server, it's for spreading
  HA replicas across physical hardware.
- **Naming**: `<project>-<region>` (e.g. `quirna-nyc1`) if the box is
  dedicated to one project. If you're planning to run Coolify as a shared
  host for multiple side projects, name it after the *host role* instead
  (e.g. `coolify-nyc1`), not the first project that happens to live on it.
  Skip environment suffixes like `-prod` if you might colocate `stg` on
  the same box later — the server name shouldn't lie about what's on it.
- **Login method**: SSH key, always — password login is usually not even
  offered on modern OS images, and shouldn't be used if it is.

### 5. Generate an SSH key (if you don't already have one for this box)

```bash
ssh-keygen -t ed25519 -C "<label>" -f ~/.ssh/<project>_<provider>
```

- `ed25519`: modern, short, fast — the current default recommendation.
- Give it its own filename per project/provider so keys don't collide.
- Set a passphrase if you want extra protection against a stolen laptop.
- Copy the **public** key only, never the private one:
  ```bash
  cat ~/.ssh/<project>_<provider>.pub | pbcopy   # macOS
  ```
- Connect later with:
  ```bash
  ssh -i ~/.ssh/<project>_<provider> root@<server IP>
  ```

### 6. Firewall — two layers, both must allow the traffic

Cloud VPS providers typically have **two independent firewalls in
series**: the provider's network-level firewall (in front of the VM) and
the OS-level one (`ufw` on Ubuntu) inside it. Traffic needs both to allow
it — it's an AND, not an OR. Getting `ufw` right doesn't help if the
provider's firewall drops the packet before it ever reaches the VM.

Open at minimum: 22 (SSH), 80 (HTTP, needed for Let's Encrypt validation),
443 (HTTPS). Leave everything else closed by default and open narrowly as
needed (e.g. temporarily for a setup wizard on some other port).

**Gotcha**: some providers restrict firewall editing on trial/unverified
accounts even after you've added a valid payment method. If you hit that
and need access to something *now* (e.g. a setup UI listening on a
non-standard port before you have a domain/443 wired up), and SSH (22) is
already open, tunnel through it instead of waiting on the provider:

```bash
ssh -i ~/.ssh/<project>_<provider> -L <remote-port>:localhost:<remote-port> root@<server IP>
```

Then browse to `http://localhost:<remote-port>` on your machine — traffic
rides inside the already-open SSH connection, bypassing the blocked port
entirely.

**Known limitation of the tunnel workaround**: it only gets *your browser*
past the block. Any flow where an external third party (GitHub, Slack,
Stripe, etc.) needs to redirect or call back to the server's public
address directly will still fail, because that request never goes through
your tunnel. If you hit that, the real fix is to get the actual port
opened (resolve the trial/verification block) or, better, get a domain
pointed at the server with 443 open and use that as the public callback
address instead of a raw IP:port.

### 7. Install Coolify

```bash
apt update && apt upgrade -y
curl -fsSL https://cdn.coollabs.io/coolify/install.sh | bash
```

Panel comes up at `http://<IP>:8000` once containers finish starting
(check with `docker ps` if it's slow). Create the root account with a real
password saved to a password manager; consider 2FA once available.

In the "Add a server" step of first-run setup, choose **"This machine"**
when Coolify is installed directly on the box that will also run your
apps (the common case for a single-VPS setup) — not "IP address or
domain" (that's for managing a *different* remote server) and not the
cloud-provisioning options (those spin up a *new* server via that
provider's API, which you don't need since the server already exists).

### 8. Connect a git source (GitHub App)

Coolify uses a GitHub App (not a plain token) for private repo access,
webhooks, and push-triggered deploys.

- Name: whatever, must be globally unique on GitHub — append something
  distinctive if the suggested name collides.
- Organization: leave empty for a personal-account repo.
- System-wide: leave off unless you're sharing this GitHub App across
  multiple Coolify teams.
- Self-hosted/Enterprise GitHub fields: leave at defaults
  (`github.com`/`api.github.com`/`git`/`22`) unless you actually run
  GitHub Enterprise Server.
- After GitHub redirects back, install the app on **"Only select
  repositories"** — pick just the repo(s) you need, not "All
  repositories".
- **If this hangs** on a "being redirected" screen: this is the two-layer
  firewall / tunnel limitation from step 6 — GitHub is trying to hit your
  server's public IP:port directly to complete the manifest exchange, and
  it's blocked. The SSH-tunnel trick doesn't fix this specific case
  because GitHub (not your browser via a followed link) is the one making
  the blocked request. Fix it by getting a real port open (80/443 via a
  domain, or getting the provider's firewall unblocked) rather than
  retrying the same way.

### 9. Domain + DNS

- Buy on a registrar that sells at cost with integrated DNS — Cloudflare
  is a solid default (no markup, free DNS, free privacy protection).
- Point A records at the server's IP for whatever subdomains you need.
- Keep them **DNS-only (grey cloud)**, not proxied, while Coolify's proxy
  (Traefik by default, not Caddy — confirmed by inspecting the TLS cert
  served pre-domain, which came from Traefik's default self-signed CN) is
  issuing Let's Encrypt certificates — Cloudflare's proxy can interfere
  with the validation. Turn proxying on afterward if you want it, once TLS
  is confirmed working. If you do turn proxying on to put Cloudflare
  Access in front of the panel, do it *after* the cert is already issued
  (HTTP-01 already validated once) and set SSL/TLS mode to **Full
  (strict)** first, or you'll hit a redirect loop.
- Set the domain as Coolify's own instance URL once it's live — this also
  gets you off `http://<IP>:8000` (unencrypted, exposed by raw port) onto
  a proper HTTPS panel URL, and unblocks any external-callback flow (like
  the GitHub App above) that needs a reachable public address.

## Part 2 — This run's status (quirna, `quirna-nyc1`)

See `docs/production-launch-todo.md` §1 for the live checklist. Snapshot
as of 2026-09-10:

- Provider/region/plan/OS decided and server is up (UpCloud, US-NYC1, 2
  vCPU/4GB/50GB Premium, Ubuntu 24.04 LTS).
- Coolify installed, admin account created, "This machine" added as the
  server.
- 80/443 confirmed open on the UpCloud cloud firewall (only 8000 was ever
  blocked — the trial restriction described in step 6 above). The
  workaround-vs-fix decision in that step resolved to the "fix" branch:
  domain + 443 wired up, tunnel no longer needed for normal panel access.
- `coolify.quirna.com` DNS-only → the server IP, Let's Encrypt cert issued
  via Traefik automatically once the domain was set as Coolify's instance
  URL (Settings → General → **URL** field — this Coolify version doesn't
  call it "Instance's FQDN").
- GitHub App connected successfully once the callback had a real
  domain+443 to hit — confirms the step-8 diagnosis (GitHub redirecting to
  a blocked public IP:8000) was correct.
- **Superseded 2026-09-19 by ADR-0027:** Access could be bypassed by
  hitting the origin IP directly. The panel is now Tailscale-only, and
  `docs/adr/0027-seguridad-del-vps.md` is the current state. Original note:
  Cloudflare Access now sits in front of the Coolify panel (Zero Trust
  Free plan) — proxy on, SSL/TLS Full (strict), three self-hosted Access
  apps (GitHub webhook IP bypass, ACME challenge bypass, email-gated
  root). Verified end to end: root redirects to the Access login (never
  Coolify's), ACME path reaches the origin, and GitHub's own Recent
  Deliveries log shows 4/4 real webhook deliveries succeeding past the
  bypass rule. Full setup and verification detail in
  `docs/production-launch-todo.md` §1 ("Coolify panel access control").
  Zero Trust team name renamed from the auto-generated `dbboardly` to
  `takihama` (cosmetic only, `<team>.cloudflareaccess.com` can't be
  replaced with a fully custom domain — that's a Cloudflare platform
  limit, not something to keep chasing).
- Still open: UpCloud trial state itself hasn't been resolved (no attempt
  made to get out of it — turned out unnecessary for reaching this point).
  `ufw` on the box is inactive — the only firewall in effect is UpCloud's
  cloud firewall. Worth resolving once out of trial: restrict port 443 to
  Cloudflare's published IP ranges so the origin can't be reached directly
  around Access (`85.9.193.19:443` is still open to anyone right now, only
  masked by Access for requests that go through the `coolify.quirna.com`
  hostname).
- Next session: pick hosting/Dockerfiles for `apps/api` and
  `apps/dashboard` on this same Coolify instance — see
  `docs/production-launch-todo.md` §1 for the remaining items.

## Part 3 — Deploying the three apps (2026-09-10/11)

`apps/api`, `apps/dashboard`, `apps/site` created as three separate Coolify
applications on the same server/project (`Quirna` project, `production`
environment), all from the same `takihama/quirna` repo via the already-
connected GitHub App, `build_pack: dockerfile`. Subdomains: `api.quirna.com`
(API), `console.quirna.com` (dashboard/product), `quirna.com` root (public
site) — `console.` was reserved for the product back when the domain was
bought, so there's no `app.quirna.com`.

### Automating Coolify through Cloudflare Access (reusable technique)

Coolify's REST API (`/api/v1/...`, token from **Keys & Tokens → API
Tokens** — needs the **"Enable API"** toggle in Settings turned on first,
it's off by default) is normally enough to script application setup. But
`coolify.quirna.com` sits behind Cloudflare Access (see §1 above), so a
plain Bearer token hits Access's login redirect before it ever reaches
Coolify. Fix, without touching the existing panel-login policy:

1. Cloudflare Zero Trust → Access → Service Auth → create a **Service
   Token** (via API: `POST /accounts/{account_id}/access/service_tokens`)
   → gives a `client_id`/`client_secret` pair, shown once.
2. Add a **fourth self-hosted Access Application** scoped to
   `coolify.quirna.com/api` (path-scoped, same pattern as the GitHub
   webhook bypass) with a `non_identity` policy whose `include` is
   `{"service_token": {"token_id": "<service token's `id`, NOT its
   `client_id`>"}}` — the `id` field, easy to get wrong since both look
   like plausible identifiers.
3. Every API call then needs three headers together: `CF-Access-Client-Id`,
   `CF-Access-Client-Secret` (the service token), and `Authorization:
   Bearer <coolify token>`.

Coolify API quirks hit along the way: `dockerfile_location` must start
with `/` (e.g. `/apps/api/Dockerfile`) or the create call 422s; there's no
bulk env-var endpoint in 4.3.18 (`POST .../envs/bulk` 404s, one at a time
via `POST .../envs` works); persistent storage has no documented API field
on the application object — use `GET/POST .../storages` directly (not in
the published OpenAPI spec, but reachable on the live instance); `GET
.../envs` redacts/omits values unless the token has the `read:sensitive`
scope (a deliberate choice here — the token was scoped to
`read`+`write`+`deploy` only, so values could be set but not read back by
the automation).

### Gotcha: bind-mount ownership breaks a non-root container's SQLite

`apps/api`'s Dockerfile does `chown -R bun:bun /app/data` before `USER
bun`, so the non-root user can write there — but that only applies inside
the image. Coolify's "Volume mount" persistent storage is a **host bind
mount** (`Source Path` must be an absolute host path, e.g.
`/data/quirna-api` → `Destination Path` `/app/data`), and Docker creates a
fresh bind-mount host directory as `root:root`, which shadows the image's
`chown`. Result: `SQLiteError: unable to open database file (SQLITE_CANTOPEN)`
at boot, since `bun` can't write into a root-owned directory. Fix: SSH in
and `chown -R 1000:1000 <host path>` (1000 is the `bun` user's UID in the
`oven/bun` base image) once, then redeploy (restart is enough, no rebuild
needed). Scoped to that one directory — doesn't touch anything else on the
host or grant any host-level privilege.

### Gotcha: Let's Encrypt rate limit from redeploy-as-retry

Don't repeatedly hit **Redeploy** to retry a stuck certificate — each
attempt that fails counts against Let's Encrypt's **"too many failed
authorizations" limit (5 per hostname per hour)**. Hit that on `quirna.com`
after a handful of redeploys while chasing a cert issue that turned out to
be an active Let's Encrypt incident (their own secondary DNS validation
resolver, confirmed via https://letsencrypt.status.io — nothing wrong on
our end: DNS checked clean from multiple public resolvers, no CAA
restriction, no DNSSEC). Once rate-limited, further redeploys just extend
the lockout window instead of helping — check
`docker logs coolify-proxy | grep -i acme` on the server (needs SSH; not
reachable via the Coolify API) for the actual error before assuming a
config problem and retrying blindly.

### Status as of this session

- All three apps created, env vars set (Google/Slack/Resend production
  credentials, a freshly generated `QUIRNA_SIGNING_PRIVATE_JWK` pinned up
  front — deliberately, to avoid the API minting one into SQLite on first
  boot, per the warning in `docs/production-launch-todo.md` §3), DNS
  A records created (DNS-only, not proxied, same as `coolify.quirna.com`
  was initially).
- `quirna-api` boots clean and `/health` returns `{"ok":true}` (confirmed
  over plain HTTP and over HTTPS with cert verification skipped, since the
  real cert wasn't up yet at that point).
- **Resolved 2026-09-11**: real Let's Encrypt certs confirmed for all three
  domains once the rate limit window cleared and the LE incident above
  resolved itself — no config change needed on our end. Verified via
  `openssl s_client -connect <host>:443 -servername <host> | openssl x509
  -noout -issuer -dates`:
  - `api.quirna.com` — issuer `Let's Encrypt (CN=YR2)`, issued 2026-09-11,
    expires 2026-12-10
  - `console.quirna.com` — issuer `Let's Encrypt (CN=YR1)`, issued
    2026-09-11, expires 2026-12-10
  - `quirna.com` — issuer `Let's Encrypt (CN=YR2)`, issued 2026-09-11,
    expires 2026-12-10
- Slack app created for production via manifest import
  (`docs/slack-app-manifest.json`) rather than the old dev flow — the dev
  Slack app (from `scripts/slack-oauth-setup.sh`) was deleted in the
  process; recreating it is tracked as Linear ZUR-16 (low priority, local
  dev only, doesn't block prod).
  **Still pending**: Slack's Event Subscriptions and Interactivity request
  URLs need to be (re)confirmed in the Slack app config now that
  `api.quirna.com` has a trusted cert (Slack's URL verification handshake
  fails against a self-signed cert, so this was blocked until the cert
  landed on 2026-09-11).
- Google OAuth: new Google Cloud project (`quirna`, project number
  `940250473275`), OAuth consent screen (External), one Web application
  OAuth Client ID — no client secret needed (Google Identity Services /
  Sign In With Google is client-side only, ID tokens verified against
  Google's own JWKS, no server-side redirect flow) — confirmed by reading
  `apps/dashboard/public/app.js` before assuming a redirect URI was
  needed.
- Resend: domain `quirna.com` added with custom Return-Path/MAIL FROM
  enabled (better DMARC/SPF alignment) and click/open tracking
  deliberately left **off** (rewriting auth/invite links through a
  tracking redirect domain is a phishing-shaped pattern for exactly the
  kind of email this product sends — fine for marketing, not for this).

