# ADR-0012: Publishing @quirna/sdk, and who owns the wire contract

## Status

accepted

## Context

`packages/sdk` has existed since the first webhook example, but it was
`"private": true` with `exports` pointing straight at `./src/index.ts`. That is
fine for a Bun monorepo and useless to anyone outside it: a customer could not
install it, and `bun add @quirna/sdk` would have failed even if they tried,
because the package depended on `@quirna/shared` via `workspace:*` — a package
that does not exist on any registry.

So the only integration path we could actually hand someone was "write your own
`fetch` calls", including hand-rolling Ed25519 signature verification for
callbacks. That is the part nobody should be writing themselves, and the part
where a subtle mistake means accepting forged decisions.

Separately: the client asked for `baseUrl` as a required option, and
`verifyCallback` took the API URL as a required third argument. Both forced a
caller to know and repeat our hostname before writing a single useful line.

## Decision

### The SDK owns the wire contract; shared re-exports it

`packages/sdk/src/types.ts` is now the single definition of every shape that
crosses the boundary between a caller's process and our API — `Approval`,
`CreateApprovalInput`, `WebhookBody`, `PolicySnapshot`, the tier/status
vocabularies, the webhook headers, `Jwk`. `@quirna/shared` re-exports all of it
and keeps defining only what never leaves our own systems: `OrgSettings`,
`UserRole`, `ApprovalSummary`, `ActivityItem`, `PolicyCondition`, the console's
policy-authoring helpers.

The alternative was to copy the types into the SDK at publish time and let the
two drift. They would have: the whole failure mode is a wire shape changing on
one side only, which no typechecker would catch because the two definitions
would live in different packages. Inverting the dependency (`shared` → `sdk`,
rather than `sdk` → `shared`) costs one line in a manifest and makes the drift
impossible instead of merely discouraged.

`Jwk` is spelled out field by field here rather than derived from
`webcrypto.JsonWebKey`, because a published package cannot assume its consumer
installed `@types/node`.

### Resolution: source in the repo, `dist/` for consumers

The published `exports` map points `types`/`default` at `dist/`, which only
exists after a build. Nothing inside this repo may depend on that build having
run, so:

- `bun` and `react-native` export conditions point at `./src/index.ts`, which
  is what the API, the examples, the tests and Metro resolve.
- Both tsconfigs (root and `apps/mobile`) map `@quirna/sdk` to the source via
  `paths`, because tsc follows the `types` condition and would otherwise demand
  a build before `bun run typecheck`.
- The tarball ships `src/` alongside `dist/`, so a published Bun or React
  Native consumer resolving the source condition actually finds the source.

`apps/mobile` needs the mapping because it imports `@quirna/shared`, which now
re-exports SDK values at runtime.

### Ergonomics

`apiKey` is a required option, passed explicitly. An earlier revision had the
client fall back to reading `QUIRNA_API_KEY` itself, so `new Quirna()` worked
with no arguments; that was rejected on review. Where a credential comes from
is the integrator's decision — a vault, a secrets manager, a platform binding —
and picking an environment variable name on their behalf makes the client's
behavior depend on ambient state they cannot see at the call site. Passing
`process.env.QUIRNA_API_KEY ?? ""` is one visible line, and the empty string it
yields when unset throws at construction rather than becoming a 401 later.

The base URL is the opposite case and keeps its fallback: it defaults to
`https://api.quirna.com` and reads `QUIRNA_BASE_URL` when set, which is what
lets a test suite target a local server without touching code. It is not a
credential. `verifyCallback`'s `jwksOrUrl`
is now optional and caches the key set per base URL, refetching only on an
unrecognized `kid` — so key rotation (ADR-0004) needs nothing from the caller.

`approvals.require(input, options?)` is `create` + `wait` in one call, returning
early when a Policy auto-approved. It is the README's headline example because
it reads well, with a note that an HTTP handler with a user waiting should use
`create` + `callback_url` instead — `require` holds the caller for as long as a
human takes to answer.

### Portability

`Buffer.from(sig, "base64url")` was the only Node-only call left in the
verification path; it is now a small `atob`-based decoder. The SDK is `fetch` +
WebCrypto with no dependencies.

