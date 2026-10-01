# Architecture and coding guidelines

How the code is organised and the rules every change follows. Product decisions live in
[`product-shape.md`](./product-shape.md) and the ADRs; domain words in [`CONTEXT.md`](../CONTEXT.md).
This document is about *where code goes and how it is written*. When a rule here and the
code disagree, fix the code or open an ADR — do not add a third way.

## 1. Runtime and tooling

- **Bun everywhere.** `bun run`, `bun test`, `bun install`, `bun:sqlite`, `Bun.serve`, `Bun.file`.
  No Node-only tooling (npm, vite, jest, ts-node). Bun runs TypeScript directly: there is no
  build step for any server app, and Docker images copy the workspace and run `src/index.ts`.
- **Version pinned** in CI and the Dockerfiles (`oven/bun:1.4`). Upgrade both together.
- **Formatter and linter: Biome** (`biome.jsonc`). `bun run check` must pass before a PR;
  `bun run format` rewrites. Rule exceptions are listed in the config with the reason. Do not
  add per-file disables for style; fix the code or change the config with a comment.
- **Types: `tsc --noEmit`** on the workspace (`bun run typecheck`) plus the Expo app
  (`bun run typecheck:mobile`). `strict` and `noUncheckedIndexedAccess` are on: index access
  and regex groups are `T | undefined` — narrow them, or use `!` only right after a check
  that proves it.
- **Checks before a PR** (CI runs the same):

  ```bash
  bun run check && bun run typecheck && bun run typecheck:mobile && bun test
  ```

## 2. Monorepo map

Bun workspaces. Every package is `private`, imported by name (`@quirna/shared`), resolved
through `workspace:*` symlinks — which is why the Dockerfiles copy the whole repo.

| Path | What it is | Depends on |
| --- | --- | --- |
| `apps/api` | The product: HTTP API, SQLite, policies, push, webhooks, Slack, plans. | `shared`, `sdk` (tests only) |
| `apps/dashboard` | The Console (console.quirna.com): static `public/` served by `static-server`. | `static-server` |
| `apps/site` | Public site (quirna.com): static `public/` served by `static-server`. | `static-server` |
| `apps/mobile` | Expo app. Own tsconfig, own `AGENTS.md`; not part of the root typecheck. | — |
| `apps/cli` | Dev seed / bootstrap against `/v1/admin/*`. Not a product path. | — |
| `packages/shared` | Wire types and pure helpers used by more than one app. **No I/O, no Bun APIs.** | — |
| `packages/sdk` | The caller SDK (`create`, `get`, `wait`, `verifyCallback`). Public surface: keep it small and typed. | `shared` |
| `packages/mcp` | The MCP server (`quirna-mcp`): two tools over stdio so an agent asks for approval with no code — ADR-0030. | `sdk` |
| `packages/static-server` | `staticSite()` — the one static file server. | — |
| `examples/` | Runnable scripts against a local API. | `sdk`, `shared` |
| `examples/agentic-payments/` | x402 payment gated by a Quirna approval, recorded for demos. Own package: pulls in x402 and viem. | `sdk` |

Rules:

- Code shared by two apps goes in `packages/`, never copied. If it needs Bun APIs it is not
  `shared`; make a package with a clear name (`static-server` is the model).
- Apps never import from each other. `apps/api` never imports `apps/dashboard`, and so on.
- `packages/shared` is the contract between API, SDK, phone and console. Changing a type there
  is an API change: check every consumer, and keep old fields readable (rows created before a
  migration still exist — see `PolicySnapshot.paths`).

## 3. `apps/api` — layers

```
index.ts            boot: boot-guard → platform key → timers → Bun.serve({ fetch: handle })
app.ts              composition root: builds the Router, registers every route module, CORS
http/router.ts      method + `:param` matcher (no framework — ADR-0010)
http/respond.ts     json / error / readJson / withCors / clientIp
routes/*.ts         HTTP handlers: parse request → call domain → map result to Response
<domain>.ts         one module per concept: approvals, auth, admin, plans, policy, settings,
                    slack, signup, waitlist, callbacks, keys, orgs, devices, rate-limit, …
db/index.ts         the Database + row types;  db/migrations.ts: ordered, idempotent migrations
config.ts           every env var, read lazily, with its default and a comment
```

Dependencies point downward only: `routes/*` → domain → `db`. A domain module may import
another domain module; nothing below `routes/` imports `http/` or reads a `Request`.

### 3.1 Routes (`routes/*.ts`)

- One file per area, exporting one `register<Area>Routes(router)` function that lists every
  path in that area. `app.ts` is the only place a route module is wired in. Reading `app.ts`
  and the `register*` functions must give the complete endpoint list.
- A handler does exactly three things: authenticate (`requireApiKey` / `requireSession` /
  `requireAdmin`), parse and validate the body, call one domain function and turn its result
  into a `Response`. **No SQL in a handler.** If you need a lookup, add it to the domain module.
