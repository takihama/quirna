# Publish `@quirna/mcp` 0.1.3

Runbook for the day `api.quirna.com` is healthy again. Version, changelog
heading, `server.json`, and `SERVER_VERSION` are already **0.1.3** on `main`.
npm still serves **0.1.2**. This file is the button-press order — not a second
bump.

Release path is [ADR-0030](./adr/0030-servidor-mcp.md): monorepo workflow
`.github/workflows/mcp.yml` (`workflow_dispatch` on `main` only) syncs the
mirror and tags; the mirror's `publish.yml` publishes to npm with provenance
and registers the package in the MCP Registry.

## Do not publish while the API is 503

`npx -y @quirna/mcp` (and every client that pins `@quirna/mcp`) talks to
`https://api.quirna.com` by default. Shipping 0.1.3 while the API returns 503
points new installs at a dead endpoint. Hold until the preconditions below
pass. The CHANGELOG `[0.1.3] — Unreleased` heading stays Unreleased until this
runbook finishes; do not invent a release date in advance.

## Preconditions (all required)

1. **`api.quirna.com` healthy** — `curl -fsS https://api.quirna.com/health`
   returns 200 with a body that says the API is up (not Coolify/proxy 503).
2. **`main` green** — the commit you will release from has passing CI on
   `takihama/quirna`.
3. **Version still unpublished** —
   `npm view @quirna/mcp version` is `0.1.2`, and
   `npm view @quirna/mcp@0.1.3 version` is 404.
4. **Versions still aligned on `main`** — `packages/mcp/package.json`,
   `packages/mcp/server.json` (`version` and `packages[0].version`), and
   `SERVER_VERSION` in `packages/mcp/src/server.ts` are all `0.1.3`.
5. **Deploy key present** — Actions secret `QUIRNA_MCP_DEPLOY_KEY` can push to
   `quirna/quirna-mcp`. If the sync step fails on SSH, fix the secret; do not
   publish by hand.

## Steps (when prod is healthy)

1. On a clean checkout of `main` at the release commit, run the release check
   locally (optional but recommended before pressing the button):

   ```bash
   bun install --frozen-lockfile
   packages/mcp/scripts/release-check.sh
   ```

   Needs `bun`, Node ≥ 20, and `npm` on `PATH`. It builds the way the mirror
   would (no monorepo lockfile), packs the tarball, typechecks the library
   surface, and handshakes `quirna-mcp` over stdio.

2. Open
   <https://github.com/takihama/quirna/actions/workflows/mcp.yml>
   → **Run workflow** → branch **`main`** → **Run workflow**.

   The job refuses any other ref, refuses if `0.1.3` is already on npm, runs
   `release-check.sh`, rsyncs `packages/mcp/` into `quirna/quirna-mcp`, and
   pushes tag `v0.1.3`. That tag triggers the mirror's publish workflow.

3. Watch the mirror publish:
   <https://github.com/quirna/quirna-mcp/actions>
   — the Publish run for tag `v0.1.3` must succeed (npm + MCP Registry).

4. Verify:

   ```bash
   npm view @quirna/mcp version          # → 0.1.3
   npm view @quirna/mcp@0.1.3 _npmUser   # → GitHub Actions <npm-oidc-…>
   ```

   Confirm `io.github.quirna/mcp` lists **0.1.3** in the
   [MCP Registry](https://registry.modelcontextprotocol.io).

5. Edit `packages/mcp/CHANGELOG.md`: change
   `## [0.1.3] — Unreleased` to `## [0.1.3] — YYYY-MM-DD` with the real
   publish day, open a tiny follow-up PR, merge. Do **not** date it before
   step 4 succeeds.

## Explicit non-steps

- Do **not** `npm publish` from a laptop.
- Do **not** retag `v0.1.3` if the mirror tag exists but npm does not — re-run
  the mirror Publish workflow instead (ADR-0030).
- Do **not** bump past 0.1.3 in this runbook; a new version needs its own
  bump PR first.

## Done when

- [ ] `npm view @quirna/mcp version` → `0.1.3`
- [ ] MCP Registry lists `io.github.quirna/mcp` at `0.1.3`
- [ ] CHANGELOG heading dated (follow-up PR)
- [ ] A dogfood client with `npx -y @quirna/mcp@0.1.3` can
      `request_approval` against healthy prod
