# ADR-0010: Auto-deploy gated by CI, not Coolify's raw push webhook

## Status

accepted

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
POSTs to each app's Coolify **Deploy Webhook** (Application → Webhooks in
the Coolify UI — the URL already embeds its own auth, no separate token
needed).

- One `curl` step per app (`api`, `dashboard`, `site`), each reading its own
  GitHub Actions secret (`COOLIFY_DEPLOY_WEBHOOK_API`,
  `COOLIFY_DEPLOY_WEBHOOK_DASHBOARD`, `COOLIFY_DEPLOY_WEBHOOK_SITE`) and
  skipped (not failed) if that secret is unset — adding or removing an app
  from auto-deploy is a secrets change, not a workflow edit.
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
- Still pending: flip the same toggle on `api` and `site`, and set the three
  `COOLIFY_DEPLOY_WEBHOOK_*` secrets in GitHub (Settings → Secrets and
  variables → Actions) — until those secrets exist, `deploy`'s per-app steps
  no-op (skipped, not failed). Verify end-to-end with one real push to
  `main` once set, checking Coolify's own deployment log rather than just
  the green GitHub Actions check (see Consequences above).
