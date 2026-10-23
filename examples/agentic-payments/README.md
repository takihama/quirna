# Agentic payment, gated by Quirna

An AI agent wants to pay for a resource. The payment is blocked until a human
approves it on their phone in Quirna, and then it executes.

```text
Agent → HTTP 402 → Quirna approval → human taps Approve → x402 payment → resource
```

Built for a 10–20 second screen recording. It runs on Base Sepolia with test
USDC, against the public x402 test resource `https://x402.org/protected`
(0.01 USDC), so nothing of value can move.

## Who does what

Quirna never touches the money. It decides whether the agent may continue.

| This app | Quirna |
| --- | --- |
| wallet and private key | the approval request |
| the x402 payment | the human decision |
| executing after a yes | the signed callback |
| | the audit trail |

## Flow

1. **Agent**: `GET` the resource with no wallet and get `402 Payment Required`.
   `quote()` keeps only the test-USDC option on Base Sepolia.
2. **Quirna**: `approvals.create({ …, callback_url })`. The payment is stored
   in memory as `awaiting_approval`. Nothing blocks or polls: the process stays
   up only to serve the callback.
3. **Callback**: `POST /webhooks/quirna`. The raw body goes to `verifyCallback`.
   Each `event_id` is handled once, and a payment moves only out of
   `awaiting_approval`, so a retried callback can't pay twice. The handler
   acknowledges first and pays after.
4. **Executor**: on `approved`, `pay()` signs exactly the quote the human saw
   and retries the resource with the payment header. On anything else, no
   funds are sent.

```text
payment_required → awaiting_approval → executing → completed
                                     ↘ rejected   ↘ failed
```

| File | Role |
| --- | --- |
| `src/demo.ts` | the story: agent attempt, approval request, `settle()` on the decision |
| `src/payments.ts` | x402: `quote()` (no keys) and `pay()` (the wallet) |
| `src/quirna.ts` | what the approver sees on the phone |
| `src/server.ts` | the callback endpoint, the pending-payment `Map`, the dedupe `Set` |
| `src/ui.ts` | terminal output |

## Setup

You need a Quirna org with at least one approver enrolled on the phone app. The
request uses Kind `agent.payment`. With no Policy for that Kind, it falls back
to the org's default Policy.

1. **API key**: in the Console, Users → Systems → **Register system**. The
   signing key is shown once; put it in `QUIRNA_API_KEY`.
2. **A public URL for the callback.** Quirna only calls back to https on a
   public host. Tunnel the demo's port:

   ```bash
   ngrok http 8787            # or: cloudflared tunnel --url http://localhost:8787
   ```

   Then allowlist the URL in Console → Webhooks, for example
   `https://abc123.ngrok-free.app/webhooks/quirna`. A quick tunnel gets a new
   hostname on every run, so a static ngrok domain saves re-allowlisting it.
3. **A throwaway test wallet** with Base Sepolia USDC:

   ```bash
   bun -e 'import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
   const k = generatePrivateKey(); console.log(k, privateKeyToAddress(k))'
   ```

   Fund the address at <https://faucet.circle.com> (Base Sepolia, USDC). You
   don't need test ETH: the x402 facilitator submits the transfer.
4. `cp .env.example .env` and fill it in.

## Run

```bash
bun run demo                   # from this directory
bun run example:payments       # or from the repo root
```

Approve on the phone. The terminal continues on its own:

```text
⏸  Waiting for human approval in Quirna...

✅ Approved by human

⚡ Executing x402 payment...

✅ 0.01 USDC sent
   sepolia.basescan.org/tx/0x…

📦 Resource unlocked
   Protected Content — Your payment was successful! Enjoy this banger song.

🤖 Agent continues.

Agent → Approval → Execution → Audit
```

Reject instead, and it ends with `❌ Payment rejected · No funds were sent.`

## Recording

- Do one dry run first. The first run fetches Quirna's signing keys, and the
  settlement on Base Sepolia takes a few seconds.
- Keep the terminal around 80 columns with a large font, and put the phone in
  frame next to it. The shot to hold is the `⏸ Waiting…` spinner, then the
  push notification, then the Approve tap.
- The short pauses between lines are deliberate so viewers can read along.
  They don't slow the payment itself.

## Not here on purpose

There's no database, queue, auth or UI. Pending payments live in a `Map` and
are lost on restart. A real executor would persist them and pay from a
wallet with its own spending limits. Quirna's approval is the decision, not
a substitute for those limits.
