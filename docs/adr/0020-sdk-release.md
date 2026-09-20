# ADR-0020: Releasing @quirna/sdk with one button

- Status: accepted
- Date: 2026-09-14
- Extends: ADR-0012 (publishing and the public mirror)
- Issues: ZUR-34 (publish to npm), ZUR-37 (sync to the mirror)

## Context

ADR-0012 made `@quirna/sdk` publishable but left the release manual: copy
`packages/sdk` into `quirna/quirna-node` by hand, then `npm publish` from a
laptop. That laptop's npm token had expired, and the mirror was already one
feature behind (`verifyExport` never reached it).

Two constraints shape where publishing can happen:

- npm checks that the publishing workflow's repository equals `repository.url`
  in `package.json`, both for trusted publishing (OIDC) and for provenance.
  That URL is the public mirror, so a publish from the private monorepo would
  be rejected.
- Provenance is not generated for private repositories at all.

## Decision

**The monorepo syncs and tags; the mirror publishes.**

- `.github/workflows/sdk.yml` (monorepo) copies the directory into
  `quirna/quirna-node` as a snapshot commit `sync: packages/sdk@<sha>`. Never
  `git subtree split`: the monorepo's history carries internal references.
  (Originally this also ran on every push to `main` touching `packages/sdk/**`
  — see the amendment below.)
- The same workflow, run manually (`workflow_dispatch`), is the release button.
  After syncing it tags the mirror `v<version>`. It refuses first if that
  version is already on npm, or if it is run from a branch other than `main`.
- `packages/sdk/.github/workflows/publish.yml` lives in the monorepo, is inert
  there (GitHub only reads the root `.github`), and becomes the mirror's
  workflow through the sync. On a `v*` tag it checks that the tag matches
  `package.json` and publishes with `--provenance`.
- The monorepo pushes to the mirror with a **deploy key** (secret
  `QUIRNA_NODE_DEPLOY_KEY`, write access on that repo only), not a personal
  token. It doesn't expire, it can't reach any other repo, and unlike
  `GITHUB_TOKEN` its pushes do trigger the mirror's workflows.
- npm auth is **trusted publishing**: no long-lived npm token anywhere. npm
  only lets you configure a trusted publisher on a package that already exists,
  so something has to create the package first. See the correction below for
  what that something actually was.

### Correction (2026-09-20): the bootstrap was a hand-published placeholder

This ADR used to say the first release ran on "a short-lived `NPM_TOKEN` secret
on the mirror, deleted once trusted publishing is configured". That is not what
happened here, and it cannot happen now. The registry records it:

```
@quirna/sdk@0.0.0  →  takihama <danielcalderonuns@gmail.com>   (no provenance)
@quirna/sdk@0.1.0  →  GitHub Actions <npm-oidc-no-reply@…>     (provenance)
```

`0.0.0` was published **by hand, from a laptop**, purely so the name would
exist. Trusted publishing was configured on it, and every version since has
come from CI over OIDC. No token ever published this package.

Writing it down matters because `@quirna/mcp` repeated the wrong version of the
story: its wizard asked for a token, and the token failed with `EOTP`. npm has
restricted tokens from bypassing 2FA for publishing, and a CI runner cannot
answer an OTP prompt — so the token path is not merely unnecessary, it is
closed. The bootstrap for any new package in this scope is: publish a `0.0.0`
placeholder by hand, configure the trusted publisher (ticking **Allow
`npm publish`**, or it may only stage), and never create a token at all.

**One release check, run on both sides.** `packages/sdk/scripts/release-check.sh`
runs the tests, builds, packs the tarball, installs it into a bare Node project,
imports it, and typechecks it with `moduleResolution: nodenext`. The monorepo
runs it before tagging, the mirror before publishing. It also requires
`VERSION` in `src/index.ts` to equal `package.json`, because `VERSION` is sent
in the user-agent.

## Consequences

- Writing the check found a bug in 0.1.0 before it shipped. The emitted
  `dist/index.d.ts` imported `"./types"` with no extension, which `nodenext`
  can't resolve. A consumer got TS2834, or, with `skipLibCheck`, every wire
  type silently became `any`. ADR-0012's consumer pass didn't catch it. The
  fix isn't in `src/`: writing `"./types.js"` there would break Metro, which
  reads the source through the `react-native` condition. Instead,
  `scripts/fix-dts-extensions.ts` rewrites relative specifiers in `dist/*.d.ts`
  after `tsc`. The check has a `@ts-expect-error` line that fails if the types
  ever degrade to `any` again.
- Editing the mirror directly is pointless: the next sync overwrites it.
- A release is: bump `version` and `VERSION`, merge, press **Run workflow** on
  *SDK* in Actions. Publishing itself shows up in the mirror's Actions tab.
- One-time setup (first release only), outside the code:
  1. The `quirna` organization on npmjs.com (free for public packages).
  2. A granular npm token with publish rights, short expiry, as secret
     `NPM_TOKEN` on `quirna/quirna-node`.
  3. After the first publish: on npmjs.com, `@quirna/sdk` → Settings → Trusted
     publisher → GitHub Actions, `quirna` / `quirna-node` / `publish.yml`.
     Then delete the `NPM_TOKEN` secret and revoke the token.

## Amendment, 2026-09-17: the mirror moves only on a release

`sdk.yml` no longer runs on pushes to `main`. `workflow_dispatch` is its only
trigger, and the sync now happens as the first half of a release rather than
continuously.

The original reason for the automatic sync was that "the repo linked from npm
never lags behind the source". Inverted once it was running: what that
actually produces is a public repo showing **unreleased** code. Someone who
installs `@quirna/sdk@0.1.0`, follows the `repository` link and reads `main`
there is reading something that is not in the version they installed — a worse
failure than a mirror that is a release or two behind, because it looks
current. Now the mirror's `main` is always exactly the last published version,
and the tag next to it says which.

Two smaller things followed. Every merge touching `packages/sdk` was a red run
until `QUIRNA_NODE_DEPLOY_KEY` existed, for a sync nobody had asked for. And
the workflow had a conditional identity — job name, version check and tag step
all branching on `github.event_name` — which is gone: one trigger, one job
called Release, one meaning.

This matches ADR-0023 (deploying is a button, not a side effect of merging).
Both irreversible acts — shipping to prod, publishing to npm — are now a
deliberate dispatch, and pushing to `main` does neither.
