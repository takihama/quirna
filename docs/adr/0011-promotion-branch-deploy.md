# ADR-0011: Deploy via a `production` promotion branch, not by calling Coolify from CI

## Status

accepted — supersedes the *trigger* part of ADR-0010 (the CI gate itself —
`typecheck` + `test` + `build` before anything ships — stays as decided there);
amended by ADR-0023, which moves `production` from a job in `ci.yml` to a
manual `workflow_dispatch` in `deploy.yml`. Everything below still holds
except *when* the promotion happens.

## Context

ADR-0010 had CI trigger deploys by POSTing to Coolify's deploy API from a
GitHub-hosted runner. That never worked in production (ZUR-33):
`coolify.quirna.com` is behind Cloudflare with **Bot Fight Mode** on, which
challenges `curl` with a JS interstitial before the request reaches Coolify.
On the Free plan Bot Fight Mode cannot be skipped with WAF custom rules, so
the `X-Deploy-Bypass` rule recorded in ADR-0010's rollout did not actually
fix anything.

Every workaround considered widened the attack surface of the admin panel in
exchange for a deploy trigger:

- DNS-only for `coolify.quirna.com`: strips Cloudflare protection from the
  panel entirely.
- Disable Bot Fight Mode zone-wide: also loosens `api.quirna.com` and
  `quirna.com`.
- Self-hosted GitHub Actions runner on the VPS: inverts the trust
  direction — CI credentials and arbitrary workflow execution (typically
  with Docker access, i.e. root-equivalent) living on the production box,
  plus one more daemon to maintain.
- Cloudflare Access service tokens from CI: unverified against Bot Fight
  Mode, and still a standing credential in GitHub that reaches the panel.

Meanwhile one inbound path to Coolify already exists, is authenticated, and
was verified working: the **GitHub App webhook** (HMAC-signed by GitHub,
allowed through Cloudflare Access by the path-scoped Bypass app on
`coolify.quirna.com/webhooks/source/github`, 4/4 deliveries confirmed in
`docs/vps-setup-playbook.md` with Bot Fight Mode already on). Coolify's
native "Deploy on push" uses it. The only problem with turning it on for
`main` was that it bypasses CI.

## Decision

**The branch is the contract.** Three parts:

1. **`production` branch, moved only by CI.** The `promote` job in
   `.github/workflows/ci.yml` runs on `push` to `main`, `needs`
   `[typecheck, test, build]`, and does a plain (non-force) `git push origin
   HEAD:refs/heads/production` with the workflow's own `GITHUB_TOKEN`
   (`permissions: contents: write` on that job only). Nothing else writes
   `production`.
2. **Coolify tracks `production`, "Deploy on push" on.** The three apps
   (`api`, `dashboard`, `site`) are switched from branch `main` to
   `production` and their Auto Deploy set back to "Deploy on push
   (webhooks)". The webhook arrives from GitHub, not from CI.
3. **CI holds no credential into production.** `COOLIFY_API_TOKEN`,
   `CLOUDFLARE_DEPLOY_BYPASS` (secrets) and `COOLIFY_URL`,
   `COOLIFY_UUID_*` (variables) are deleted from the repo. The Cloudflare
   WAF custom rule that skipped Security Level for `POST /api/v1/deploy`
   is deleted. The Coolify API token minted for CI is revoked in Coolify.

Direction of trust after this: GitHub → Coolify (signed webhook, already
allowed), never CI → VPS. Production pulls; nothing pushes into it.

Why this rather than a puller on the VPS (systemd timer polling
`production` and calling Coolify on `localhost`): the puller is the
fallback if the webhook were ever blocked, but the webhook is already
proven, needs zero new pieces, and has no polling latency. Tailscale
between the runner and the VPS was the other clean option; rejected for
now because it adds a third-party control plane and a daemon for a need
(CI reaching the VPS) that doesn't exist yet.

## Consequences

- The gate does not depend on protecting `main` (this repo is private on
  GitHub Free, so branch protection is unavailable). Only a green run of
  the full CI moves `production`, whatever lands on `main`.
- `production` is the exact record of what is deployed. Rollback = point
  `production` at an older commit (Coolify's own rollback also works).
  A manual move to a commit off `main` makes the next promotion fail as
  non-fast-forward instead of silently overwriting it — that is intended.
- GitHub Actions shows "Promote to production" green when the push
  succeeded, not when the containers are serving traffic. Same as ADR-0010:
  Coolify's deployment log/notifications remain the source of truth for
  the deploy itself.
- Pushes made with `GITHUB_TOKEN` don't trigger other workflows, so the
  `production` push cannot re-enter CI. They do fire GitHub App webhooks,
  which is what Coolify listens to.
- The `build` job's cost (three `docker build`s per push) is unchanged;
  still the price of catching a broken Dockerfile before it reaches Coolify.
- **Separate, and more urgent than any of this**: the origin IP is still
  directly reachable on 443, bypassing Cloudflare Access entirely
  (`docs/production-launch-todo.md` §1, open since 2026-09-10). Restricting
  the UpCloud firewall to Cloudflare's published IP ranges is tracked there
  and is not solved by this ADR.

## Rollout

- 2026-09-12: workflow changed (`deploy` matrix job → `promote`), GitHub
  secrets/variables deleted. Pending in the panels (no API credentials for
  either are kept locally, by design): switch the three Coolify apps to
  branch `production` + "Deploy on push", revoke the CI API token in
  Coolify, delete the `X-Deploy-Bypass` WAF rule in Cloudflare. Then verify
  with one merge to `main`: `production` moves, GitHub App → Recent
  Deliveries shows a 2xx to Coolify, Coolify's deployment log shows the
  three redeploys.
