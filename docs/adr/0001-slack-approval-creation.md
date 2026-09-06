# ADR-0001: Slack creates requests via the existing approvals API

## Status

accepted

## Context

The product ADR (published as a Claude Design artifact, benchmark + positioning) decided that a Slack channel and a public API are an extension of Checkpoint, not a separate product — see [`mobile-design.md`](../mobile-design.md) for the phone-side decisions this builds on. The one constraint that shaped everything below: **approvals are always resolved in the app** (hold-to-confirm, biometric). Slack, the public API, and webhooks are only doors to *create* a request — never an Approve/Reject button. That's also the security pitch against competitors who let you resolve everything with a Slack button.

Before building anything we audited whether request-creation needed a new endpoint.

## Decision

**No new creation endpoint.** `POST /v1/approvals` (`apps/api/src/routes.ts`, backed by `createApproval` in `apps/api/src/approvals.ts`) already does everything a Slack integration needs:

- Bearer API-key auth (`requireApiKey`), keys minted per org via `POST /v1/admin/api-keys`.
- Payload validation: `kind`, `message`, `requester_id` required; `identifiers` must be a string map; `tier` is an enum a caller may only *raise* — the resolved Policy always sets the floor.
- `callback_url` is checked against a per-org allowlist (`endpoint_allowlist`); orgs with none configured can't set one.
- Fires `notifyPush` on creation, so the approver's phone lights up immediately.

Two things were added to make it safe to expose this path to Slack:

