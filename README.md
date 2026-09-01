# Checkpoint

Developer-first human approval for sensitive actions. A calling system creates a request; humans confirm it on their phone; Checkpoint delivers a platform-signed callback; the caller executes.

Soft HITL: Checkpoint does not run the refund. Face ID unlocks the decision. The webhook is what is signed.

## Repo

```
apps/api        Bun.serve + bun:sqlite
apps/cli        seed / invite / policy / allowlist / api keys
apps/demo       fake refund originator (create + verified webhook)
apps/mobile     Expo inbox (SDK 54 / Expo Go)
packages/sdk    create, get, verifyCallback
packages/shared types
```

## How to test (phone loop)

Same Wi-Fi on Mac and phone. Expo Go **54** (this app is SDK 54). Four terminals from the repo root.

### 1. Once per machine

```bash
bun install
cp .env.example .env
cp apps/mobile/.env.example apps/mobile/.env
```

In `apps/mobile/.env` put your Mac LAN IP, not localhost:

```bash
ipconfig getifaddr en0
# then: EXPO_PUBLIC_API_URL=http://192.168.x.x:3000
```

`.env` at the repo root is already enough for API + demo (`CHECKPOINT_DEV_OTP=1`, insecure callbacks). Bootstrap will write `CHECKPOINT_API_KEY` into it.

### 2. Terminal 1 — API

```bash
bun run api
```

Leave it running. OTP codes print here when you log in.

### 3. Terminal 2 — bootstrap (once, or after wiping the DB)

```bash
CHECKPOINT_ADMIN_TOKEN=dev-admin bun run cli bootstrap
```

This creates the org, Alice/Bob, default policy, and an API key. It writes `CHECKPOINT_API_KEY` and `CHECKPOINT_ORG_ID` into `.env`. Copy from the JSON:

- `alice.email` → `alice@demo.test`
- invite → `1234` when `CHECKPOINT_DEV_OTP=1` (already in `.env`)
- do **not** type `CHECKPOINT_API_KEY=…` by hand (the `…` from older docs is invalid)

If you already had a session from an older bootstrap, **sign out** and claim the invite from this JSON. Inbox only shows requests for the org you are logged into. A later `bootstrap` reuses the first "Demo Fintech" org instead of creating a second one.

### 4. Terminal 3 — demo (refund originator)

```bash
bun run demo
```

No `CHECKPOINT_API_KEY=…` on this command — it must read the key bootstrap just wrote. You should see `demo originator listening on http://127.0.0.1:8787`.

### 5. Terminal 4 — mobile

Ctrl+C any old Metro first.

```bash
bun run mobile
```

Scan the QR, or in Expo Go → Enter URL → `exp://<your-lan-ip>:8081` (printed in this terminal). Restart Metro after any change to `apps/mobile/.env`.

### 6. Log in on the phone

1. Email: `alice@demo.test`
2. Invite: `1234` (local; the field is prefilled)
3. OTP: six digits printed in the **API** terminal (also returned in the claim response when `CHECKPOINT_DEV_OTP=1`)

### 7. Create a refund, then decide

On the Mac:

```bash
curl -X POST http://127.0.0.1:8787/refunds \
  -H 'content-type: application/json' \
  -d '{"amount":"50.00"}'
```

Inbox should show **Refund $50.00**. Open it → Deny or Approve at the bottom → Face ID / device biometrics.

Success: demo terminal prints `executed refund` only after the signed webhook verifies. Several curls = several inbox rows (they stay until someone decides or they time out).

### If something breaks

| Symptom | Fix |
| --- | --- |
| `Header Authorization has invalid value: Bearer …` | You passed the README placeholder. Run `bun run demo` with no key on the command line. |
| `org has no default policy group` | Stale API key. Re-bootstrap, then restart demo **without** an old `CHECKPOINT_API_KEY=ck_…`. |
| Inbox empty after a successful curl | You are logged into a different org than the demo API key. Account shows the org id — it must match `CHECKPOINT_ORG_ID` in `.env`. Sign out and use the latest invite. |
| Inbox jumps down and up | Fixed: silent poll no longer triggers pull-to-refresh. Pull down only when you want a manual refresh. |
| App cannot reach API | Phone and Mac on the same Wi-Fi. `EXPO_PUBLIC_API_URL` must be the LAN IP, not `127.0.0.1`. Restart Metro. |
| Expo Go asks for a newer SDK | This project is SDK 54. Use Expo Go 54, not a newer store build. |
| No QR | The URL is printed above Metro. Type `exp://…:8081` in Expo Go. |

Without a phone (nonce only, no Face ID):

```bash
bun run demo:approve
```

```bash
bun test
```

Postgres + Docker Compose is later. SQLite is the local stand-in.

## CLI

```bash
bun run cli seed --name "Acme"
bun run cli invite --org org_… --email you@acme.test
bun run cli group create --org org_… --name payments-ops
bun run cli group add --group grp_… --user usr_…
bun run cli policy default --org org_… --group grp_…
bun run cli allowlist add --org org_… --prefix https://payments.example/hooks/
bun run cli apikey mint --org org_… --name payments
```
