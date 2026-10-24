# Production launch TODO

Living checklist for the gap between "works on my machine" and "safe to
point real prospects at." Revisit and check items off as they land — don't
let this go stale. Last audited: 2026-09-17, **the first audit done from
inside the server over SSH** rather than by probing public endpoints — which
is how three of these items turn out to have been wrong.

> **2026-10-23: production is down, and a move to OVH is in progress.** The
> UpCloud VPS (`85.9.193.19`) stopped answering; the only surviving data is
> the 2026-09-18 pre-wipe snapshot on Daniel's Mac. Plan:
> `docs/vps-setup-playbook.md` (OVHcloud US VPS-1, Canada East Beauharnois) —
> host §2–§5 + hostname + Coolify **v4.5.0** + 2FA + Origin CA + Full
> (strict) + **DNS cutover 2026-10-24**. Everything below that names UpCloud
> is the old server's history; the snapshot that follows describes it, not
> the present.
>
> **2026-10-24 (Daniel, via Quirna CoS):** OVH IPv4 `40.160.103.34`, IPv6
> `2604:2dc0:101:200::5d9c`, Tailscale `100.110.149.13` (`quirna-va1`,
> Beauharnois). **DNS cutover done:** A records `coolify` / `api` /
> `console` / apex → `40.160.103.34`, all proxied. Verified:
> `coolify.quirna.com` → 302; api/console/apex → 503 until apps redeploy.
> There is no saved `QUIRNA_SIGNING_PRIVATE_JWK` for `k_2026-09-10`: the
> restore mints a new kid and keeps that kid's public half from the
> 2026-09-18 snapshot in JWKS, which must list both. R2 is the free plan
> only, with the 30-day bucket lock.

> **2026-10-24 host progress:** Tailscale `100.110.149.13` (`quirna-va1`);
> SSH key-only via `~/.ssh/quirna_ovh` (`Host quirna`); ufw + quirna-firewall
> on `ens+`; Coolify v4.5.0 + Origin CA + Full (strict) + lockdown + DNS.
> **Apps live 2026-10-24:** `quirna-api` / `quirna-dashboard` / `quirna-site`
> on `production` via deploy key `quirna-deploy-va1` (GitHub App optional,
> only for webhook auto-deploy). api/console/apex → HTTP 200. Sep-18 restore
> done; new signing kid `k_2026-10-24` (JWKS serves both kids), key in
> `/etc/quirna/signing.env` (0600) — Daniel to copy into password manager.
> Coolify healthcheck on api disabled (image has no curl). Host-cron backup
> installed (`/usr/local/bin/quirna-backup.sh`, :17 hourly, log
> `/var/log/quirna-backup.log`, first snapshot OK in `/var/backups/quirna`).
> Still open: third-party env secrets (admin token, Resend, Google, Slack,
> Polar) pasted by Daniel + redeploy; off-site R2 bucket/token (Daniel);
> OVH edge firewall confirm; monitoring; Tailscale key-expiry off; remove
> `quirna-nyc1`; security-scan.sh IPs.
>

Status snapshot: **the three web apps are deployed and serving on their real
domains.** `api.quirna.com`, `console.quirna.com` and `quirna.com` all answer
over HTTPS through Cloudflare (proxied since 2026-09-11, Let's Encrypt at the
origin behind it), built from Dockerfiles by Coolify off the `production`
promotion branch (ADR-0011). The API runs on SQLite on the VPS disk,
deliberately (ADR-0021). The mobile app is the piece that is genuinely not
shipped: an EAS project id exists, no build/submit does (§4).

🔴 **The one thing to fix before anything else: there are no backups.** Not
"no off-site copy" — no snapshots at all, nothing has ever run. This
document claimed otherwise for five days. See §2, and ZUR-61.

What this audit corrected, as a warning about how these entries go stale:

- §2 said hourly snapshots were in place. **Nothing was ever scheduled.**
  The script was written, so the box got ticked.
- §3 said `QUIRNA_API_URL` and `QUIRNA_CONSOLE_URL` were missing in prod.
  Both were set; nobody came back to tick them (fixed 2026-09-17).
- §3 said Slack credentials were not on the running API. They are — ZUR-41
  verified the full flow in a real channel on 2026-09-15.

The pattern in all four: **an item is ticked when the code is written and
left stale when reality changes underneath it.** Before trusting any `[x]`
here, check it against the running system.

## 1. Hosting & infra

- [ ] **In progress: rebuild on OVH** — every step, in order, in
      `docs/vps-setup-playbook.md`, verification checklist in its §16. Moots
      the UpCloud trial items below (ZUR-40). Closes ZUR-65 (non-root SSH,
      `PermitRootLogin no`) and puts SSH behind Tailscale (ADR-0027). Host
      IPv4 `40.160.103.34`; **DNS cutover done 2026-10-24** (proxied to OVH).
      Next: GitHub App (§9), apps/env (§10), SQLite restore + new signing
      kid (§11–§12), backups (§13), monitoring (§14), verify (§16). This box
      stays open until §16 passes. Tick each item here only when it runs on
      the new server.

Status as of 2026-09-10 — see `docs/vps-setup-playbook.md` for the generic
step-by-step (reusable for any future VPS, not just this one) and the exact
state of *this* provisioning run.

- [x] Provider chosen: UpCloud (see playbook for why over Hetzner)
- [x] Server provisioned: `quirna-nyc1`, US-NYC1, 2 vCPU/4GB/50GB, Premium
      tier, Ubuntu 24.04 LTS
- [x] SSH key `~/.ssh/quirna_upcloud` generated and working
- [x] Coolify installed and admin account created
- [x] 80/443 confirmed open publicly on the UpCloud cloud firewall (only
      8000 is blocked — trial restriction). Confirmed 2026-09-10 by direct
      port probe against the server IP.