The Node floor is 20, and the reason was verified rather than assumed: the
package was run on 18, 20, 22 and 24. Loaded as an ES module, **Node 18 has no
`globalThis.crypto` at all** — not a missing Ed25519 algorithm, which is what
an earlier draft of the README claimed, but no WebCrypto in that scope
whatsoever. (Checking with `node -e` misleads here: that evaluates as CommonJS,
where Node 18 does expose it.) From 20 on it is a global and Ed25519 works
natively. Everything except `verifyCallback` runs fine on 18; the floor stays
at 20 rather than shipping a client whose signature verification is quietly
unavailable.

### Reliability, with no knobs to turn

The first version of the client was a bare `fetch`: no timeout, no retry, and
`await res.json()` on every response. Three things follow from shipping that to
someone else's production:

- A gateway in front of the API answers a 502 with an HTML page, and
  `res.json()` throws a `SyntaxError` naming a character position — an error
  about our parsing, not about their outage. Bodies are now read as text and
  parsed defensively; the status is always what surfaces.
- `fetch` has no default timeout, so a dropped socket hangs the caller
  forever. Requests now time out at 30s, distinct from `wait`'s `timeoutMs`,
  which is how long a *human* has.
- `wait` polls for up to fifteen minutes. One blip killed the whole wait, and
  with it the decision the caller was there for. Transient failures (429, 5xx,
  a reset connection) are now retried with jittered exponential backoff that
  never fires sooner than a `retry-after` header asks.

**Only GETs are retried.** A `create` that fails may already have reached the
server, and `POST /v1/approvals` has no idempotency key, so a retry could ask a
human to approve the same thing twice. An error the caller can see is the
better failure. Polling — where a blip actually costs something — is all GETs.

`AbortSignal` runs through `get`, `create`, `wait` and `require`, so a server
can stop polling when its caller disconnects. The signal is combined with the
request timeout by hand rather than with `AbortSignal.any`, which is newer than
the runtimes this package claims to support.

`cancel` is deliberately absent: `POST /v1/approvals/:id/cancel` requires a
user session, not an API key. A System creates and reads; a person on a phone
lists, decides and cancels. The client's surface is exactly what a key can do.

### Public face: a mirror repo, and a README written for customers

npm publishes `README.md` with every tarball and renders it on npmjs.com, and
`repository`/`bugs` become links there. The monorepo is private, so those links
would 404 for every consumer. Making the monorepo public would expose the API
and console; dropping the links leaves integrators nowhere to read source or
file an issue.

`packages/sdk` is instead mirrored to the public
[`quirna/quirna-node`](https://github.com/quirna/quirna-node) under the `quirna`
GitHub org, and `package.json` points there. The monorepo stays the source of
truth: the mirror receives snapshot commits of the directory, not the
monorepo's history, whose messages carry internal references. Its contents are
exactly the package directory, so it builds and tests standalone.

The README is therefore customer documentation. Why Node 20 is the floor, why
only GETs retry, and product positioning live in this ADR, not there.

## Consequences

- `@quirna/sdk` is `0.1.0`, MIT, `publishConfig.access: public`. Releasing it
  is covered by ADR-0020.
- `quirna/quirna-node` was seeded by hand from this branch. It is now kept in
  sync from CI, and releases are tagged and published from it (ADR-0020).
- `bun run build` in `packages/sdk` emits `dist/` (bundled ESM + `.d.ts` from
  `tsconfig.build.json`); `prepublishOnly` runs it. `dist/` is gitignored.
- Verified as a consumer would see it, not just in-repo: packed with `npm pack`,
  installed into a bare Node 24 project, imported, and typechecked against
  TypeScript 5.6 with `moduleResolution: nodenext`. That pass is what caught
  `export * from "./types"` silently dropping every name the module also
  imported locally — `Approval` was unimportable for consumers while the
  monorepo typechecked clean. Re-exports are now explicit and by name.
- Anything added to `packages/sdk/src/types.ts` is public API from that moment.
  Internal shapes belong in `@quirna/shared`.
- Runnable examples for customers live in `packages/sdk/examples/` (added
  2026-10-03), so they reach the public mirror with the next release. They are
  left out of `files`: the npm page shows only the README, which links to
  them. They import nothing but `@quirna/sdk`. The monorepo's top-level
  `examples/` is a different thing: dev scripts that use `@quirna/shared`, the
  admin token and `bootstrap`, and none of it may be copied into the mirror.
