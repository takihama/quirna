# ADR-0007: Production hosting & infra

## Status

proposed — comparing alternatives on [ZUR-5](https://linear.app/takihama/issue/ZUR-5/prod-launch-hosting-and-infra), Daniel to decide

## Context

Nothing is deployed today (`docs/production-launch-todo.md` §1): no
`Dockerfile`, `fly.toml`, `railway.json`, `vercel.json`, or deploy doc
anywhere in the repo. Relevant facts about the app itself:

- `apps/api` is a Bun HTTP server (`bun run src/index.ts`), no web
  framework lock-in, reads/writes local SQLite at `data/quirna.sqlite`.
  It also mints/uses `QUIRNA_SIGNING_PRIVATE_JWK` for webhook signing —
  losing that file/env value breaks a signing identity customers may
  have pinned, so whatever holds it needs to survive redeploys.
- `apps/dashboard` is also `bun run src/index.ts` — a Bun server serving
  a small static/JS console (`apps/dashboard/public/app.js`), not a
  Next.js/Vite SPA. It needs a Bun (or Docker) runtime too, not a static
  host.
- `apps/mobile` talks to the API's public URL directly (`QUIRNA_PUBLIC_URL`),
  and Slack/webhook callbacks need a stable public HTTPS endpoint —
  today that's an ngrok tunnel.
- `quirna.com` is already bought and lives in **Cloudflare** DNS.
- This is a solo-founder deploy of a compliance/SOC2-flavored B2B
  product ([[checkpoint-gtm-strategy]] — buyers scrutinize reliability
  and data durability), but pre-revenue: cost and operational simplicity
  matter more than headroom for scale right now.
- SQLite-on-disk has no backup/durability story on ephemeral compute —
  this ADR treats "does the platform give SQLite a real home" as a
  first-class requirement, not an afterthought, because §2 of the launch
  TODO is the very next item blocked on this one.

### Decision drivers

1. **Bun runtime support** — needs to run `bun run src/index.ts` (or a
   Bun-based Docker image) natively, not just Node.
2. **Persistent storage for SQLite** (or a clean path to managed Postgres)
   — many PaaS wipe the filesystem on every deploy; this would silently
   eat the DB.
3. **Operational simplicity** — first production deploy ever for this
   stack; fewer moving parts and less YAML beats maximum flexibility.
4. **Cost at pre-revenue scale** — two small services, low traffic.
5. **Cloudflare DNS compatibility** — CNAME/A records only, no need to
   move DNS off Cloudflare.
6. **TLS** — prefer the platform handling certs; self-managed TLS is
   extra ops surface with no upside here.
7. **Story for going to Postgres later** — SQLite works today but the
   launch TODO already flags migrating before real customer data lands;
   the hosting choice shouldn't make that harder.

## Options considered

### A. Railway

- Deploys straight from GitHub, autodetects Bun or builds from a
  `Dockerfile`; both `apps/api` and `apps/dashboard` can be separate
  services in one project.
- Persistent **volumes** exist and survive redeploys — SQLite can live
  there as a bridge, or add a managed **Postgres** plugin in the same
  project (a few clicks, same private network) when it's time to
  migrate.
- Free TLS + custom domains; add a CNAME in Cloudflare (DNS-only, not
  proxied, or proxied with Cloudflare SSL mode set to Full) and it just
  works.
- Usage-based pricing (compute + a small platform fee); cheapest of the
  PaaS options at this traffic level, but least predictable if traffic
  spikes.
- Weakest multi-region/scaling story of the three PaaS options — a
  non-issue at current scale.

### B. Fly.io

- First-class Docker deploys (`fly launch` generates a `fly.toml` +
  Dockerfile scaffold); Bun runs fine in a Docker image.
- Persistent **volumes** attached to a Machine, same durability story as
  Railway for SQLite; also has a managed **Postgres** offering (itself a
  Fly app) if migrating.
- More explicit control (regions, machine sizes, private networking
  between the API and a future Postgres app) — useful later, but more
  concepts to learn for a first deploy (`fly.toml`, machines vs. apps,
  `flyctl` CLI).
- Free TLS via Fly's proxy; Cloudflare CNAME works the same way as
  above.
- Generally the cheapest at small scale (pay-per-machine, can scale to
  zero), but the extra CLI/config surface is real overhead for "never
  deployed anything this size before."

### C. Render

- Similar shape to Railway: GitHub-connected, Dockerfile or native
  runtime builds, managed Postgres add-on, free TLS + custom domains.
- Persistent disks exist but are pricier relative to Railway/Fly, and
  Render's free tier spins down idle services (cold starts) — fine for
  a dashboard, bad for an API that Slack/webhooks call back into
  unpredictably unless on a paid instance.
- Slightly more mature dashboard/UX than Railway for a first-timer, but
  no material advantage over Railway for this stack otherwise.

### D. Docker + VPS (Hetzner / DigitalOcean)

- Full control, cheapest raw compute, no platform lock-in.
- Everything else — TLS (Caddy/Let's Encrypt or Cloudflare-issued certs
  + a reverse proxy), zero-downtime deploys, backups, monitoring,
  firewall — is now Daniel's job to build and maintain solo. That's a
  meaningful ops burden to take on for a first production deploy, and
  every hour spent there is an hour not spent on product/GTM.
- Best option later if cost at scale or specific compliance/data-
  residency requirements demand it — not the right choice for launch.

### E. Vercel (dashboard only, ruled out)

- Vercel is built for Next.js/static/serverless-function apps. `apps/dashboard`
  is a persistent Bun server, not a static build — it doesn't fit
  Vercel's model without a rewrite. Not pursued.

## Recommendation

**Railway for both `apps/api` and `apps/dashboard`, SQLite on a Railway
volume at launch, with a planned move to Railway's managed Postgres
before real customer data lands (§2 of the launch TODO).**

Reasoning: this is a from-scratch first deploy, done solo, pre-revenue.
Railway and Fly.io both clear every hard requirement (Bun, persistent
storage, Cloudflare-compatible TLS+DNS, a real Postgres upgrade path),
so the deciding factor is time-to-first-deploy and ongoing cognitive
load — Railway's GitHub-connected, mostly-UI workflow gets both services
live fastest with the least new tooling to learn (`fly.toml`/`flyctl`
concepts add real setup time for no benefit at this traffic level).
Render is a close third with no real edge over Railway here, and the
free-tier cold-start behavior is a bad fit for a service Slack calls
back into. Docker+VPS is the right answer eventually if usage-based
pricing stops making sense or a customer requires it — not for launch.

If Daniel expects to outgrow Railway's simplicity soon (heavier
regional/scaling needs, wanting private networking to a future
Postgres app now rather than later), Fly.io is the solid runner-up and
the migration between the two is small (both are container-shaped).

## Not decided here

- Exact DNS records (`apps.quirna.com` → API, `console.quirna.com` →
  dashboard) and Cloudflare proxy mode — follow-up once the platform is
  picked.
- SQLite-volume vs. immediate Postgres migration — tracked separately
  in launch TODO §2; this ADR only confirms the chosen platform
  supports either path.
- Dockerfile contents for the API — separate checklist item once the
  platform is picked (Railway can build directly from a Bun buildpack
  without one, but a `Dockerfile` is still worth pinning for
  reproducibility).