- [x] `quirna.com` bought on Cloudflare — active
- [x] Subdomain decided: `coolify.quirna.com` (kept `console.quirna.com`
      free for the product dashboard, per the earmark below). A record →
      server IP, DNS-only/grey cloud, created 2026-09-10.
- [x] Domain set as the Coolify instance URL (Settings → General → URL —
      this Coolify version calls the field "URL", not "Instance's FQDN").
      Confirmed loading over HTTPS with a valid Let's Encrypt cert
      (`coolify.quirna.com`, issued 2026-09-10, expires 2026-12-09), no
      more dependency on the SSH tunnel / `:8000` for normal panel access.
- [x] GitHub App connected 2026-09-10 (source: only-select-repositories,
      quirna repo only) — the manifest-conversion callback went through
      once the domain/443 was in place, confirming that was the blocker.
      `installation_id` populated in Coolify's `github_apps` table.
- [ ] **Blocked: UpCloud account still in trial mode** — cloud firewall
      still can't be edited (port 8000 stays blocked; not an issue anymore
      since the panel no longer needs it). Real remaining cost of trial
      mode: `ufw` is inactive on the box itself (confirmed 2026-09-10), so
      once out of trial, tightening the UpCloud firewall to Cloudflare's
      IP ranges (see below) is the only network-level protection available
      — there's no OS-level firewall backing it up yet.
- [x] Locked down the Coolify panel. **Now Tailscale-only, see ADR-0027.**
      The Cloudflare Access setup below could be bypassed via the origin IP.
      Original: locked down with Cloudflare Access (see "Coolify
      panel access control" below for the full setup and verification) —
      Free plan (50 users, self-hosted Access apps included). `dbboardly`
      auto-generated team name renamed to `takihama` for readability
      (`takihama.cloudflareaccess.com`); purely cosmetic, no functional
      change, confirmed working post-rename.
- [x] Pick hosting for `apps/api`: Coolify + Docker on the VPS, deployed as
      `quirna-api` → `api.quirna.com` (2026-09-10). See
      `docs/vps-setup-playbook.md` Part 3 for how the three apps were
      created (via Coolify's API, scripted) and the gotchas hit along the
      way (bind-mount ownership, Let's Encrypt rate limit).
- [x] Pick hosting for `apps/dashboard`: same Coolify instance, deployed as
      `quirna-dashboard` → `console.quirna.com`
- [x] Dockerfiles confirmed working as Coolify's build source for all
      three apps (`build_pack: dockerfile`, base directory `/`,
      `dockerfile_location` per app)
- [x] `apps/site` deployed as `quirna-site` → `quirna.com` (root domain).
      `QUIRNA_PUBLIC_API_URL=https://api.quirna.com` set on it,
      `QUIRNA_SITE_ORIGINS=https://quirna.com` set on the API
- [x] `QUIRNA_CONSOLE_URL=https://console.quirna.com` on `quirna-site` — the
      dark redesign (ADR-0022) links "Sign in" / "Start free" there; without
      it the page falls back to `http://127.0.0.1:3001`. Confirmed set
      2026-09-17: the HTML served by `quirna.com` carries
      `window.QUIRNA_CONSOLE_URL = "https://console.quirna.com"`
- [x] DNS: A records for `api`, `console`, and root `quirna.com` created
      (DNS-only, not proxied — same as `coolify.quirna.com` was pre-cert)
- [x] Real Let's Encrypt certs confirmed for all three domains (`api.`,
      `console.`, root `quirna.com`) 2026-09-11, once the rate limit window
      + LE incident from the previous session cleared on their own. Verified
      with `openssl s_client` — see `docs/vps-setup-playbook.md`, "Status as
      of this session," for issuer/expiry per domain (all expire
      2026-12-10).
- [x] Flipped `api`, `console`, and root `quirna.com` from DNS-only to
      **Proxied** (orange cloud) 2026-09-11, now that real certs were
      confirmed — was the actual gap letting bots hit the VPS's IP
      directly, bypassing Cloudflare entirely. Confirmed via
      `curl -sI https://<host>/` showing `server: cloudflare` + a `cf-ray`
      header on all three. See "Cloudflare edge protection" below for the
      rest of what was applied at the same time (Bot Fight Mode, WAF, rate
      limiting on the API).
- [ ] `QUIRNA_WAITLIST_NOTIFY_TO=hello@quirna.com` set on the API — mailbox
      existence still unconfirmed (does `hello@quirna.com` actually receive
      mail anywhere?)
- [x] Decide TLS story — self-hosting via Coolify's Traefik proxy,
      automatic via Let's Encrypt now that the domain points at the server
      (done for `coolify.quirna.com`; repeat per-service domain as each
      one is added)
- [ ] Once past trial: configure UpCloud's cloud firewall properly (22, 80,
      443 open; close 8000 back down — it was only ever a stopgap for
      panel access before the domain existed). Once Access is in front of
      the panel, consider tightening 443 further to Cloudflare's IP ranges
      only (see "Coolify panel access control" below) — this is also the
      remaining gap for `api`/`console`/`quirna.com`: proxying hides the
      origin IP from casual discovery, but the IP itself is still reachable
      directly on 443 until this firewall restriction lands, which would
      let something bypass all the Cloudflare-side protections below
- [x] Backup strategy for `data/quirna.sqlite` *decided* (ADR-0021, see §2):
      app-level `VACUUM INTO` snapshots, which is the SQLite-aware story that
      UpCloud's whole-disk add-on was never a substitute for. **Running in
      production** from host cron since 2026-09-17 (last snapshot checked
      2026-09-19 16:17 UTC) — see §2 and `docs/backup-runbook.md`
