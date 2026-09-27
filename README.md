# Quirna

A calling system creates an approval; a human confirms it on their phone; Quirna tells the caller to execute.

The phone UI follows the Claude Design canvas ([`docs/mobile-design.md`](./docs/mobile-design.md)): Pending cards with tier, environment, countdown and policy; hold-to-confirm Approve/Reject with biometrics; Activity; Settings with language and appearance.

## Local loop (no Resend needed)

Same Wi-Fi. The app is on Expo SDK **57** and ships `expo-dev-client`: install the dev build once with `bun run ios` / `bun run android` in `apps/mobile` (`expo run:*`, needs Xcode / Android Studio). From the repo root:

```bash
bun install
cp .env.example .env
cp apps/mobile/.env.example apps/mobile/.env
# bun run mobile points the app at this Mac's current LAN IP by itself
# whenever apps/mobile/.env names a local API; set it by hand only for a remote one
```

`.env.example` ships with `QUIRNA_DEV=1`: OTP codes and enroll links print in the API terminal and the phone pre-fills the dev code. Then:

```bash
bun run api
bun run dashboard
bun run mobile
bun run site        # optional: the public quirna.com page on :3002
```

### Test organization in one command

```bash
bun run cli bootstrap     # org "Northwind Labs", alice (admin) + bob, group, canvas policies; writes QUIRNA_API_KEY / QUIRNA_ORG_ID to .env
bun run example:seed      # the four requests from the design canvas land in Pending
```

Enroll a phone: open the app → `alice@quirna.local` → Continue → the code is in the API terminal (pre-filled in dev) → set a 6-digit passcode. Bob is the second approver for “Withdraw 250,000 USDC” (2 of 2).

Or create the organization by hand: Dashboard → email → Continue → organization name → Continue → code from the API terminal. Copy the API key shown once into `.env`.

### Invite someone

Dashboard → Users → New user → their email. The enroll link (`quirna://login?token=…`) prints in the API terminal in dev; in production it is emailed.

### Examples

`bun run example:wait` — creates a refund (elevated, “Refunds” policy) and waits until someone decides.

`bun run example:webhook` — listens on :8787, then:

```bash
curl -X POST http://127.0.0.1:8787/refunds \
  -H 'content-type: application/json' \
  -d '{"amount":"50.00"}'
```

`bun run example:approve` — decides over HTTP (challenge → decide) without a phone.

Raise N in dashboard Policies if more than one person must approve.

## Production mail

Set in `.env`: `QUIRNA_DEV=0`, `RESEND_API_KEY`, `QUIRNA_INVITE_FROM` on a verified domain (for example `Quirna <otp@quirna.com>`), `QUIRNA_MAIL_DOMAIN`. Optionally pin the webhook signing key with `QUIRNA_SIGNING_PRIVATE_JWK`.

The API fails closed: with `NODE_ENV=production` (the Docker image sets it) and `QUIRNA_DEV=1` or `QUIRNA_DEV_OTP=1` in the environment it logs the reason and exits instead of starting, because those flags return OTP codes in API responses.

## Slack

Requests can be created from Slack via a `/quirna <message>` slash command — decisions still always happen in the app, never a Slack button. See `docs/adr/0001-slack-approval-creation.md`. To connect a real Slack workspace to your local API: `bash scripts/slack-oauth-setup.sh` (walks you through creating the Slack App, a dev tunnel, and the OAuth install).

## Public site

`apps/site` is the quirna.com landing page from the Claude Design canvas: hero, five-stage walkthrough, waitlist. The form posts to `POST /v1/waitlist`; with `QUIRNA_DEV=1` each signup prints in the API terminal, in production it is emailed to `QUIRNA_WAITLIST_NOTIFY_TO`. List signups with `curl -H 'authorization: Bearer $QUIRNA_ADMIN_TOKEN' $QUIRNA_API_URL/v1/admin/waitlist`. See `docs/adr/0008-public-site.md`.

## SDK

The org sets quorum, timeout and tier in Policy. `create` never sends `approvalsRequired`; it may only raise `tier`.

```ts
const approval = await quirna.approvals.create({
  kind: "refund",
  identifiers: { refund_id: "re_1", amount: "50.00" },
  message: "Refund 50 USD to customer 71204", // headline on the phone
  requester_id: "support@yourname.resend.app",
  requester_name: "Billing Agent",           // optional
  environment: "Production",                 // optional
});
await quirna.approvals.wait(approval.id);
```

Webhook bodies now include `requester_id`, `environment` and `tier`; verify with `verifyCallback`.

## Checks

```bash
bun run check               # Biome: format + lint
bun run typecheck           # workspace (API, SDK, CLI, site, console)
bun run typecheck:mobile    # Expo app
bun test                    # API, SDK, CLI, static-server
```

How the code is organised and what a new endpoint, migration or env var needs: [`docs/architecture.md`](./docs/architecture.md).

## If something breaks

| Symptom | Fix |
| --- | --- |
| No OTP | With `QUIRNA_DEV=1` it is in the API terminal. In production check Resend and restart the API after setting `RESEND_API_KEY`. |
| Mobile says create the org on the dashboard | First user signs up on the dashboard (or run `bun run cli bootstrap`), not on the phone. |
| `org has no default policy group` | Sign up / bootstrap created a default group and policy. Use the API key from that session. |
| Seed says `Stale QUIRNA_API_KEY` | Re-run `bun run cli bootstrap` or mint a key in dashboard Settings. |
| App says the SDK doesn't match | The build on the phone is older than SDK 57. Reinstall it with `bun run ios` / `bun run android` in `apps/mobile`. |
| No push on Android | Remote push needs the dev build, not Expo Go. The inbox still polls every 4 s. |
