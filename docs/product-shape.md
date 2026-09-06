# Product shape

Checkpoint is a developer-first soft human-in-the-loop product: the SDK creates an Approval Request; humans decide on mobile (Passcode + Face ID / biometric before decide); Checkpoint notifies the caller via webhook and/or `approvals.wait`. The org sets quorum in Policy — callers never send `approvalsRequired`.

This ADR records the product shape and the auth/dashboard decisions needed to continue work in a fresh chat. Domain terms live in [`CONTEXT.md`](../CONTEXT.md). Runtime sequence lives in [`approval-flow.md`](./approval-flow.md). The phone UI and the fields it forced onto the API are in [`mobile-design.md`](./mobile-design.md), which supersedes the mobile bullets below where they differ.

## Status

accepted

## Monorepo

Bun workspaces under `apps/` and `packages/`, plus `examples/`.

| Piece | Role |
| --- | --- |
| `apps/api` | SQLite API, migrations in `apps/api/src/db/`, config in `config.ts` |
| `apps/dashboard` | Static admin UI (`public/`) served on `:3001` |
| `apps/mobile` | Expo app (Expo Go 54 / SDK notes in `apps/mobile/AGENTS.md`) |
| `apps/cli` | Admin bootstrap / seed (optional; not required for the product loop) |
| `packages/sdk` | Caller SDK (`create`, `wait`, `verifyCallback`) |
| `packages/shared` | Shared types |
| `examples/` | Local scripts (`example:wait`, `example:webhook`, `example:approve`) — replaced `apps/demo` |

## Product loop (decided)

1. **Dashboard creates the Organization.** Mobile does not create orgs. First signup user is Admin; signup creates a `default` Group, default Policy (N=1), and one API Key (shown once / Settings).
2. **Calling system** uses `CHECKPOINT_API_KEY` for that org. Approvals are listed only for the session’s org — a stale `.env` key from another org looks like an empty Approvals table.
3. **Humans** join via dashboard invite (Admin sets role, default Approver) → enroll email with app deeplink, or type email + OTP once in the app. Dashboard login keeps using OTP on every visit.
4. **Decide** on mobile: hold Approve/Reject → biometric (Passcode fallback) → challenge nonce → decide → Receipt. Inbox polls; Expo push is alert-only and is re-sent to remaining approvers after each partial approve. Subsequent app opens unlock with Face ID / fingerprint (Passcode fallback).
5. **Terminal** statuses: `approved` (quorum), `rejected` (any eligible reject), `timed_out`. Intermediate votes do not webhook.

## Auth and identity (decided)

- **Same email, multiple orgs** is allowed. Login without `org_id` returns `{ orgs, can_signup: true }`. An invite does **not** lock the email out of “Create organization”.
- **Dashboard login is two screens:** (1) email → (2) OTP code. Org picker / org name only appear when needed; they are not shown on the code step.
- **Mobile first session** is email + OTP once (or Enroll Link `checkpoint://login?token=…` via `POST /v1/auth/magic`). After that the User sets a 6-digit Passcode on the device. Later opens use Face ID / fingerprint; OTP is not asked again until they sign out.
- **Dashboard OTP stays for web sign-in and signup.** It is not the Passcode and is not used to confirm Decisions.
- **Roles:** Admin vs Approver. Only Admin mutates users/groups/policies/keys and sees the Settings tab. Cannot delete your own User; cannot delete the last Admin.
- **API Keys** are hashed at rest with a stored `token_prefix`. Full secret is available at mint/signup; Settings shows remembered full key for the browser session or prefix for older keys. Mint “New” when `.env` is stale.

## Mail and local dev (decided)

- Production mail: Resend. From must use a verified domain (`CHECKPOINT_INVITE_FROM`, e.g. `Checkpoint <otp@dbboardly.com>`).
- **`CHECKPOINT_DEV=1`** (or tests / `CHECKPOINT_DEV_OTP=1`): skip Resend; print OTP and enroll links in the API terminal. Default in `.env.example` for local work.
- User runs API/dashboard/mobile themselves; do not assume a long-lived agent-started API.

## Dashboard UX (decided)

Tabs: Approvals, Users, Policies, Groups, **Settings (Admin only)**. Light/dark in the header. Sign out is an icon. Create actions are `+`. User/group rows use an edit-icon menu (re-enroll / edit name / assign group / delete; groups rename/delete). Policies have **name**, kind, **tier**, required approvals, **timeout (minutes)**, group — no kind placeholder; empty group select if no groups. Approvals rows show `Tier · Environment · Requester · Policy` above the title. Create toasts are green. Table columns use fixed layout.

## Mobile UX (decided 2026-09-05)

The phone follows the Claude Design canvas, not the dashboard palette. Paper/ink tokens, Instrument Sans + JetBrains Mono, no tab bar, hold-to-confirm decisions, Activity and Settings screens, three languages, Match system / Light / Dark. Details and rationale: [`mobile-design.md`](./mobile-design.md).

## Explicit non-goals / deferrals

- Passcode and biometric are device-local; the server still only sees a consumed challenge nonce.
- Bootstrap CLI remains a **dev seed**, not the required path to a working org.
- Webhook delivery is a single attempt (no retry loop) — see approval-flow doc.
- Biometric and Passcode are enforced on device only; server trusts the consumed challenge nonce.

## Consequences

- Fresh chats should read `CONTEXT.md`, this ADR, and `docs/approval-flow.md` before changing auth, policy, or the approval state machine.
- When debugging “approval missing from dashboard”, compare dashboard session org to `CHECKPOINT_ORG_ID` / key in `.env`; mint from Settings if needed.
- Changing enroll away from email OTP / Enroll Link, or allowing mobile org signup, would reverse explicit product decisions above.
- The Passcode never leaves the phone. Losing the phone without biometrics still requires the Passcode to decide; signing out clears it.
