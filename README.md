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

## Local loop

```bash
bun install
cp .env.example .env

# terminal 1
CHECKPOINT_ADMIN_TOKEN=dev-admin \
CHECKPOINT_ALLOW_INSECURE_CALLBACKS=1 \
CHECKPOINT_DEV_OTP=1 \
bun run api

# terminal 2
CHECKPOINT_ADMIN_TOKEN=dev-admin bun run cli bootstrap

# terminal 3 — bootstrap writes CHECKPOINT_API_KEY into .env. Restart if demo was already running.
# Do not pass CHECKPOINT_API_KEY=… or an old ck_… on the command line.
bun run demo

# optional: request a refund
curl -X POST http://127.0.0.1:8787/refunds -H 'content-type: application/json' -d '{"amount":"50.00"}'

# terminal 4 — Ctrl+C the old Metro first, then:
bun run mobile
```

The QR is printed in that terminal (Bun's workspace filter was hiding it). If you still cannot scan, open Expo Go → Enter URL:

`exp://192.168.0.227:8081`

On a physical phone, `apps/mobile/.env` must be `EXPO_PUBLIC_API_URL=http://<your-mac-lan-ip>:3000`. Restart Metro after changing it.

Claim an invite from bootstrap in the app (dev OTP is printed by the API and returned when `CHECKPOINT_DEV_OTP=1`). Approve with biometrics. The demo prints `executed refund` only after `verifyCallback` succeeds.

To exercise the same path without a phone (nonce only — no Face ID):

```bash
CHECKPOINT_ORG_ID=org_… bun run demo:approve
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