1. **Rate limiting** (`apps/api/src/rate-limit.ts`). Nothing in the API was rate limited before this. In-memory fixed-window limiter, namespaced by bucket + key (so an API-key id and a Slack team id can't collide) — deliberately not a DB-backed limiter, because the API runs as one Bun process against one SQLite file; there's no second instance to share state with. Applied to:
   - `POST /v1/approvals`, keyed by `api_key_id` (`CHECKPOINT_API_KEY_RATE_LIMIT`, default 60/min).
   - `POST /v1/slack/command`, keyed by Slack `team_id` (`CHECKPOINT_SLACK_RATE_LIMIT`, default 20/min).
2. **A Slack slash-command endpoint** (`apps/api/src/slack.ts`, `POST /v1/slack/command`) that translates a Slack interaction into a call to `createApproval` — it does not go through `POST /v1/approvals` over HTTP, it calls the same function directly, since Slack's own signature is the auth, not an API key.

## Slack integration design

- **Per-org config**: `slack_integrations` table (migration `007_slack_integrations`) — `org_id`, `team_id` (unique), `signing_secret`, `default_kind`, `team_name`. Registered via `POST /v1/admin/slack-integrations` (admin-token protected, same pattern as every other `/v1/admin/*` route). The org must already have a `kind_policy` for `default_kind` — `createApproval` resolves the policy by kind and fails closed if there isn't one.
- **Auth**: Slack's own request-signing scheme (`X-Slack-Signature` / `X-Slack-Request-Timestamp`, HMAC-SHA256 over `v0:<timestamp>:<raw body>`, verified with `timingSafeEqual`), not our API keys — a Slack workspace never holds a Checkpoint API key. Requests older than 5 minutes are rejected (Slack's documented replay-protection window).
- **Command shape**: `/checkpoint [kind=<kind>] [tier=<tier>] [environment=<env>] <message>` — leading `key=value` tokens (any order, any subset) override `kind` (default: the integration's `default_kind`), `tier`, and `environment`; the first token that isn't a recognized override ends the run and everything after it is `message` (`parseSlackCommandText` in `apps/api/src/slack.ts`). An override isn't re-validated in the parser — an invalid `kind` or `tier` just surfaces as `createApproval`'s own error, same as a bad value from the HTTP API would.
- **Requester identity**: `requester_id = "slack:<team_id>:<user_id>"`, `requester_name` = the slash command's `user_name` field. `identifiers` carries `slack_user_id` and `slack_channel_id` for audit/traceability. None of this needs to match an existing Checkpoint user — `requester_id` was already free-form (see `requesterDisplayName`'s fallback).
- **Response**: never a public message with an approve/reject button — the decision still only ever happens in the app. But a *successfully created* request replies `in_channel` (visible to the whole channel, not just the caller) spelling out the resolved kind, tier, environment, requester, and message, plus the `checkpoint://approval/<id>` deep link (informational only — the requester didn't get a link on their phone the way a push-notified approver does, but this is the same deep-link format `apps/mobile/src/app/approval/[id].tsx` already opens from a push tap). A validation failure (bad kind, bad tier, no allowlist, etc.) stays `ephemeral` — only the caller needs to see and fix their own mistake.

## Consequences

- No migration risk to the existing `/v1/approvals` callers — the endpoint's behavior is unchanged except that it can now return `429` under sustained abuse, which any well-behaved caller already needs to handle for `5xx`s.
- The in-memory rate limiter resets on deploy/restart and doesn't survive a multi-instance deployment. Fine today (single process); revisit if the API ever runs behind a load balancer with more than one instance — would need a shared store (e.g. the existing SQLite file, or Redis) at that point.
- Slack team → org mapping is manual (admin-token API call), matching how API keys are minted today. No Slack OAuth "Add to Slack" flow yet — that's a fine next step once a design partner asks for self-serve install.

## OAuth install flow (2026-09-06)

Manual registration (admin pastes a `team_id` + `signing_secret` into `POST /v1/admin/slack-integrations`) doesn't scale past our own testing — every real customer would need us to hand-hold a secret exchange. Added a proper "Add to Slack" flow instead:

- **One Slack App, one signing secret.** Slack signs every slash-command request with the App's secret, not a per-workspace one — a single App installed into N workspaces still verifies with one secret. `config.slackSigningSecret` (`CHECKPOINT_SLACK_SIGNING_SECRET`) is that global secret; `verifySlackSignature` falls back to it whenever a `slack_integrations` row has no per-team override (`""`, which is what OAuth-created rows always have). This makes the earlier per-team `signing_secret` column effectively legacy — kept only so a manually-registered integration can still override it if we ever need to.
- **Install link, not raw OAuth params.** `POST /v1/admin/slack-install-link` (admin-token protected, same as every other `/v1/admin/*` route) takes `{org_id, default_kind}` and returns a Slack `oauth/v2/authorize` URL. The org and the Kind the workspace will use are decided by us *before* the link is generated, not by whoever clicks it — clicking only proves "I own this Slack workspace", it doesn't let the clicker choose which Checkpoint org gets wired up.
- **State is a one-time server-side token**, not a signed/encoded payload round-tripped through the browser. `slack_install_states` (migration `008`) stores `{id, org_id, default_kind, created_at}`; the link's `state` param is just that row's id. `GET /v1/slack/oauth/callback` consumes (deletes) the row on first use and rejects anything older than 10 minutes — standard OAuth CSRF-state hygiene, and it means a link can't be replayed even if it leaks.
- **Callback exchanges `code` for the team** via `oauth.v2.access` (`client_id` + `client_secret` from config, same `redirect_uri` used in the authorize URL — Slack requires the two to match), then calls the same `registerSlackIntegration` the manual path uses, with `signing_secret: ""` (defer to the global secret) and `team_name`/`team_id` from Slack's response. Responds with a plain HTML page — this is a redirect target for a human's browser, not a JSON API.
- **Scope requested**: `commands` — the only bot scope this integration needs, since decisions never happen in Slack.
- New config: `CHECKPOINT_SLACK_CLIENT_ID`, `CHECKPOINT_SLACK_CLIENT_SECRET`, `CHECKPOINT_SLACK_SIGNING_SECRET`, `CHECKPOINT_PUBLIC_URL` (the origin Slack can reach this API at — an ngrok/cloudflared URL in dev, the real domain in prod; used to build `redirect_uri`).

## Per-command overrides and visibility (2026-09-06)

Two gaps surfaced from actually using `/checkpoint` in a live workspace:

- `kind` was fixed per integration at install time — a workspace wired to `refund` couldn't also create a `deploy` request without a second integration.
- The confirmation was `ephemeral` and content-free (a checkmark and a link only the caller could see, with no mention of what was actually requested) — nobody else in the channel had any signal a request existed, defeating the point of having Slack in the loop at all.

Both are fixed above: `key=value` overrides for `kind`/`tier`/`environment`, and an `in_channel` confirmation that names the kind, tier, environment, requester, and message. `in_channel` was chosen deliberately over a richer `ephemeral` message — team-wide visibility that a request exists (and what it roughly is) matters more here than keeping the message content private within the channel it was already posted to.

## Not done yet

- A dashboard page for "Connect Slack" (today the admin generates the install link via the HTTP API directly; no UI button yet).
- Pricing validation with design-partner teams (still pending per the product ADR).
