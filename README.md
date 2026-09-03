# Checkpoint

A calling system creates an approval; a human confirms it on their phone; Checkpoint tells the caller to execute.

## Local loop

Same Wi-Fi. Expo Go **54**. From the repo root:

```bash
bun install
cp .env.example .env
cp apps/mobile/.env.example apps/mobile/.env
ipconfig getifaddr en0   # put that IP in apps/mobile/.env as EXPO_PUBLIC_API_URL
```

Set `RESEND_API_KEY` and `CHECKPOINT_INVITE_FROM` (verified domain, e.g. `otp@dbboardly.com`). Then:

```bash
bun run api
bun run dashboard
bun run mobile
```

### Create the organization

Dashboard → email (for example `alice@kiratenee.resend.app`) → Continue → organization name → Continue. The code arrives in the Resend inbox. After you enter it, you are the admin.

Copy the API key shown once and put it in `.env` as `CHECKPOINT_API_KEY` and `CHECKPOINT_ORG_ID` from the org you just created (or mint one later with the CLI).

### Invite someone

Dashboard → Users → New user → their email. They sign in on mobile or dashboard with that email and the code from Resend.

### Examples

`bun run example:wait` — creates a refund and waits until someone decides.

`bun run example:webhook` — listens on :8787, then:

```bash
curl -X POST http://127.0.0.1:8787/refunds \
  -H 'content-type: application/json' \
  -d '{"amount":"50.00"}'
```

Raise N in dashboard Policies if more than one person must approve.

## SDK

The org sets N. `create` does not send `approvalsRequired`.

```ts
const approval = await checkpoint.approvals.create({
  kind: "refund",
  identifiers: { refund_id: "re_1", amount: "50.00" },
  message: "Refund 50 USD",
  requester_id: "support@yourname.resend.app",
});
await checkpoint.approvals.wait(approval.id);
```

## If something breaks

| Symptom | Fix |
| --- | --- |
| No OTP | Check the Resend inbox. Restart the API after setting `RESEND_API_KEY`. |
| Mobile says create the org on the dashboard | First user signs up on the dashboard, not on the phone. |
| `org has no default policy group` | Sign up created a default group and policy. Use the API key from that session. |
| Expo Go wants a newer SDK | Use Expo Go 54. LAN IP in `EXPO_PUBLIC_API_URL`. |
