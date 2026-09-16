# ADR-0006: The full Quirna-for-Slack flow

## Status

accepted

## Context

ADR-0001 shipped the minimum: `/quirna <message>` creates a request and replies with a static `in_channel` confirmation. A Claude Design canvas ("Quirna Slack", `Mobile approval security app` project) specified a much richer flow — three entry points (mention, blank slash command, message shortcut), a confirmation modal, one message per request rewritten in place as it moves through its life, a thread carrying the detail of each transition, and approvers notified directly rather than via a Slack button. This ADR covers implementing that flow.

Separately, a bug was reported and confirmed here: **every `/quirna` request showed up as the same `kind`, regardless of what was actually typed.** Cause: `handleSlackCommand` fell back straight to the integration's fixed `default_kind` whenever no explicit `kind=` override was given — the message text itself was never consulted. If a workspace's `default_kind` happened to be set to something like `refund` during setup, every request looked like a refund no matter what it actually asked for.

## Decision

### Kind inference (the bug fix)

`apps/api/src/kind-inference.ts` — `inferKind(orgId, text)` matches a policy's `kind` or `name` as a whole word in the request text, longest match wins. No NLP, no fixed keyword list — it reuses the org's own `kind_policies`, so it needs no maintenance as kinds are added or renamed. `handleSlackCommand` now resolves `kind` as `parsed.kind || inferKind(...) || integration.default_kind` — the fixed default is the last resort, not the first.

### Message lifecycle: one message, updated in place

`notifySlack` posts a single card on creation (status + a short `REQ-` id, the request's own message as the headline, environment/requester/tier/expiry, an "Open in Quirna" link — never a decision button) and records `{approval_id, team_id, channel_id, message_ts}` in a new `slack_messages` table. `updateSlackMessage` rewrites that same message via `chat.update` on every transition (approved / rejected / cancelled / expired) and posts the transition's detail to the message's thread instead of a new channel post. Both are wired into the existing decision/cancel/timeout paths (`applyDecision`, `cancelApproval`, `expireTimeouts`) and are no-ops for anything that didn't come in through Slack.

Approvers are notified directly — `notifySlackApprovers` resolves each eligible approver's Slack user id via `users.lookupByEmail` (matching on their Quirna email) and DMs them. The DM has no approve/reject affordance, ever; the canvas's own copy: *"No approve or reject button, here or anywhere else in Slack. A decision has to be signed by a device we can attest."*

### Cancellation

The canvas treats "cancelled by the requester" as a distinct outcome from "rejected by an approver" — different card, different thread copy. `ApprovalStatus` gains `"cancelled"`; `cancelApproval` (`apps/api/src/approvals.ts`) lets only the requester withdraw a still-`pending` request, exposed as `POST /v1/approvals/:id/cancel` and used by Slack's `cancel_request` button action.

### Three entry points

- **Mention** (`POST /v1/slack/events`, `app_mention`): Quirna infers the kind and pulls out an amount/reference with light regex, same as it would from the slash command text. If the resolved policy's tier doesn't need a reason, the request is created immediately — no interruption. If it does (see below), or if no kind matched at all, Quirna stops with an ephemeral, channel-invisible prompt ("Finish request" / "Discard") instead of guessing further.
- **Blank `/quirna` or `/quirna request`**: opens the same modal empty, using the slash command's own `trigger_id` — no separate mechanism needed.
- **Message shortcut** ("Request approval", `POST /v1/slack/interactive`, `type: message_action`): opens the modal prefilled with the target message's text; the original message's `ts` is kept as `source_message_ts` on the draft for traceability.

All three converge on the same short-lived `slack_drafts` row (10-minute TTL, same idea as `slack_install_states`) and the same modal (`buildRequestModal`, `view_submission` in `handleSlackInteractive`), so there's exactly one place that turns a draft into an actual `createApproval` call (`createFromDraftFields`).

## Simplifications (deliberate, not oversights)

- **Reason code.** The canvas shows fixed chips ("Duplicate charge", "Service failure", …) — that's the refund demo talking, not a generalizable UI. Implemented as a free-text `reason` field, required when the resolved policy's tier is `elevated` or `critical` and no reason was already supplied. No new "required fields per policy" concept was added to the data model — this reuses tier, which already exists.
- **Masking sensitive fields** (canvas rule 04, "private where it matters"). The canvas's `maskSensitive` prop exists but isn't wired to any actual rendering in the mock — there's no concrete masking rule to copy. Not implemented; the channel card shows the same fields the API/push notification already show today. Worth a follow-up if this becomes a real ask.
- **Progress ("1 of 2 approvals")** on the card itself isn't rendered as a counter — it goes to the thread instead (Slack's own reply count already gives a visual cue), keeping the card's shape stable across every state rather than growing a new field for it.

## OAuth scopes

Expanded from `commands` alone to `commands app_mentions:read chat:write chat:write.public users:read users:read.email im:write`. The bot token and bot user id from `oauth.v2.access` are now stored on `slack_integrations` (migration `011_slack_flow`) — needed for everything beyond replying to the slash command itself. An integration registered before this (or one added manually via `POST /v1/admin/slack-integrations`, which never went through OAuth) has an empty `bot_token`; every function that needs it (`notifySlack`, `updateSlackMessage`, the events/interactive endpoints) checks for that and no-ops or falls back to the old static `in_channel` text, so nothing already deployed breaks.

## The modal's Kind field (2026-09-16)

ZUR-48. The modal shipped with **Kind** as a required free-text field, which quietly undid the kind inference this same ADR introduced: the field always arrived filled, and `createFromDraftFields` only infers when the kind is empty. In the blank `/quirna` modal — the one entry point where the user has typed nothing yet, so inference matters most — Slack made them guess a kind before letting them submit. A guess that matched no policy did not fail either: `resolvePolicy` falls back to the org default, so a typo silently downgraded the tier, and the reason requirement went with it (`reasonRequired` asks the *resolved* tier).

Three changes, all in the modal path:

- **Kind is optional**, with a hint that says blank lets Quirna read the kind from the message. A prefilled kind (mention, message shortcut) is still shown and still wins if left alone.
- **The effective kind is resolved before the reason check**, not after: `view_submission` now computes `typed || draft || inferKind(message) || default_kind` and asks `reasonRequired` about *that*, so an inferred `critical` policy demands its reason instead of being asked about an empty field.
- **A typed kind matching no Kind Policy of the org is an inline `response_action: "errors"`** on the Kind field (`isUnknownKind`, `policy.ts`) rather than a silent fall-through to the default. Only this path asks: `resolvePolicy`'s fallback stays as it is for the API, where a System legitimately sends arbitrary kinds. An org that has defined no Kind Policies at all has nothing to mistype against, so nothing is unknown there and the modal stays usable on day one.

The canvas's own description of this screen — *"confirmation, not data entry"* — is what the required field contradicted.

## Consequences

- Four new endpoints under `/v1/slack/`: `events` and `interactive`, alongside the existing `command` and `oauth/callback`. Both verify Slack's request signature the same way the slash command already did.
- Two new tables (`slack_messages`, `slack_drafts`) plus two new columns on `slack_integrations` (`bot_token`, `bot_user_id`) — migration `011_slack_flow`.
- The manifest in `scripts/slack-oauth-setup.sh` now requests Events API + Interactivity + a message shortcut on top of the slash command; re-running the wizard (or hand-editing an existing Slack App's manifest) is required to pick up the new scopes and request URLs for any workspace installed before this ADR.
- `POST /v1/approvals/:id/cancel` is a new, generally-useful capability — not Slack-specific — reachable by any session-authenticated caller, not only Slack's `cancel_request` button.
