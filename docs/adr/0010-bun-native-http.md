# ADR-0010: The API stays on Bun.serve with an in-house router; no Hono (yet)

## Status

accepted — 2026-09-11

## Context

`apps/api` had grown to ~40 endpoints dispatched by if-chains and regexes spread over three
files (`routes.ts`, `dashboard.ts`, `admin.ts`), with CORS applied by hand on every branch
and SQL inside handlers. Reviewing the project for modularity raised the obvious question:
adopt a framework (Hono is the natural fit on Bun — small, Web-standard `Request`/`Response`,
typed params, middleware, validators, OpenAPI plugins) or keep the zero-dependency server.

What we actually need from a router today:

- method + path matching with a couple of `:id` segments;
- one place to apply CORS and the 404;
- handlers that take a `Request` and return a `Response`, callable from tests without a socket.

What we do not need today: middleware chains, content negotiation, streaming helpers,
per-route validators, OpenAPI generation, or more than one developer's conventions to unify.

## Decision

1. **Keep `Bun.serve({ fetch })` and add `http/router.ts`**: ~80 lines, method + `:param`
   segments. `app.ts` is the composition root and applies CORS once. Handlers keep the
   `(Request) → Response` shape, so the existing HTTP tests run unchanged against `handle`.
   It also carried `mount(prefix, dispatcher)` for the two dispatchers that predated it;
   both were migrated to pattern routes in ZUR-32 and `mount` is gone.
2. **Do not adopt Hono now.** The API has zero runtime dependencies; the router we need is
   smaller than Hono's type definitions. Hono's real advantages (validators, OpenAPI,
   middleware ecosystem) address problems we do not have yet, and its adoption would touch
   every handler for no behaviour change.
3. **Do not use `Bun.serve({ routes })` either.** Bun's native routes are fine, but they bind
   dispatch to the server object; we want `handle(req)` testable without binding a port.

## Revisit when any of these becomes true

- We publish an OpenAPI spec or generate a client from the routes.
- Handlers need per-route body validation beyond the current hand-written checks (a
  `zod`-style validator would come with Hono, not on its own).
- A second server app appears with real routing needs (the console and site are static).
- The file count in `routes/` makes middleware (auth, rate limit, body parsing) worth
  centralising. As of ZUR-32 each module's own `route()` helper covers this: the shared
  preamble is a function a route calls, not a layer it passes through. A third module
  needing the same preamble is the signal that it should move up.

If that day comes, the migration path is mechanical: `Router.on(...)` registrations become
`app.on(...)`, `RouteContext.params` becomes `c.req.param()`, and `handle` becomes
`app.fetch`. Nothing in the domain modules changes — which is the point of the layering in
[`docs/architecture.md`](../architecture.md).

## Consequences

- New endpoints are pattern routes in `routes/*.ts`; see the checklist in `architecture.md`.
- The router has its own tests (`http/router.test.ts`); extend them if matching rules change.
- `apps/api` remains dependency-free; adding a framework requires superseding this ADR.