- Register literal paths before `:param` paths in the same area (`/v1/approvals` before
  `/v1/approvals/:id`).
- Unauthenticated endpoints are rate limited per client IP (`rateLimitOrError` + `clientIp`);
  API-key endpoints per key. Buckets are named `area:action`.
- Side effects that talk to a third party (push, Slack, webhook, mail) are fired with `void`
  after the state change and never block the response. They must be safe to call when there
  is nothing to do (`notifySlack` is a no-op without Slack identifiers).
- Every area registers pattern routes through `register*Routes(router)`; there is no prefix
  mount any more (ZUR-32). `/v1/dashboard/*` and `/v1/admin/*` each wrap their shared
  preamble — session or operator token, parsed body, permissions — in a local `route()`
  helper that every one of their routes calls, and the role a route needs is named where the
  route is registered (`route(patchSettings, "admin")`), not inferred from where it sits in a
  dispatch chain.

### 3.2 Domain modules

- **Result shape.** A domain function that can fail for a reason the caller must report
  returns `{ error: string; status: number }` on failure and a plain object on success; the
  handler does `if ("error" in result) return error(result.error, result.status)`. Throw only
  for bugs and infrastructure failures (mail provider down → `Object.assign(new Error(), {
  status: 503 })` is the one accepted pattern for async deliveries).
- **Tenancy.** Every query on org-owned data takes `orgId` and filters by it. Never look up
  a row by id alone when it belongs to an Organization.
- **Plans.** `plans.ts` is the only module that answers "may this org do X"
  (`checkLimit`, `requireFeature`, `admitRequest`). Call it from the write path; never
  re-implement a limit elsewhere and never check a plan in a client.
- **Policy.** `policy.ts` owns quorum paths, conditions, tiers and eligibility. Approval
  Requests snapshot the Policy at create time; read the snapshot, not the live Policy, when
  deciding.
- **Config.** Read `config.<name>` (getters, so tests can set env at runtime). Never read
  `Bun.env` outside `config.ts` and `boot-guard.ts`. A new variable gets a default, a comment
  and a line in `.env.example`.
- **Time and ids.** `nowIso()` and `id("prefix")` from `ids.ts`; ISO strings in the DB, no
  `Date` objects in rows.
- **Logging.** `log.info|warn|error("area.event", { …fields })` from `log.ts`, never bare
  `console.*` (ADR-0018). Snake_case field names, ids and counts only: no secrets, full tokens,
  request bodies or Approval Request payloads. `app.ts` already logs every request with its
  `request_id`; log in a domain module only what the request line cannot say (a failed
  delivery, a limit reached). Logs are for the operator and can be lost — anything that is
  evidence goes through `audit()`.

### 3.3 Database

- `bun:sqlite`, one file, WAL. Row types live next to the `Database` in `db/index.ts` and
  mirror columns exactly (snake_case, ints for booleans, JSON in `TEXT`).
- Schema changes are a new entry at the end of `MIGRATIONS` in `db/migrations.ts`: an id
  (`NNN_short_name`), a comment saying why, and an `up` that is safe to run on a database
  where earlier rows exist (`addColumn` with a default, backfill in the same migration).
  Never edit an applied migration.
- Prepared statements inline with `db.query(...)`. No ORM, no query builder.
- Indexes are explicit. `PRIMARY KEY` and `UNIQUE` give implicit ones, and a
  `UNIQUE (org_id, ...)` already serves a filter on `org_id` alone via its
  leading column — but anything else you filter on at volume needs its own
  `CREATE INDEX` in a migration. Check with `EXPLAIN QUERY PLAN`: `SEARCH ...
  USING INDEX` is fine, a bare `SCAN` on a growing table is not, because
  `bun:sqlite` is synchronous and one slow scan blocks the event loop for
  every other in-flight request.
- Staying on SQLite is a decision, not inertia — ADR-0021 records why Postgres
  was rejected and the three things that would reopen it.
- Backups: `scripts/backup.ts`, hourly via a Coolify scheduled task.
  `VACUUM INTO` (never `cp` on a live database) onto a volume separate from
  the data one, integrity-checked before it counts.

### 3.4 Wire format

- JSON, `snake_case` keys, ISO-8601 timestamps, ids with a type prefix (`apr_…`, `usr_…`).
- Errors are `{ "error": "<sentence>" }` with the HTTP status carrying the meaning
  (400 invalid input, 401 no/invalid credential, 403 not allowed, 404 not in this org,
  409 conflict, 429 rate limited with `retry-after`, 503 upstream unavailable).
- Types that cross the wire are declared once in `packages/shared` and imported on both sides.

## 4. Console and site (`apps/dashboard`, `apps/site`)

- No build step and no bundler: `public/index.html`, `public/styles.css`, and ES modules
  under `public/js/` that the browser loads directly (`<script type="module">`). The server
  injects runtime config as `window.QUIRNA_*` globals through `configScript()`; nothing else
  is server-rendered.
