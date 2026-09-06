# Checkpoint

A calling system creates an approval; a human confirms it on their phone; Checkpoint tells the caller to execute.

The phone UI follows the Claude Design canvas ([`docs/mobile-design.md`](./docs/mobile-design.md)): Pending cards with tier, environment, countdown and policy; hold-to-confirm Approve/Reject with biometrics; Activity; Settings with language and appearance.

## Local loop (no Resend needed)

Same Wi-Fi. Expo Go **54**. From the repo root:

```bash
bun install
cp .env.example .env
cp apps/mobile/.env.example apps/mobile/.env
ipconfig getifaddr en0   # put that IP in apps/mobile/.env as EXPO_PUBLIC_API_URL
```

`.env.example` ships with `CHECKPOINT_DEV=1`: OTP codes and enroll links print in the API terminal and the phone pre-fills the dev code. Then:

```bash
bun run api
bun run dashboard
bun run mobile
```

### Test organization in one command

```bash
bun run cli bootstrap     # org "Northwind Labs", alice (admin) + bob, group, canvas policies; writes CHECKPOINT_API_KEY / CHECKPOINT_ORG_ID to .env
bun run example:seed      # the four requests from the design canvas land in Pending
```

Enroll a phone: open the app → `alice@checkpoint.local` → Continue → the code is in the API terminal (pre-filled in dev) → set a 6-digit passcode. Bob is the second approver for “Withdraw 250,000 USDC” (2 of 2).

Or create the organization by hand: Dashboard → email → Continue → organization name → Continue → code from the API terminal. Copy the API key shown once into `.env`.

### Invite someone

Dashboard → Users → New user → their email. The enroll link (`checkpoint://login?token=…`) prints in the API terminal in dev; in production it is emailed.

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

Set in `.env`: `CHECKPOINT_DEV=0`, `RESEND_API_KEY`, `CHECKPOINT_INVITE_FROM` on a verified domain (for example `Checkpoint <otp@dbboardly.com>`), `CHECKPOINT_MAIL_DOMAIN`. Optionally pin the webhook signing key with `CHECKPOINT_SIGNING_PRIVATE_JWK`.

## Slack

Requests can be created from Slack via a `/checkpoint <message>` slash command — decisions still always happen in the app, never a Slack button. See `docs/adr/0001-slack-approval-creation.md`. To connect a real Slack workspace to your local API: `bash scripts/slack-oauth-setup.sh` (walks you through creating the Slack App, a dev tunnel, and the OAuth install).

## SDK

The org sets quorum, timeout and tier in Policy. `create` never sends `approvalsRequired`; it may only raise `tier`.

```ts
const approval = await checkpoint.approvals.create({
  kind: "refund",
  identifiers: { refund_id: "re_1", amount: "50.00" },
  message: "Refund 50 USD to customer 71204", // headline on the phone
  requester_id: "support@yourname.resend.app",
  requester_name: "Billing Agent",           // optional
  environment: "Production",                 // optional
});
await checkpoint.approvals.wait(approval.id);
```

Webhook bodies now include `requester_id`, `environment` and `tier`; verify with `verifyCallback`.

## Checks

```bash
bun test                    # API, SDK, CLI
bun run typecheck:mobile    # Expo app
```

## If something breaks

| Symptom | Fix |
| --- | --- |
| No OTP | With `CHECKPOINT_DEV=1` it is in the API terminal. In production check Resend and restart the API after setting `RESEND_API_KEY`. |
| Mobile says create the org on the dashboard | First user signs up on the dashboard (or run `bun run cli bootstrap`), not on the phone. |
| `org has no default policy group` | Sign up / bootstrap created a default group and policy. Use the API key from that session. |
| Seed says `Stale CHECKPOINT_API_KEY` | Re-run `bun run cli bootstrap` or mint a key in dashboard Settings. |
| Expo Go wants a newer SDK | Use Expo Go 54. LAN IP in `EXPO_PUBLIC_API_URL`. |
| No push on Android Expo Go | Remote push needs a dev build since SDK 53. The inbox still polls every 4 s. |
