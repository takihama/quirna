# The 60-second demo

The Layer 0 demo in [`plan-distribucion.md`](./plan-distribucion.md): one
minute that fits in a DM, an email, the Site and a pitch. It is built on
[`examples/agentic-payments`](../examples/agentic-payments/README.md). Every
line on screen below is what that example, the phone and the Console actually
show today. Nothing is mocked and nothing is staged that the code does not do.

The story: an agent tries to buy a resource, gets `402 Payment Required`, and
asks Quirna before it pays. A human approves on their phone. Only then does the
x402 payment run (0.01 test USDC on Base Sepolia, against
`https://x402.org/protected`, so nothing of value moves). The Console's Record
shows the evidence.

## What the code does in those 60 seconds

1. `src/demo.ts` fetches the resource with no wallet, gets `402`, and `quote()`
   keeps the test-USDC option.
2. `src/quirna.ts` calls `quirna.approvals.create` with:
   - Kind `agent.payment`
   - message `Pay 0.01 USDC for an agent purchase`
   - identifiers `amount`, `resource`, `recipient`, `network`, `payment_id`
   - Requester `purchasing-agent` ("Purchasing Agent")
   - Environment `Testnet`, Tier `elevated`
   - a `callback_url`

   With no Kind Policy for `agent.payment`, the org's default Policy decides
   who is asked.
3. The process does not poll. It serves `POST /webhooks/quirna`, verifies the
   callback with `verifyCallback`, handles each `event_id` once, and pays only
   out of `awaiting_approval`.
4. On `approved`, `pay()` signs exactly the quote the approver saw. On
   anything else, no funds are sent.

## Shot list

The terminal sits on the left at about 80 columns with a large font, and the
phone on the right, in frame the whole time. The Console comes in as a cut at
the end.

| Time | On screen | Detail |
| --- | --- | --- |
| 0:00–0:05 | **Terminal**: the banner `🤖 AGENTIC PAYMENT DEMO`, `Quirna · x402 · Base Sepolia`, then `🤖 Agent wants to access:` `https://x402.org/protected` | Start recording before pressing Enter, so the first line is typed live. |
| 0:05–0:11 | **Terminal**: `💳 Payment required` with the rows `Amount 0.01 USDC`, `Network`, `Recipient 0x…` (shortened) | The consequence, on screen: an agent about to move money. |
| 0:11–0:17 | **Terminal**: `🔐 Quirna approval requested`, then the spinner `⏸ Waiting for human approval in Quirna...` | The shot to hold, per the example's README. The agent is stopped. |
| 0:17–0:22 | **Phone**: the push `Approval needed`, body `Pay 0.01 USDC for an agent purchase`. Tap it. | Android, on production with an EAS build (see Recording notes). |
| 0:22–0:32 | **Phone, Approval Request detail**: the headline, the `elevated` Tier chip, `Requested by` Purchasing Agent, `Environment` Testnet, `Expires in` countdown, `Parameters` with `amount`, `recipient`, `network`, `resource` | Let the amount and the recipient be readable for a beat. That is what the human is saying yes to. |
| 0:32–0:37 | **Phone**: press and hold **Approve** (`Hold to confirm`, 900 ms), the biometric prompt `Verify your identity to sign this decision in Quirna`, the fingerprint, then the **Receipt**: `Approved` with the action title and time | Real phone only. |
| 0:37–0:47 | **Terminal**, continuing on its own: `✅ Approved by human`, `⚡ Executing x402 payment...`, `✅ 0.01 USDC sent` with `sepolia.basescan.org/tx/0x…`, `📦 Resource unlocked` and the resource's first line, `🤖 Agent continues.` | Settlement on Base Sepolia takes a few seconds. A dry run first keeps this inside the slot. |
| 0:47–0:56 | **Console → Record**: the new row at the top (`agent.payment`, approved, Purchasing Agent, the Policy, the signature), then open its drawer: the Decision (who, when) and the identifiers | The evidence. This is what an auditor would ask for. |
| 0:56–1:00 | **Terminal footer**: `Agent → Approval → Execution → Audit` and `Nothing moves until someone says yes.` End card: quirna.com | The tagline, exactly as written. |