- [x] **Disk is kept in check by Coolify's own Docker cleanup — verified
      2026-09-19: 24GB of 50 used (50%), 24GB free**, after a day of
      deploys. It was 83% on 2026-09-17 (39GB used, 40 images for 9
      containers, 9.69GB of build cache); every deploy builds a new image
      per app and keeps the previous ones.

      What holds it down is Coolify's server setting, read from
      `server_settings` in `coolify-db`: `docker_cleanup_frequency` =
      `0 0 * * *` (daily, midnight UTC), `force_docker_cleanup` = true (runs
      below the threshold too), `docker_cleanup_threshold` = 80, and
      `delete_unused_volumes` = **false** — the one that matters, because a
      volume prune would take the database with it. Keep it false.

      After a day of deploys `docker system df` showed 25 images at 11.5GB
      (6 tags each for api, site and dashboard — ~1.06GB listed apiece but
      sharing layers) and 10GB of build cache. No manual prune needed. If it
      ever is: `docker system prune -a --filter "until=168h"`, **never with
      `--volumes`**.

      Two things ruled out while looking, so nobody re-investigates them:
      container logs are trivial (largest `*-json.log` is 2.4MB, so no log
      rotation needed yet) and volumes total ~80MB, nearly all `coolify-db`.

      Still open: disk in whatever uptime monitoring §8 eventually gets. A
      full disk stops SQLite writing, which means a human's approve is not
      recorded — the one failure this product cannot have.
- [x] **Memory is a non-issue, checked 2026-09-17.** 1.9GB available of
      3.8GB, swap untouched. Largest consumer is `dockerd` itself (751MB RSS);
      the Coolify stack (Laravel/php-fpm, Postgres, Redis, Soketi, Traefik)
      is ~485MB. All three Quirna apps together use **37MB**. Recorded because
      "memory usage: 54%" in the MOTD looks alarming and isn't.

### Coolify panel access control (applied and verified, 2026-09-10)

Cloudflare Access (Zero Trust, Free plan — 50 users, self-hosted Access
apps included) sits in front of `coolify.quirna.com`, rather than closing
the port outright — GitHub still needs to reach the webhook routes
directly, so a blanket IP-block wasn't an option. Sequenced GitHub App
connection *before* Access on purpose: fewer moving parts to debug if the
App step failed again, and it's the harder failure mode to diagnose once
Access is in the mix.

What's live (Cloudflare dashboard, `quirna.com` zone):

1. `coolify` DNS record flipped from DNS-only (grey cloud) to Proxied
   (orange cloud) — done after the Let's Encrypt cert was already issued,
   so no HTTP-01 interference.
2. SSL/TLS → Overview → mode **Full (strict)**. Set *before* flipping the
   proxy on, to avoid a redirect loop (Cloudflare talking HTTP to an
   origin that force-redirects to HTTPS). Verified: `ssl_verify_result: 0`
   end to end, no loop.
