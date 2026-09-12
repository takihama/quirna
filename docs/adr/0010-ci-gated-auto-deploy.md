# ADR-0010: Auto-deploy gated by CI, not Coolify's raw push webhook

## Status

accepted for the CI gate (`typecheck` + `test` + `build` before deploy);
**the deploy trigger described here is superseded by ADR-0011** — CI no
longer calls Coolify's API at all, it fast-forwards a `production` branch
that Coolify tracks with its native "Deploy on push".

## Context

Every deploy to the VPS (ADR-0007) was manual: someone had to open the
Coolify panel and click "Redeploy" on `api`, `dashboard`, or `site` after
merging to `main`. That's the step that got missed after the
`console.quirna.com` `NetworkError` fix (PR #29) — the code was merged, but
nothing shipped it. Coolify itself already supports "deploy on git push" out
of the box, but wiring that toggle directly bypasses this repo's CI
(`.github/workflows/ci.yml`): a push straight to `main`, or a merge that
somehow skipped required checks, would deploy untested code.

`typecheck` and `test` alone don't cover everything a deploy depends on: both
run against source directly and never exercise the three `Dockerfile`s that
Coolify actually builds — a broken `COPY` path or an install-time failure
inside the image would pass CI clean and only surface once Coolify tries to
build it for real, mid-deploy.

## Decision

**Three independent CI jobs — `typecheck`, `test`, `build` (each `docker
build`s one of the three Dockerfiles, no push/registry needed) — with a
`deploy` job gated on all three via `needs: [typecheck, test, build]`,
running only on `push` to `main`.** They run in parallel; `needs` only
requires all three to succeed, not any particular order among them. `deploy`
POSTs to Coolify's **deploy-by-uuid API** (`POST {COOLIFY_URL}/api/v1/deploy?uuid=…`)
for each app, authenticated with `Authorization: Bearer <token>`.

- The token comes from Coolify's own `Keys & Tokens` → `API tokens`, stored
  as the single GitHub Actions secret `COOLIFY_API_TOKEN` (shared across all
  three apps — the uuid in the query string picks which one deploys). An
  earlier version of this job assumed the per-app "Webhooks" tab URL was
  self-contained (uuid = auth) and called it with no `Authorization` header
  at all — that gets a 403, since Coolify's deploy API requires the bearer
  token regardless of the uuid.
- `COOLIFY_URL` and the three app UUIDs aren't secret (bare identifiers, not
  credentials), so they're GitHub Actions repo **Variables**
  (`COOLIFY_URL`, `COOLIFY_UUID_API`, `COOLIFY_UUID_DASHBOARD`,
  `COOLIFY_UUID_SITE`), not Secrets — `vars` is allowed inside `if:`
  conditions; `secrets` is not (GitHub Actions rejects
  `if: secrets.X != ''` at parse time with `Unrecognized named-value:
  'secrets'`, hit and fixed post-merge — the token is only ever read via
  `env:`, never referenced directly in an `if:`).
- `deploy` is a **matrix job** (`strategy.matrix.app: [API, DASHBOARD,
  SITE]`, `fail-fast: false`) rather than three steps in one job — GitHub
  renders each matrix entry as its own row in the Actions UI ("Deploy
  (API)", "Deploy (DASHBOARD)", "Deploy (SITE)") with its own log and its
  own pass/fail, and one app's failed deploy no longer hides or cancels the
  other two. `vars[format('COOLIFY_UUID_{0}', matrix.app)]` looks up the
  right variable per matrix row by name; that step no-ops (not fails) if
  the corresponding uuid variable is unset — adding or removing an app from
  auto-deploy is a variables change, not a workflow edit.
- `curl` uses `--fail-with-body` (not just `-f`): on a non-2xx response the
  body — Coolify's actual error message — still prints to the job's log
  instead of being swallowed, which is what hid the real cause of the first
  403 (only the bare status code showed up).
- Coolify's own "Automatic Deployment" toggle (its native push-triggered
  webhook) should stay **off** for these three apps now that CI triggers the
  same deploy webhook — leaving both on would double-deploy on every push
  (harmless but noisy) and defeats the point of gating on tests.
