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
- **Command shape**: `/checkpoint <message>` — the whole text becomes `message`; `kind` is fixed per integration (`default_kind`). No sub-syntax for kind/tier/environment yet; add it later if a team needs more than one kind from Slack.
- **Requester identity**: `requester_id = "slack:<team_id>:<user_id>"`, `requester_name` = the slash command's `user_name` field. `identifiers` carries `slack_user_id` and `slack_channel_id` for audit/traceability. None of this needs to match an existing Checkpoint user — `requester_id` was already free-form (see `requesterDisplayName`'s fallback).
- **Response**: always an ephemeral Slack message, never a public one with buttons. Success replies with a `checkpoint://approval/<id>` deep link (informational only — the requester didn't get a link on their phone the way a push-notified approver does, but this is the same deep-link format `apps/mobile/src/app/approval/[id].tsx` already opens from a push tap). Failure (bad kind, no allowlist, etc.) replies with the error text from `createApproval`.

## Consequences

- No migration risk to the existing `/v1/approvals` callers — the endpoint's behavior is unchanged except that it can now return `429` under sustained abuse, which any well-behaved caller already needs to handle for `5xx`s.
- The in-memory rate limiter resets on deploy/restart and doesn't survive a multi-instance deployment. Fine today (single process); revisit if the API ever runs behind a load balancer with more than one instance — would need a shared store (e.g. the existing SQLite file, or Redis) at that point.
- Slack team → org mapping is manual (admin-token API call), matching how API keys are minted today. No Slack OAuth "Add to Slack" flow yet — that's a fine next step once a design partner asks for self-serve install.

## Not done yet

- Slack OAuth install flow (`/oauth/authorize` → store `signing_secret`/team automatically instead of an admin pasting it in).
- Per-command `kind`/`tier`/`environment` overrides in the slash-command text.
- Pricing validation with design-partner teams (still pending per the product ADR).