- The console is *state + render functions + event delegation on `#root`*. New UI follows
  that pattern: a state slice in `store.js`, a `render<Section>()` returning HTML from
  template strings, clicks dispatched by `data-act` / `data-arg` attributes. Escape every
  dynamic value with `esc()` from `ui.js`.
- Where things live (ZUR-32): `config.js` constants, `ui.js` formatters (pure — never reads
  the store), `store.js` state and permission reads, `api.js` the fetch wrapper, `session.js`
  sign-in and polling, `render-*.js` one per area, `modal.js` the create/edit dialog,
  `actions.js` every `data-act` plus the delegated listeners, `app.js` the entry point.
  Imports point one way — actions → render → store/ui — so there are no cycles; keep it that
  way when adding a module.
- The console is configuration only; it never decides an Approval Request (ADR-0002). The
  site never has a session (ADR-0008). Do not introduce a framework for either without an ADR.

## 5. Mobile (`apps/mobile`)

Expo Router app; see `apps/mobile/AGENTS.md` for SDK/version constraints and
[`mobile-design.md`](./mobile-design.md) for the UI it follows. Screens under `src/screens`,
routes under `src/app`, API access only through `src/utils/api.ts`, strings in `src/i18n`.
It talks to the API with the same `@quirna/shared` types the API uses.

## 6. Tests

- `bun test` at the root runs everything except the Expo app. Tests sit next to the module
  they cover (`foo.ts` / `foo.test.ts`).
- The API test database is in-memory (`config.isTest`). Every test file that writes calls
  `resetDb()` from `test-support.ts` in `afterEach`; never maintain a `DELETE FROM` list by
  hand.
- Two kinds of API test, both welcome: **HTTP tests** through `handle(new Request(...))` from
  `app.ts` (auth, status codes, response shape) and **domain tests** calling the module
  directly (rules, edge cases). A new endpoint gets at least one HTTP test; a new rule gets a
  domain test.
- Third parties are stubbed at the boundary (`stubSlackWebApi`, `stubGoogleJwks`, the callback
  test server). Tests need no network, no `.env` and no secrets — CI runs with none.
- Timers: functions that the `setInterval` in `index.ts` calls (`expireTimeouts`,
  `dueReminders`, `dueCallbackRetries`) take `now` as a parameter so tests can move time.

## 7. Dependencies

`apps/api` has zero runtime dependencies beyond Bun, and that is a feature (fast boot,
small image, nothing to audit). Before adding one, answer in the PR: what does it do that
sixty lines here would not, and who maintains it. Acceptable reasons: a protocol or crypto
you should not hand-roll (OAuth token verification is the kind of thing that *stays* in-house
only because it is small and tested). Not acceptable: convenience wrappers over `fetch`,
`Response` or `bun:sqlite`. Web frameworks specifically: ADR-0010.

## 8. Conventions

- Files: `kebab-case.ts`. Exports: `camelCase` functions, `PascalCase` types, `UPPER_CASE`
  constants. Row types end in `Row`; view types returned to a client end in `View` or are
  the shared wire type.
- Comments explain *why* (a product decision, a rejected alternative, a trap), not what.
  Point at the ADR or doc when one exists. A `TODO` names the ticket.
- Use the words in `CONTEXT.md` in code, comments and UI. New concept → add it there first.
- Git: branch + PR, never push to `main`. Commit messages `type(scope): what` where scope is
  the app or package (`feat(api)`, `fix(dashboard)`, `refactor(sdk)`). A behaviour change to
  the API gets a note in the PR body listing the endpoints affected.
- Product or architectural decisions get an ADR in `docs/adr/NNNN-slug.md` (Status, Context,
  Decision, Consequences). This document links the ones that shape the code.

## 9. Adding things — checklists

**An endpoint**

1. Wire type in `packages/shared` if the phone, console or SDK will read it.
2. Domain function(s) in the right module, returning the result shape above; domain test.
3. Handler in the area's `routes/*.ts`, registered in its `register*Routes`; HTTP test.
4. Rate limit if unauthenticated; plan check via `plans.ts` if it consumes an entitlement.
5. Client: SDK method, console view, or phone screen — using the shared type.

**A column or table**

1. Migration at the end of `MIGRATIONS` with a why-comment and a safe default.
2. Row type in `db/index.ts`; mapping in the domain module's `rowTo…` function.
3. If it changes what a client sees: shared type, then clients.

**An env var**

1. Getter in the app's `config.ts` with default and comment.
2. Line in `.env.example` (and `apps/mobile/.env.example` for `EXPO_PUBLIC_*`).
3. If a production deploy must set it: `docs/production-launch-todo.md` / Coolify notes.
4. If it is a dev-only flag that weakens security: `boot-guard.ts` must refuse it in production.