- `needs: [typecheck, test, build]` means a failing test, type error, or
  broken Docker image blocks deploy the same way `typecheck`/`test` already
  block a PR merge; this is the actual safety property being bought, not
  just "less clicking."
- The `build` job costs real CI minutes (three `docker build`s, no layer
  cache across runs today) — acceptable at this repo's size; worth revisiting
  with a registry-backed cache (e.g. `docker/build-push-action` with GHA
  cache) if it gets slow.

## Consequences

- One click (well, zero) fewer per merge to `main` — the recurring
  "did we actually redeploy?" question this ADR exists because of goes away.
- Deploy latency is now however long `typecheck` + `test` take (seconds,
  per current CI times), not a manual step someone might forget or delay.
- Coolify's webhook call is fire-and-forget from GitHub Actions' side: the
  job succeeds once Coolify *accepts* the deploy request, not once the new
  container is actually serving traffic. A deploy that fails inside Coolify
  (build error, bad env var) still shows green in GitHub — Coolify's own
  deployment log/notifications remain the source of truth for that.
- No new infra: reuses the exact Coolify webhooks feature ADR-0007 already
  named ("deploy por git push"), just fired from CI instead of from GitHub's
  raw push event.

## Rollout

- 2026-09-12: PR #31 merged — the `build`/`deploy` jobs are live on `main`.
- 2026-09-12: Coolify's "Auto deploy" switched from "Deploy on push
  (webhooks)" to **"Manual deployments only"** on the dashboard app, so CI's
  `deploy` job is its only trigger going forward.
- 2026-09-12: the original webhook-URL design 403'd in practice (Coolify's
  deploy API needs a bearer token regardless of uuid) — replaced with the
  `COOLIFY_API_TOKEN` secret + `COOLIFY_URL`/`COOLIFY_UUID_*` variables
  design described above.
- 2026-09-12 (PR #33): split the single `deploy` job's three steps into a
  matrix job (one row per app, `--fail-with-body` on the curl) for
  per-app logs and independent pass/fail in the Actions UI.
- 2026-09-12: with per-app logs actually visible, the *real* cause of the
  403 turned out to be different from what the previous entry assumed —
  `coolify.quirna.com` sits behind Cloudflare, and Cloudflare's own
  Security Level was challenging the request with a JS "Just a moment…"
  interstitial before it ever reached Coolify (curl can't solve a JS
  challenge, so it always 403s). Fixed with a Cloudflare WAF custom rule
  that skips Security Level only for `POST /api/v1/deploy` requests
  carrying a secret `X-Deploy-Bypass` header — narrower than disabling
  Cloudflare protection for the whole panel or the whole path, and still
  gated by a secret Cloudflare itself checks before Coolify's Bearer token
  is ever evaluated. New GitHub secret: `CLOUDFLARE_DEPLOY_BYPASS`.
- Still pending: flip the "Manual deployments only" toggle on `api` and
  `site` (already done for `dashboard`), and set `COOLIFY_API_TOKEN`
  (secret) plus `COOLIFY_URL`/`COOLIFY_UUID_API`/`COOLIFY_UUID_DASHBOARD`/
  `COOLIFY_UUID_SITE` (repo variables) in GitHub. A missing uuid variable
  just no-ops that app's deploy step. Verify end-to-end with one real push
  to `main` once set, checking Coolify's own deployment log rather than
  just the green GitHub Actions check (see Consequences above).
- 2026-09-12, later: the WAF rule above did **not** fix it either. Security
  Level was never the blocker — Bot Fight Mode was, and on the Free plan it
  can't be skipped by custom rules at all (ZUR-33). Rather than keep
  poking holes in the panel's protection, the trigger was redesigned:
  see ADR-0011. The `COOLIFY_API_TOKEN`/`CLOUDFLARE_DEPLOY_BYPASS`
  secrets, the `COOLIFY_URL`/`COOLIFY_UUID_*` variables, and the WAF rule
  are all removed under that ADR.
