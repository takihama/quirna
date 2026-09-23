# Product shape

Quirna is a developer-first soft human-in-the-loop product: the SDK creates an Approval Request; humans decide on mobile (Passcode + Face ID / biometric before decide); Quirna notifies the caller via webhook and/or `approvals.wait`. The org sets quorum in Policy — callers never send `approvalsRequired`.

This ADR records the product shape and the auth/dashboard decisions needed to continue work in a fresh chat. Domain terms live in [`CONTEXT.md`](../CONTEXT.md). Runtime sequence lives in [`approval-flow.md`](./approval-flow.md). The phone UI and the fields it forced onto the API are in [`mobile-design.md`](./mobile-design.md), which supersedes the mobile bullets below where they differ.

## Status

accepted

## Monorepo

Bun workspaces under `apps/` and `packages/`, plus `examples/`.

| Piece | Role |
| --- | --- |
| `apps/api` | SQLite API, migrations in `apps/api/src/db/`, config in `config.ts`; layering and conventions in [`architecture.md`](./architecture.md) |
| `apps/dashboard` | Static console UI (`public/`) served on `:3001` (console.quirna.com) — see `docs/adr/0002-desktop-console.md` |
| `apps/site` | Public marketing site (`public/`) served on `:3002` (quirna.com), waitlist form → `POST /v1/waitlist` — see `docs/adr/0008-public-site.md` |
| `apps/mobile` | Expo app (Expo Go 54 / SDK notes in `apps/mobile/AGENTS.md`) |
| `apps/cli` | Admin bootstrap / seed (optional; not required for the product loop) |
| `packages/sdk` | Caller SDK (`create`, `wait`, `verifyCallback`) |
| `packages/mcp` | MCP server (`@quirna/mcp`): `request_approval` / `check_approval` over stdio — see `docs/adr/0030-servidor-mcp.md` |
| `packages/shared` | Shared wire types and pure helpers |
| `packages/static-server` | The static file server behind `apps/dashboard` and `apps/site` |
| `examples/` | Local scripts (`example:wait`, `example:webhook`, `example:approve`) — replaced `apps/demo` |

## Product loop (decided)

1. **Dashboard creates the Organization.** Mobile does not create orgs. First signup user is Admin; signup creates a `default` Group, default Policy (N=1), and no API Key — the org starts with no Systems, and the first key comes from registering one (Users → Systems). Showing a secret before the admin has even seen the console was jarring.
2. **Calling system** uses `QUIRNA_API_KEY` for that org. A stale `.env` key from another org creates requests nobody in this org will see (and its System shows 0 “Requests 30d”).
3. **Humans** join via dashboard invite (Admin sets role, default Approver) → enroll email with app deeplink, or type email + OTP once in the app. Dashboard login keeps using OTP on every visit.
4. **Decide** on mobile: hold Approve/Reject → biometric (Passcode fallback) → challenge nonce → decide → Receipt. Inbox polls; Expo push is alert-only and is re-sent to remaining approvers after each partial approve. Subsequent app opens unlock with Face ID / fingerprint (Passcode fallback).
5. **Terminal** statuses: `approved` (quorum), `rejected` (any eligible reject), `timed_out`. Intermediate votes do not webhook.

## Plan ladder (decided 2026-09-11)

Free: 3 Approvers, 2 Kind Policies beside the default (one is not enough to see kind policies being chosen between — the feature itself), 100 requests per rolling 30 days. Team: USD 18 per Approver per month, unlimited, plus signed export (`sso_only` was removed in ZUR-54 — it was sold without an IdP behind it). Per Approver, never per request — a customer who hesitates before sending an approval approves in Slack by hand instead. `plan` / `plan_status` / `plan_ends_at` (paid through — a canceled org keeps Team until then) / Polar ids live on `orgs`; `apps/api/src/plans.ts` is the only module that answers "what may this org do" (`getPlan`, `checkLimit`, `requireFeature`), and it is called from the Console's write routes (invites, role changes, new Kind Policies) and the evidence export. The `/v1/admin/*` operator routes are ours and are not metered, so `bun run cli bootstrap` still seeds the canvas org (it is put on Team). Over a request limit the request is still created (decided 2026-09-11, ZUR-27): the caller on the other side is a paused pipeline, not a person, and refusing the 101st request freezes a production deploy for someone evaluating us for free. `admitRequest` in `plans.ts` lets it through and, once per rolling window, `recordRequestOverLimit` writes a `plan_limit_reached` audit event and emails the org's Admins; the Console shows `planNotice` from the overview as a banner. Auto-approving past the ceiling was rejected outright and must never be reconsidered — a security product that fails open when someone does not pay is the headline that ends the company. Ten times the plan limit is an abuse guard (a runaway loop must not fill the SQLite file): that one refuses with `429` and an error that says it is not a billing limit. An unlimited plan gets the same two parts in absolute numbers (ZUR-62): `QUIRNA_FAIR_USE_REQUESTS` (5.000 per rolling 30 days) is a fair-use **mark**, not a limit — it charges nothing, refuses nothing and is never shown to the customer; it logs and emails *us* once per window via `recordFairUse` so an account worth repricing gets a conversation, and it is deliberately not an audit event because org-level audit rows land in the customer's signed evidence export. `QUIRNA_UNLIMITED_REQUEST_CEILING` (50.000) is where the abuse guard finally refuses: unmetered is not unbounded, and the mark sits 10× below it so a real account trips the conversation weeks before the ceiling while a runaway loop covers that distance in minutes. Charging for requests past a ceiling (overage) was evaluated and rejected on 2026-09-17 — see ADR-0009. `scripts/gtm-signals.ts` reports requests per approver over the same window, which is the ratio the per-seat price rests on. Billing is Polar (ZUR-29, `billing.ts`): the Console's Billing area opens Polar's checkout with one seat per Approver, `POST /v1/billing/polar/webhook` moves the org on the ladder, and adding or removing an Approver pushes the new seat count to the subscription. `past_due` keeps Team limits and never blocks a request — the grace period is Polar's own payment retries, and only the event that ends the subscription drops the org to free; meanwhile Admins get one email and a standing Console banner. Never check a plan in the phone or the Console: the API reports `plan` and `usage` on `/v1/dashboard/overview` and `/v1/dashboard/plan` for display only.