Alternative ending (a second take, not the main cut): reject instead. The
terminal ends with `❌ Payment rejected` and `No funds were sent.`

## Narration

144 words, about 58 seconds at a calm pace. It opens on the consequence, not
the category.

> Your agent just hit a paywall, and it holds a wallet. In a second it will
> send money to an address it found on the internet. Nothing moves until
> someone says yes. So the agent asks Quirna first: what it wants to pay, how
> much, and to whom. The request lands on my phone with the amount, the
> recipient and the network. The agent can't pick who approves; the Policy
> does. I hold to confirm, my fingerprint checks it's me, and Quirna signs my
> decision. Only then does the payment go through: one cent of test USDC on
> Base Sepolia, and the agent gets what it paid for. Had I rejected it,
> nothing would have moved. In the Console, the Record shows who asked, who
> approved, when, and the signature that proves it. Quirna: where a person
> says yes, and the proof they did.

Each claim is something the code does:

- **"The agent can't pick who approves":** `CreateApprovalInput` has no approver
  or quorum field.
- **"Quirna signs my decision":** Decisions are signed when written
  (ADR-0016), after a biometric check on the phone and a challenge nonce.
- **"nothing would have moved":** `settle()` pays only on `approved`.

Don't add "attested device" or anything about SSO: neither exists (ZUR-54).

## Recording notes

### It is recorded on production, so it waits for the relaunch

The demo is recorded against production (`api.quirna.com`, `console.quirna.com`),
not localhost: real domains on screen, a real push, and a Record row that
anyone can check against the public JWKS. Production is down at the time of
writing, so recording waits for the relaunch. There is no local fallback.

Ordered pre-flight: [dogfood-readiness.md](dogfood-readiness.md).

On production you need:

- the example's `.env`: `QUIRNA_API_KEY` from a System (Console → Users →
  Systems → **Register system**; the key is shown once), `PUBLIC_URL` (an ngrok
  or cloudflared https tunnel to port 8787) and `WALLET_PRIVATE_KEY`;
- the tunnel's `/webhooks/quirna` URL allowlisted in Console → Webhooks;
- an approver enrolled on the Android phone below.

### Push: Android first

The push at 0:17 needs an EAS build with FCM credentials on
`com.quirna.app`, not Expo Go. Record on an Android phone running a
`preview` or `production` build. Before recording day, walk the checklist in
[`android-fcm-demo.md`](./android-fcm-demo.md) (verify FCM V1 still on EAS,
re-enroll after relaunch, confirm Console shows push on). The full FCM/Play
walk-through is [`play-console-runbook.md`](./play-console-runbook.md).
iOS would need an APNs key first (launch TODO §4); until one exists, an
iPhone gets no push and would miss that shot.

### On recording day

- **Set up the faucet wallet that day.** Generate a throwaway key (the
  example's README has the one-liner), fund it with Base Sepolia USDC at
  faucet.circle.com and put it in `WALLET_PRIVATE_KEY`. No test ETH is needed.
  The x402 quote, the payment and the basescan link are real.
- **A real phone.** Hold to confirm and the fingerprint prompt need hardware.
- **One dry run first.** It fetches Quirna's signing keys and warms up
  settlement.

### Polish

- Default Policy, or a Kind Policy for `agent.payment` with "1 of Founders",
  so the right person is asked. `elevated` comes from the request itself.
- Set the phone to Dark to match the Site and the Console canvases, and turn
  on Do Not Disturb for everything else.
- Record the narration separately and lay it over the cut; the terminal's
  short pauses between lines are deliberate so viewers can read along.
