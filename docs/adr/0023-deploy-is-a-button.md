# ADR-0023: Deploying is a button, not a side effect of merging

## Status

accepted — amends ADR-0011. The promotion branch, the direction of trust and
the CI gate all stay exactly as decided there; only what *moves* `production`
changes, from "every green run on main" to "a person pressing Run workflow".

## Context

ADR-0011 made `main` the deploy trigger: the `promote` job ran on every push
to `main`, and once `typecheck`/`test`/`build` were green it fast-forwarded
`production`, which Coolify redeploys from. In practice that means **merging a
PR is deploying to production**, with the merge button as the only moment of
human intent — and that button is pressed in a review context, thinking about
whether the code is right, not about whether right now is a good time for the
API to restart.

Two things made the cost visible. The SDK release (ADR-0020, PR #47)
deliberately went the other way: pushes to `main` only sync the public mirror,
and publishing to npm is a separate `workflow_dispatch`, because an npm publish
is irreversible. And prod is no longer empty — there are real orgs and the
first outside users are close (`docs/production-launch-todo.md`), so a restart
has someone on the other side of it.

There was no incident. This is a change of criterion, made before one.

## Decision

**`ci.yml` verifies. `deploy.yml` deploys. A person connects them.**

- The `promote` job is removed from `ci.yml`. CI is back to being only
  typecheck, test and build — on PRs and on `main`, unchanged otherwise.
- A new `.github/workflows/deploy.yml` has `workflow_dispatch` as its only
  trigger. Dispatched from `main`, it fast-forwards `production` to that
  commit. Everything downstream is untouched: Coolify still tracks
  `production` with "Deploy on push", still learns about it through the
  GitHub App webhook, and CI still holds no credential into production.

### The gate is now checked, not structural

ADR-0010's rule — nothing ships that isn't green — was previously enforced by
a `needs: [typecheck, test, build]` edge inside the same run. A separate
workflow cannot have that edge, so `deploy.yml` asks the API instead: the CI
run for *this exact SHA*, on `main`, with `event=push`, must be `completed`
and `success`. Dispatching a commit whose CI is still running, or that never
landed on `main`, refuses with a message saying which.

The alternative was to re-run typecheck/test/build inside `deploy.yml`. That
is three `docker build`s — about fifteen minutes to revalidate a commit
already validated, on every deploy. Rejected: it would make the button
expensive enough to batch deploys, which is the habit this ADR is trying to
avoid.

Every failure mode of the query fails closed. A renamed or deleted `ci.yml`
makes `gh api` exit non-zero and the job stops before the push; there is no
path where an unverifiable commit gets promoted.

## Consequences

- **Production can lag `main`, and that is now a state someone has to notice.**
  Before, the two were never more than a CI run apart. `git log
  origin/production..origin/main` is the answer, and the Deploy run summary
  names the commit that shipped. Nothing polls for drift and nothing alerts on
  it; if that turns out to bite, a scheduled check comparing the two refs is
  the cheap fix.
- **Deploys become plural.** Three PRs merged in an afternoon are one deploy
  of three commits, not three deploys. Smaller blast radius per press, bigger
  diff per press — the usual trade. The step summary prints the subject of the
  promoted commit only, so what actually shipped is read from the compare, not
  from the run.
- Rollback is unchanged: point `production` at an older commit, or use
  Coolify's own rollback. A `production` moved off `main` still makes the next
  promotion fail as non-fast-forward rather than overwrite it.
- Green on "Deploy" still means the push succeeded, not that containers are
  serving traffic. Coolify's deployment log remains the source of truth.
- No panel work. Coolify and Cloudflare see exactly what they saw before: a
  push to `production` from `GITHUB_TOKEN`.
- Symmetric with the SDK: both irreversible-ish acts — shipping to prod,
  publishing to npm — are now a deliberate `workflow_dispatch`, and neither
  happens because a merge happened.

## How to deploy

1. Merge to `main`, wait for CI to go green there.
2. Actions → **Deploy** → Run workflow, branch `main`.
3. Watch Coolify's deployment log for the three apps.