## Auth and identity (decided)

- **Same email, multiple orgs** is allowed. Login without `org_id` returns `{ orgs, can_signup: true }`. An invite does **not** lock the email out of “Create organization”.
- **Dashboard login is two screens:** (1) email → (2) OTP code. Org picker / org name only appear when needed; they are not shown on the code step.
- **Mobile first session** is email + OTP once (or Enroll Link `quirna://login?token=…` via `POST /v1/auth/magic`). After that the User sets a 6-digit Passcode on the device. Later opens use Face ID / fingerprint; OTP is not asked again until they sign out.
- **The session window slides** (fixed 2026-09-20, ZUR-76). A session lives `SESSION_TTL_MS` (30 days) from its **last use**, not from the login: `requireSession` renews `expires_at` and `last_used_at` at most once an hour (`SESSION_TOUCH_MS` — the phone polls the inbox every 4 seconds and must not write per poll). Before this, "OTP is not asked again until they sign out" was false by a month, and an abandoned install kept receiving pushes for its full 30 days regardless. A session nobody has used in 30 days still dies on its own, which is the point of having a window at all.
- **A phone that cannot read its own secure storage is not a phone that signed out.** `expo-secure-store` answers `null` both for "nothing stored" and for "the key that decrypts it is gone", and an iOS read taken while the phone is locked answers `null` for a token that is right there. The app reads the token through one door (`src/utils/secure-store.ts`, `AFTER_FIRST_UNLOCK`), tells a failed read from an empty one, retries on foreground, and says on the Sign in screen which of the two happened. It does not decide "never signed in" from a single read, because the Passcode lives in the same store — one bad read used to make a signed-in phone look freshly installed and ask for the emailed code again.
- **Dashboard OTP stays for web sign-in and signup.** It is not the Passcode and is not used to confirm Decisions.
- **Roles:** Admin vs Approver. Only Admin mutates users/groups/policies/keys and sees the Settings tab. Cannot delete your own User; cannot delete the last Admin.
- **Nobody who can decide belongs to no Group** (fixed 2026-09-23). Nomination runs through Groups only — push, the phone's inbox and Activity all filter on `group_memberships`, and the org default Policy names a Group like every other Policy does. So a User with a deciding role and no Group was paged by nothing, not even the default, and the console showed them as an ordinary approver. Inviting or promoting one without naming a Group now seats them in the default Policy's Group, and emptying the Groups of someone who can decide is refused (409); demote them first. Viewers and auditors are left out of it — they cannot approve anyway.
- **API Keys** are hashed at rest with a stored `token_prefix`. Full secret is shown once when a System is registered and when it is rotated (Users → Systems). Rotate when `.env` is stale.

## Mail and local dev (decided)

- Production mail: Resend. From must use a verified domain (`QUIRNA_INVITE_FROM`, e.g. `Quirna <otp@quirna.com>`).
- **`QUIRNA_DEV=1`** (or tests / `QUIRNA_DEV_OTP=1`): skip Resend; print OTP and enroll links in the API terminal. Default in `.env.example` for local work.
- User runs API/dashboard/mobile themselves; do not assume a long-lived agent-started API.

## Console UX (decided 2026-09-06, supersedes the previous dashboard)

The desktop console follows the Claude Design canvas `Quirna Desktop.dc.html`: sidebar (Policies, Groups, Users → People / Systems, Settings, account menu), card tables, row menus, modals. It is **configuration only** — there is no Approvals tab; requests are decided on the phone. Policies carry quorum paths, a condition, an environment and an expiry; Systems replace raw API keys; Settings is an org document. Everything it forced onto the API is in [`adr/0002-desktop-console.md`](./adr/0002-desktop-console.md).

## Mobile UX (decided 2026-09-05)

The phone follows the Claude Design canvas, not the dashboard palette. Paper/ink tokens, Instrument Sans + JetBrains Mono, no tab bar, hold-to-confirm decisions, Activity and Settings screens, three languages, Match system / Light / Dark. Details and rationale: [`mobile-design.md`](./mobile-design.md).

## Explicit non-goals / deferrals

- Passcode and biometric are device-local; the server still only sees a consumed challenge nonce.
- Bootstrap CLI remains a **dev seed**, not the required path to a working org.
- Webhook delivery retries with backoff (7 attempts over ~3h45m) and then stops; an exhausted webhook is deliberately not surfaced to the Organization — the audit log is the record. See approval-flow doc.
- Biometric and Passcode are enforced on device only; server trusts the consumed challenge nonce.

## Consequences

- Fresh chats should read `CONTEXT.md`, this ADR, and `docs/approval-flow.md` before changing auth, policy, or the approval state machine.
- When debugging “approval missing from dashboard”, compare dashboard session org to `QUIRNA_ORG_ID` / key in `.env`; mint from Settings if needed.
- Changing enroll away from email OTP / Enroll Link, or allowing mobile org signup, would reverse explicit product decisions above.
- The Passcode never leaves the phone. Losing the phone without biometrics still requires the Passcode to decide; signing out clears it.