3. Zero Trust → Access → Applications, three self-hosted apps on the same
   `coolify.quirna.com` host (path-scoped rules win over the host-only
   rule — confirmed by Cloudflare evaluating Bypass/Service-Auth policies
   before anything else, regardless of creation order):
   - `coolify.quirna.com/webhooks/source/github` → policy **Bypass** →
     IP ranges: `192.30.252.0/22`, `185.199.108.0/22`, `140.82.112.0/20`,
     `143.55.64.0/20`, `2a0a:a440::/29`, `2606:50c0::/32` (GitHub's
     published webhook ranges, from `api.github.com/meta` — re-fetch if
     touching this again, in case they've changed)
   - `coolify.quirna.com/.well-known/acme-challenge` → policy **Bypass** →
     Everyone (needed so cert renewal keeps working; skipping this makes
     the cert silently fail to renew in ~60 days)
   - `coolify.quirna.com` (root, no path) → policy **Allow** → Email:
     `danielcalderonuns@gmail.com`

**Verification performed 2026-09-10** (don't skip this if touching Access
config again — a misconfigured Bypass fails silently as "GitHub webhooks
stopped working" days later, not as an obvious error):
- Root (`/`) with no Access session → `302` to
  `https://takihama.cloudflareaccess.com/cdn-cgi/access/login/...`, never
  Coolify's own login. Confirms the panel is actually gated.
- `/.well-known/acme-challenge/*` → reaches the origin (Coolify's own
  `302` to `/login`, i.e. past Access entirely) — confirms cert renewal
  won't silently break.
- `/webhooks/source/github/events` → a request from a non-GitHub IP gets
  blocked by Access with a `403` (correct — Bypass only lets through IPs
  in the list, it's not a public route). The real test is GitHub's own
  **Recent Deliveries** (`github.com/settings/apps/<app>/advanced`): 4/4
  recent deliveries (`ping`, `installation.created`, `push`,
  `pull_request.opened`) show green checkmarks — confirms GitHub's real
  webhook traffic reaches Coolify past the Bypass rule.

Route paths confirmed from Coolify's own `routes/webhooks.php` (prefix
`webhooks`, per `RouteServiceProvider.php`) — the GitHub events endpoints
have no `auth` middleware (they're validated by HMAC signature instead),
which is exactly why they need the bypass rather than being reachable by
being logged in.

### Cloudflare edge protection for api/console/quirna.com (applied 2026-09-11)

Prompted by the domains going public and getting immediate bot traffic —
they were DNS-only (grey cloud) up to this point, so all of it was hitting
the VPS directly with none of Cloudflare's protections in front. All of the
following is on the Free plan, zone `quirna.com`, `Security` tab unless
noted:

- **DNS → Records**: `api`, `console`, and root all flipped from DNS-only
  to **Proxied** (orange cloud). This is the one that actually matters —
  everything else below is inert without it. Safe to do only because real
  certs were already confirmed (proxying before that risks interfering
  with Let's Encrypt's HTTP-01 validation, see the playbook's Part 3
  gotcha). SSL/TLS mode is already **Full (strict)** zone-wide from the
  `coolify.quirna.com` setup, so it applied automatically — no redirect
  loop. Verified with `curl -sI https://<host>/` → `server: cloudflare` +
  a `cf-ray` header present on all three.
- **Security → Bots**: **Bot Fight Mode** on. Free-tier bot mitigation,
  challenges known bot signatures automatically, no further config.
- **Security → Settings → Security level**: nothing to configure —
  Cloudflare has since made this fully automated ("always protected" by
  default) rather than a manual dial. Confirmed active, not a gap.
- **Security → WAF → Managed rules**: Cloudflare's free Managed Ruleset
  enabled (the full OWASP Core Ruleset is Pro+; this covers known CVEs and
  bad-bot signatures on Free).
- **Security → WAF → Rate limiting rules**: one rule scoped to the API,
  since it's the only endpoint doing real machine-to-machine traffic:
  - Match expression (Free plan's rule-builder dropdown doesn't list
    `Hostname` as a field option — had to use **Edit expression** and
    write it directly): `(http.host eq "api.quirna.com")`
  - Rate: `15 requests / 10 seconds` per IP (`With the same
    characteristics` → `IP`) — Free plan only offers a 10s counting
    window, no 1-minute option, so the request count is what's tuned
    instead. Revisit once there's real traffic data; this is a
    conservative starting point, not a measured one.
  - Action: **Block** for `10s` (Free plan's only duration option for this
    rule type). `Managed Challenge` isn't available as an action on Free —
    which is fine here anyway, since a JS/interactive challenge doesn't
    make sense against a machine client; a `429`-equivalent block and
    retry is the right shape for an API.
- **Not done yet**: origin-level lockdown (UpCloud firewall restricted to
  Cloudflare's published IP ranges + `ufw` enabled on the box) — blocked
  on the UpCloud trial the same as the Coolify-panel version of this, see
  the item above. Until that lands, the origin IP is still directly
  reachable on 443 for anyone who has it, bypassing every protection in
  this section.

**New standing credential (2026-09-10)**: a fourth self-hosted Access app,
`coolify.quirna.com/api` → policy **non_identity/Service Auth** → a
Cloudflare Access Service Token (`claude-coolify-api-automation`, 1-year
expiry), was added to let this session's automation reach Coolify's API
past Access without touching the panel-login policy. The token's
`client_id`/`client_secret` live only in this session's scratchpad, not
committed anywhere. **Decide**: keep it for future scripted Coolify setup
(convenient, reusable per `docs/vps-setup-playbook.md` Part 3) or revoke it
now that the initial three-app setup is done (Cloudflare Zero Trust →
Access → Service Auth → Service Tokens) — it's a standing credential with
write access to the Coolify API, so it shouldn't just be forgotten either
way.

**Known follow-up, not blocking**: proxying (orange cloud) hides the
origin IP only for requests that go through Cloudflare's hostname. The
origin (`85.9.193.19:443`) is still directly reachable and would bypass
Access entirely if someone hit the IP or another hostname pointed at it
directly. Closing that gap means restricting the UpCloud cloud firewall's
port 443 to Cloudflare's published IP ranges — blocked on getting out of
trial mode (see above).

## 2. Database

- [x] **Decided: stay on SQLite (ADR-0021), 2026-09-16.** Postgres was
      weighed and rejected — `bun:sqlite` is synchronous, so migrating means
      `await`-ing 138 call sites and losing `:memory:` in 19 test files, and
      the measured bottleneck was missing indexes, not the engine. The ADR
      records the three triggers that would reopen it (a second API
      instance being the real one).
- [x] **Hourly snapshots are running — verified on the machine, 2026-09-17.**
      Full operational detail in [`docs/backup-runbook.md`](./backup-runbook.md):
      how the flow works, how to check it is still running, and how to
      restore.

      Ticked only after watching it produce a snapshot that opens:
      `/var/backups/quirna/` holds a file, `integrity_check` → `ok` read back
      through `bun:sqlite`, and `crontab -l` shows the hourly line.

      **This item said `[x]` for five days while nothing had ever run.** It
      claimed "hourly via a Coolify scheduled task, 168 snapshots on a second
      volume"; the api container had one bind mount, `/app/backups` did not
      exist, and `QUIRNA_BACKUP_DIR` was empty. The code half was real the
      whole time — `scripts/backup.ts`, `VACUUM INTO` + `integrity_check`,
      restore drill executed including signature validity (ADR-0021 §Restore
      drill) — and the panel half sat `[ ]` two lines below, unnoticed.
      **Tick the capability when it runs in prod, not when the script is
      written.**

      What runs today is host cron (`scripts/host-backup.sh`), not the
      Coolify task ADR-0021 specifies — see the item below and the runbook's
      "Divergence from ADR-0021".
- [ ] **Off-site copy — still open, and dated.** Snapshots (once they exist)
      stay on the same VPS, which covers operator error but not losing the
      host. Must land before the closed-beta cohort (ADR-0031) generates real
      approvals. Destination: Cloudflare R2, encrypted with `age` first.
      **Decided 2026-10-24:** free plan only (no paid R2), and the 30-day
      bucket lock stays. The job is not built yet (`docs/vps-setup-playbook.md`
      §13).
- [ ] Coolify panel: create the scheduled task (`bun run scripts/backup.ts`,
      hourly) and add the `quirna-backups` volume at `/app/backups` on the
      api service — see the panel debt in ADR-0011. **This is the item that
      never happened**, and backups are currently covered by host cron
      instead. Not urgent any more, but it is the design ADR-0021 chose and
      the panel is where anyone would look. The runbook's "Converging back"
      section has the steps, including removing the interim — and step 4 of
      it, *confirm a snapshot exists before ticking anything*, is the one
      that must not be skipped twice.
- [ ] **The main database file is 4KB — everything lives in the WAL.**
      Observed 2026-09-17 on the host: `quirna.sqlite` 4,096 bytes (11 Sep),
      `quirna.sqlite-wal` 2,068,272 bytes (16 Sep 23:59). That is legal in
      WAL mode and the API reads it correctly, but it means **copying
      `quirna.sqlite` on its own yields an empty database**, and you would not
      find out until a restore. Anyone reaching for `scp`/`cp` on the single
      file — the obvious move when there is no backup job — gets nothing.
      This is exactly what `VACUUM INTO` exists to avoid (ADR-0021), and it is
      a second reason ZUR-61 is urgent rather than tidy-up.
- [x] **`data/` does survive redeploys on Coolify.** Confirmed 2026-09-12
      without shell access, from public evidence: `/v1/.well-known/jwks.json`
      serves `kid: k_2026-09-10`, and that `k_<date>` format is only produced
      by the branch of `getPlatformKey` that *writes* the row (an env-supplied
      key would report `QUIRNA_SIGNING_KID`, default `"env"` —
      `apps/api/src/config.ts`). Meanwhile `origin/production` is a merge from
      2026-09-12 and the 2026-09-11 routes refactor is live, so at least one
      redeploy happened after the key was written and the row survived it.
      Worth re-checking if the service is ever recreated rather than
      redeployed — note that `docker-compose.yml`'s `quirna-data` volume is
      *not* what provides this, since Coolify builds from the Dockerfile
      directly; the persistence comes from Coolify's own storage config
- [ ] Load-test/verify SQLite write concurrency is fine at expected volume
      (single-writer; fine for early customers, revisit if concurrent
      writes from many orgs become a bottleneck)

## 3. Secrets & config for prod

All set on `quirna-api` in Coolify as of 2026-09-10 (values live only
there — see `docs/vps-setup-playbook.md` Part 3 for how, and for why
`read:sensitive` was deliberately not requested, so even this session's own
Coolify API token can't read them back):

- [x] `QUIRNA_SIGNING_PRIVATE_JWK` / `QUIRNA_SIGNING_KID` — generated fresh
      (Ed25519) and pinned before first boot, specifically to avoid the API
      minting one into SQLite (the footgun this item used to warn about —
      there were no customers yet, so this was the last easy window to do
      it right). That 2026-09-10 private key did not survive the UpCloud
      loss. **Decided 2026-10-24:** Daniel has no saved copy. The OVH
      restore mints a new kid and a new `QUIRNA_SIGNING_PRIVATE_JWK`.
      `k_2026-09-10` stays in JWKS as the public half from the 2026-09-18
      snapshot. JWKS must list both kids (`docs/vps-setup-playbook.md` §12;
      operator steps in `docs/mint-signing-kid.md`).
- [x] `QUIRNA_ADMIN_TOKEN` — rotated to a random 24-byte hex value, off
      `dev-admin`
- [x] `RESEND_API_KEY` — production key set
- [x] `QUIRNA_INVITE_FROM` / `QUIRNA_MAIL_DOMAIN` — `quirna.com` added in
      Resend with custom Return-Path/MAIL FROM (better DMARC/SPF
      alignment); click/open tracking deliberately left off (rewriting
      auth/invite links through a tracking-redirect domain reads as
      phishing for exactly this kind of email)
- [x] `QUIRNA_GOOGLE_CLIENT_ID` — prod OAuth Client ID from a new Google
      Cloud project (`quirna`, project number `940250473275`); no client
      secret needed (see §5)
- [x] **`QUIRNA_SLACK_CLIENT_ID/SECRET/SIGNING_SECRET` — set and working.**
      Worth keeping the history, because this entry was wrong twice in
      opposite directions. Ticked 2026-09-10 before the values were on the
      running API; flipped back 2026-09-12 when
      `POST /v1/admin/slack-install-link` returned
      `{"error":"QUIRNA_SLACK_CLIENT_ID is not configured"}`; then the
      credentials were actually set, and ZUR-41 verified all three Slack
      entry points end to end in a real channel on 2026-09-15 — and nobody
      came back to tick it. Production Slack app `A0C0W9UHUBD`, created via
      `docs/slack-app-manifest.json`.

      Keep in mind when debugging this again: Coolify does not reload env
      vars in place, a redeploy is required. And a `/quirna` that answers
      *"This Slack workspace isn't connected to Quirna"* does **not** prove
      the credentials are missing — that 404 is returned before any signature
      is checked, so it looks identical either way. That ambiguity is ZUR-60.
- [x] **`QUIRNA_API_URL` on `quirna-dashboard` — fixed.** It was missing, and
      the Console could not reach the API at all: confirmed 2026-09-13, the
      HTML served by `console.quirna.com` contained
      `window.QUIRNA_API_URL = "http://127.0.0.1:3000"`, so every browser that
      loaded it tried to call the visitor's own machine and sign-in died with
      "NetworkError when attempting to fetch resource". Re-checked 2026-09-17
      and it now serves `https://api.quirna.com`.

      Root cause is a naming split worth fixing in code: `apps/site` reads
      `QUIRNA_PUBLIC_API_URL` while `apps/dashboard` reads `QUIRNA_API_URL`
      for the same concept. §1 above records setting the former on the site;
      nobody set the latter on the Console. Both fall back to
      `http://127.0.0.1:3000`, and `apps/dashboard/src/config.ts` even says in
      a comment that "every real deployment needs this set" — while nothing
      enforces it.

      This is also why Google sign-in was never confirmed in production (§9):
      it was never a Google problem. The Google client id *is* set correctly.
- [ ] **Boot guard should refuse to start, or at least warn, when Slack is
      half-configured** — tracked as ZUR-60. `apps/api/src/boot-guard.ts` only
      checks the dev flags, so the API boots happily with no Slack credentials
      and each entry point then fails differently — a 404 that reads like
      "workspace not connected", a 500, or an install link that errors. Any of
      those sends you debugging the wrong layer, as it did here
- [x] `QUIRNA_PUBLIC_URL` — `https://api.quirna.com`
- [x] `QUIRNA_DASHBOARD_ORIGINS` — `https://console.quirna.com`
- [x] `QUIRNA_ALLOW_INSECURE_CALLBACKS` — set to `0`
- [x] `QUIRNA_DEV` — set to `0`

## 4. Mobile app distribution

Apple account decisions live in
[`docs/adr/0009-monetizacion-y-cuenta-apple.md`](./adr/0009-monetizacion-y-cuenta-apple.md):
individual (not organization — D-U-N-S takes weeks), paid Developer Program
when push gets wired to the API (the free tier cannot do APNs at all, and its
provisioning profiles expire every 7 days), and only the *Free* Applications
Agreement is ever signed.

- [ ] Because the bundle id/scheme just changed (`com.quirna.app`,
      `quirna://`), re-run `eas init` / confirm the EAS project id in
      `apps/mobile/app.json` still matches after the rename
- [ ] iOS: Apple Developer account, App Store Connect listing, TestFlight
      build at minimum before public divulgación
- [ ] Android: Play Console listing, internal testing track at minimum
- [ ] App icons/splash/store screenshots reflect Quirna branding, not
      Checkpoint leftovers
- [ ] Push notifications: confirm APNs key / FCM credentials are attached
      to the *new* bundle id in the Expo/EAS dashboard (a bundle id change
      can silently detach these)
- [ ] Decide: is TestFlight/Play internal testing enough for the first wave
      of prospects, or do you need public store listings before divulgar?
- [ ] When the listings are live: turn the Console's "Mobile app" card
      (`apps/dashboard/public/js/render-sidebar.js`) into real links and drop
      the "Soon" badge — today it only tells admins where approvals happen

## 5. Auth providers (need "public" config, not dev config)

- [ ] Google Sign-In: OAuth consent screen created (External, project
      `quirna`) but not yet submitted for verification — unverified apps
      show a scary warning and cap total users; get it verified (or at
      minimum into "testing" with prospects added as test users) before
      inviting anyone outside your own org
- [x] Slack app: production app created 2026-09-10 via manifest
      (`docs/slack-app-manifest.json`), separate from the dev app
- [x] **Distribution decided 2026-09-12**: each customer installs via the
      same OAuth flow (`POST /v1/admin/slack-install-link` issues a link
      whose `state` carries the `org_id`). No App Directory submission —
      see [`docs/adr/0015-slack-app-distribution.md`](./adr/0015-slack-app-distribution.md)
      for what going public would require first
- [x] The TLS blocker on (re)confirming the request URLs is **gone**.
      Probed 2026-09-12 against `api.quirna.com` with a valid chain (no
      `-k`): `/v1/slack/events` echoes a `url_verification` challenge (so
      Slack's handshake will pass), `/v1/slack/interactive` 400s an
      unsigned payload, `/v1/slack/command` 404s an unknown workspace,
      `/v1/slack/oauth/callback` 400s without a `code`. All four match the
      manifest
- [x] **Manifest bug found and fixed 2026-09-12**: the `request_approval`
      message shortcut is handled in `handleSlackInteractive` but was never
      declared in `docs/slack-app-manifest.json`, so ADR-0006's third entry
      point could not fire. The manifest now carries it — **the live app
      still needs the shortcut added by hand** (Interactivity & Shortcuts),
      since editing the file here changes nothing on Slack's side
- [ ] Run `scripts/slack-prod-verify.sh` — confirms the four request URLs
      in the Slack UI, adds the missing shortcut, and walks the whole smoke
      test (three entry points, kind inference vs. `default_kind`, one
      message rewritten per transition, approver DMs, and zero
      approve/reject buttons anywhere). Linear ZUR-35
- [ ] Install the test workspace through a **Quirna-issued link** — the
      Console's Settings → Slack → "Connect Slack", or
      `POST /v1/admin/slack-install-link` — before smoke-testing. Slack's own
      "Reinstall to Workspace" button does **not** work: the callback requires
      a `state` we issued (it carries the `org_id`), so Slack's button dead-ends
      at "Missing code or state" and writes no integration row — after which
      `/quirna` fails with Slack's generic "the app did not respond".
      Confirmed 2026-09-12. The same link repairs a workspace registered by
      hand through `POST /v1/admin/slack-integrations`, whose stale
      `signing_secret` makes every signature check 401
- [x] **Connecting Slack is self-serve since 2026-09-13** — ZUR-38. An org
      Admin issues their own install link from the Console (Settings → Slack →
      "Connect Slack", `POST /v1/dashboard/slack/install-link`, `org_id` taken
      from the session). The operator endpoint stays for support and for
      seeding the canvas org
- [ ] **Slack app icon still the grey placeholder** — the Quirna mark already
      lives at `apps/mobile/assets/store/icon-512.png` (same figure as
      `apps/site/public/favicon.svg`, ADR-0024). Upload it by hand: see
      [`docs/slack-app-icon.md`](./slack-app-icon.md). ZUR-39. Site / Console /
      mobile launcher assets are already on this mark; the Expo leftover under
      `apps/mobile/assets/expo.icon` is ZUR-49, not this checkbox

## 6. Reliability gaps found in the code

- [x] **Webhook delivery has no retry.** Done 2026-09-10: `deliverCallback`
      retries with backoff (30s, 2m, 10m, 30m, 1h, 2h — 7 attempts over
      ~3h45m) driven by the 10s poll loop, same `event_id` on every attempt,
      10s per-attempt timeout. Migration `013_callback_retry`. See
      `docs/approval-flow.md` "Delivery and retries"
- [x] **Nothing surfaced when an org was being throttled.** Done 2026-09-16
      (ZUR-10): `rate-limit.ts` writes one `rate_limited` warn line per window
      with the bucket, the limit and `org_id` where the caller has one. A log
      line and not a feature, per ADR-0018 — no dashboard and no alerting
      vendor before GTM, and nothing is shown to the Organization

## 7. Legal & billing

- [x] Terms of Service — `quirna.com/terms` (`apps/site/public/terms.html`),
      ADR-0019. Names no person and no jurisdiction until there is an entity
- [x] Privacy Policy — `quirna.com/privacy`, linked from the site footer, the
      phone's Settings and the Console's signup step. Update it in the same PR
      whenever collected data, processors or retention change
- [ ] Lawyer review of both pages, plus provider identity and governing law,
      before incorporating or opening public signup (ADR-0019)
- [x] **Pricing is decided and public** — Free (3 Approvers, 2 Kind
      Policies, 100 requests / rolling 30d) and Team (USD 18 per Approver
      per month, unlimited, signed export). Ladder lives in
      `apps/api/src/plans.ts`; rationale in
      [`docs/adr/0009-monetizacion-y-cuenta-apple.md`](./adr/0009-monetizacion-y-cuenta-apple.md).
      Public pricing is required by self-serve
      ([ADR-0013](./adr/0013-gtm-self-serve-sin-icp.md)), which reverses
      ADR-0005's "no pricing público"
- [x] **How billing will work is decided** — charged on the web Console via
      **Polar** as merchant of record, never via Apple IAP. `orgs` already
      carries `polar_customer_id` / `polar_subscription_id`. Polar is the
      only candidate whose Argentina payout is confirmed in official docs
      (Stripe Connect *Express*); Paddle and Lemon Squeezy are not. Ver
      ADR-0009, "Cobro"
- [x] Wire the Polar checkout + billing webhook — ZUR-29, `apps/api/src/billing.ts`.
      Console → Billing → "Upgrade to Team" opens Polar's checkout with one
      seat per approver; `POST /v1/billing/polar/webhook` moves the org on
      the ladder; approver changes push the seat count to the subscription.
      Tested end to end **in the Polar sandbox only** (2026-09-17, local API
      behind ngrok): checkout, purchase, webhook, org on Team, seat sync,
      customer portal. Nothing has run against production Polar yet
- [x] Create the Team product in the **production** Polar org, the same as
      the sandbox one: recurring monthly, seat-based "Fixed price per seat"
      USD 18, visibility **Private**, no free trial, USD only. Done — the
      production purchase of 2026-09-19 went through it
- [x] **Production Polar env** in Coolify: `QUIRNA_POLAR_ACCESS_TOKEN`,
      `QUIRNA_POLAR_PRODUCT_ID`, `QUIRNA_POLAR_WEBHOOK_SECRET` and
      `QUIRNA_POLAR_SERVER=production` (it defaults to sandbox). The token and
      product come from the **production** Polar org, not the sandbox one.
      Token scopes: `checkouts:write`, `products:read`, `subscriptions:read`,
      `subscriptions:write`, `customers:read`, `customers:write`,
      `members:read` (the portal needs a member for seat-based customers),
      `customer_sessions:write`. Expiration: none (recommended) — a token that expires
      breaks checkout, seat sync and the portal with nothing but a log line
      (ADR-0027 §3). All four are **runtime** variables: leave "Build
      Variable" unticked, press Save, then Redeploy. 2026-09-19: a redeploy
      came up with no `QUIRNA_POLAR_*` in the container at all — check with
      `curl -X POST https://api.quirna.com/v1/billing/polar/webhook`:
      503 means the secret never reached the app, 401 means it did.
      Resolved: that probe returns **401** as of 2026-09-20, and the seat
      sync ran against the production subscription, so the token carries
      `subscriptions:write` as well
- [x] Register the webhook in Polar (Settings → Webhooks):
      `https://api.quirna.com/v1/billing/polar/webhook`, format Raw, API
      version 2026-04. Events: tick the **Subscription** group only (all
      eleven `subscription.*`); the handler ignores every other type, and
      checkout, customer, order and member events add nothing it uses. Sandbox: done 2026-09-17 against
      an ngrok URL for the local run — that endpoint dies with the tunnel, and
      production needs its own endpoint and secret. Production: done — the
      2026-09-19 purchase moved the org onto Team, which only the webhook does
- [x] Check Polar's default proration setting (Settings → Billing): it is
      what applies when an approver is added mid-month. Checked 2026-09-20
- [x] Polar customer portal (Settings → Customer portal): **off** for
      "Enable subscription unit changes" (the seat count), "Enable
      subscription plan changes" and "Enable subscription pausing"; also off
      for "Enable subscription seat management" (assigning seats to people,
      which Quirna doesn't use; it changes no charge). Polar renamed these
      after 2026-09-17; they were Update seats, Update plan and Pause. Seats follow the
      approver count and Quirna pushes them; a customer changing them in the
      portal gets undone by the next seat sync (a charge and a credit for
      nothing). Found in the sandbox run 2026-09-17. Done in production
      2026-09-19. Needed in both the
      sandbox and the production org
- [x] Smoke test the production flow **and** the first real purchase, done as
      one run on 2026-09-19 with the **95%** `QUIRNATEST` code and a real card
      (`org_668235e7…`, USD 0.90, three `subscription.*` webhooks all 200).
      Better than the 100% code planned here: 95% still charges ~$0.90, so it
      proves the card charge and the statement descriptor, which a free
      checkout cannot. Checkout, webhook, org on Team, seat sync and portal all
      exercised against production
- [x] First real purchase in production: the personal legal name appears on
      none of the invoice, the card statement, the checkout or the portal
      (ZUR-28 item 4) — confirmed on the purchase above, this time against an
      org that **has** been through KYC, which is what the sandbox run could
      not prove
- [ ] **Cancel the 2026-09-19 test subscription** (`org_668235e7…`, renewing
      2026-10-19) and clean up the org it put on Team. `QUIRNATEST` is 95%
      off, not 100%: if the discount's duration is
      *once*, the next renewal charges the full USD 18 to a personal card; if
      it is *forever*, production keeps an org sitting on Team that never pays.
      Cancel with `cancel_at_period_end` (the same `subscriptions:write` path
      the deletion flow uses, ZUR-63), and check which duration the code has
      while you are in there
- [ ] Set `QUIRNA_OPERATOR_NOTIFY_TO` in Coolify. Without it the fair-use
      notice (ADR-0009) falls back to `QUIRNA_WAITLIST_NOTIFY_TO` and lands
      among the waitlist signups. That notice is the only instrument for the
      pricing review, so it needs an inbox that gets read
- [x] Site has to show the price. Done: `apps/site/public/index.html` has a
      Pricing section ("$18 per approver / month", free tier beside it) and a
      nav link to it. The "no pricing copy at all" note was from 2026-09-12
      and went stale; checked again 2026-09-19
- [ ] The `QUIRNATEST` discount (95%, Team only) cannot be deleted or edited
      in Polar once it has been redeemed, and the production smoke test
      redeemed it. Two of its three redemptions are still open. Low risk — the code is private and the product is Private —
      but if Polar ever offers Archive on it, use that. Don't reuse the code
- [ ] Monotributo: resolve the alta **before the first payout withdrawal**,
      not before opening checkout (decided 2026-09-18). Polar is the merchant
      of record and holds the balance, so a customer can pay before the alta
      exists; the USD only reach us when a payout is withdrawn. Confirm the
      exact moment with the accountant (ADR-0009, Consequences)
- [ ] Hard rule for `apps/mobile` once billing exists: no prices, no
      subscribe button, no link to checkout in the iOS app — login only.
      Breaking this is an App Review rejection
- [x] Entitlement is server-side on the Organization (`plan`,
      `plan_status`, limits) and checked in `apps/api` via
      `apps/api/src/plans.ts` — never an `isPro` check in the mobile UI or
      the Console

## 8. Observability

Decided in ADR-0018: no observability vendor before GTM.

- [x] Structured logging beyond the audit table — `apps/api/src/log.ts`: JSON
      lines on stdout (Coolify → api → Logs), one `http.request` line per
      request with `request_id`, unexpected throws logged with stack. `audit()`
      stays the business record, not the debugging log.
- [ ] No error tracking (vendor) in `apps/api` or `apps/mobile` — deferred to
      GTM. API errors are in the logs; mobile crashes are not visible yet.
- [x] **Container-level healthcheck on the API** — `apps/api/Dockerfile` has a
      `HEALTHCHECK` hitting `/health` every 30s. This is the gap
      `restart: unless-stopped` never covered: the restart policy only reacts
      to the process *exiting*, so a process that is alive but wedged (event
      loop blocked, volume gone so SQLite is unreadable) kept its container
      "running" forever and nothing noticed.

      Panel debt (ADR-0011) — **checked 2026-09-17, no override**: Coolify's
      healthcheck settings can shadow the Dockerfile's, but on `quirna-api`
      they don't. `docker inspect` reports exactly the image's `HEALTHCHECK`
      (30s interval, 5s timeout, 15s start period, 3 retries) and the
      container reports `healthy`. Re-check if anyone edits Configuration →
      Healthcheck in the panel.
- [x] **Graceful shutdown** — `apps/api/src/lifecycle.ts`. SIGTERM (a Coolify
      redeploy) and an uncaught throw both used to be an instant
      `process.exit`, dropping in-flight sockets: a caller waiting on
      `POST /v1/approvals` got a dead connection instead of a request id, and
      the retry it then made could ask a second human to approve the same
      action. Now both stop accepting connections, give in-flight requests 5s,
      then exit — 0 for a signal, 1 for a crash.

      `lifecycle.test.ts` also pins the invariant that no tenant request can
      end in a process exit, by failing if any module outside the lifecycle
      layer schedules a timer (the only way request-shaped code could reach
      `uncaughtException`, since `app.ts` catches handler throws and a `void`
      rejection lands on `unhandledRejection`, which logs and keeps serving).
- [x] **The boot log says where the signing key came from** —
      `api.signing_key` with `kid` and `source` (`env` / `database` /
      `generated`). Answering "is the signing secret pinned in the
      environment, or does it live only in SQLite?" previously meant inferring
      it from the `kid` format in JWKS, and the distinction decides what
      losing the disk costs (see §2's off-site item, and ADR-0016).
- [ ] **Planned:** UptimeRobot (free) keyword check on `/health` + host disk
      alert via Resend — allowed by the ADR-0018 amendment of 2026-10-23;
      setup in `docs/vps-setup-playbook.md` §14. Tick when it has alerted once.
- [ ] No *external* uptime monitoring on the API — deferred to GTM. The
      container healthcheck above restarts a wedged process, but nothing tells
      a human the API is down, and nothing at all watches `quirna-dashboard`
      or `quirna-site` (neither serves a `/health` route yet).

## 8b. `@quirna/mcp` 0.1.3 (held for healthy API)

Version is already bumped on `main`; npm still serves 0.1.2. **Do not publish
while `api.quirna.com` is 503.** Full steps:
[`docs/mcp-publish-0.1.3.md`](./mcp-publish-0.1.3.md) (ADR-0030
`workflow_dispatch` on `.github/workflows/mcp.yml`).

- [ ] Publish `@quirna/mcp@0.1.3` via the MCP workflow once `/health` is 200
- [ ] Confirm `npm view @quirna/mcp version` → `0.1.3` and MCP Registry listing

## 9. Pre-divulgación smoke test (do this last, end to end, against prod)

Before this, walk [dogfood-readiness.md](dogfood-readiness.md).

- [ ] Sign up a fresh org on the real domain
- [ ] Register a System, get a real API key
- [ ] Create an approval via the SDK/CLI against the deployed API
- [ ] Receive the push on a real device (not Expo Go / simulator)
- [ ] Approve with biometrics, confirm the webhook actually lands
- [ ] Confirm Slack flow end-to-end against the prod Slack app —
      `scripts/slack-prod-verify.sh` walks it (ZUR-35)
- [ ] Confirm Google sign-in works for an external (non-test) Google account
