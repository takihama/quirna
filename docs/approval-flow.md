# Approval flow

A calling system creates an approval through the SDK. Quirna stores it, pushes eligible approvers, and when the request becomes terminal (approved, rejected, or timed out) the caller learns the outcome by **webhook** or **polling**.

```mermaid
sequenceDiagram
    autonumber
    actor Caller as Calling system
    participant SDK as Quirna SDK
    participant API as Quirna API
    participant Expo as Expo Push
    actor Approver as Approver (mobile)
    participant Hook as Client webhook

    Caller->>SDK: approvals.create({ kind, identifiers, message, requester_id, requester_name?, environment?, tier?, callback_url? })
    SDK->>API: POST /v1/approvals (Bearer API key)
    API->>API: Resolve policy for kind (name, tier, quorum, timeout), insert pending approval
    API-->>Expo: notifyPush() to eligible devices in the policy group
    Expo-->>Approver: "Approval needed: <message>" + approvalId
    API-->>SDK: 201 Approval (status: pending)
    SDK-->>Caller: approval.id

    par Optional: poll until decided
        Caller->>SDK: approvals.wait(id)
        loop Every 2s until status != pending
            SDK->>API: GET /v1/approvals/:id
            API-->>SDK: Approval
        end
        SDK-->>Caller: approved / rejected / timed_out
    and Approver decides
        Approver->>API: GET /v1/approvals (inbox, polled every 4s)
        API-->>Approver: pending items this user can decide
        Approver->>Approver: Hold Approve/Reject → biometric (Passcode fallback)
        Approver->>API: POST /v1/approvals/:id/challenge
        API-->>Approver: nonce (2 min TTL)
        Approver->>API: POST /v1/approvals/:id/decide { decision, nonce }
        API->>API: applyDecision() — record vote, maybe flip status
        alt Became terminal (quorum met, rejected, or later timeout)
            API->>Hook: POST callback_url (signed WebhookBody)
            Note over Hook: verifyCallback() via JWKS
        else Still pending (e.g. 1 of 2 approved)
            API-->>Expo: notifyPush() again: "1 of 2 approvals collected"
            API-->>Approver: Approval still pending
        end
    end
```

## What happens at each hop

### 1. SDK → API

`Quirna.create()` / `quirna.approvals.create()` posts `CreateApprovalInput` to `POST /v1/approvals` with the org API key.

```ts
{
  kind: "refund",
  identifiers: { refund_id: "re_1", amount: "50.00" },
  message: "Refund 50 USD",              // headline on the phone: short, imperative
  requester_id: "support@acme.com",
  requester_name: "Billing Agent",      // optional display name
  environment: "Production",            // optional label
  tier: "elevated",                     // optional; may only raise the policy's tier
  callback_url: "https://you.example/webhooks/quirna", // optional
}
```

The API resolves the org policy for `kind` (kind-specific, else org default), snapshots its name, tier, quorum and timeout onto the row, and stores `status: pending`. `tier` from the caller is merged with `maxTier(policy.tier, input.tier)`. If `callback_url` is set, it must match the org's endpoint allowlist (HTTPS unless insecure callbacks are enabled). An entry matches on the same scheme, the exact host and port, and a path equal to the entry's or below it at a `/` — never on text alone, so `https://hooks.acme.com` does not admit `https://hooks.acme.com.attacker.net`. Admins manage the list in the Console under **Webhooks** (ZUR-66); entries are validated when saved (https, no private host, no credentials, query or fragment, no duplicates), and every add and remove is an audit event.

### 2. API → mobile push

After insert, `notifyPush()` is fire-and-forget. `pushTargets()` selects devices whose users are in the policy group, have a live session and `push_enabled = 1`, have not decided yet, and are not the requester (unless the policy allows self-approval). It POSTs to Expo:

- title: `Approval needed: <message>`
- body: `<requester_name> · <environment> · <approved_count> of <required> approvals collected`
- subtitle: `Expires in <countdown>`
- data: `{ approvalId, tier }`, `channelId: "approvals"`, `categoryId: "approval"` (Review / Later actions), `priority: "high"` for critical

It runs again after every **non-terminal** approve so the remaining approvers see the updated count. Push is an alert; tapping Review opens the request, Later does nothing. The inbox itself is refreshed by polling `GET /v1/approvals` every 4 seconds.

### 3. Approver → API (decide)

Deciding is four steps, session-authenticated:

1. **Hold** Approve or Reject for 900 ms on the phone (releasing early cancels).
2. **Biometric** on device (`LocalAuthentication`) — not verified server-side. If the phone has no biometrics enrolled, or the OS prompt is cancelled, the local 6-digit **Passcode** is asked instead (never sent to the API).
3. **`POST /v1/approvals/:id/challenge`** — API issues a nonce (2 minute TTL).
4. **`POST /v1/approvals/:id/decide`** `{ decision: "approved" | "rejected", nonce }` — API consumes the nonce and records the vote. The phone then shows the Receipt.

Any eligible reject immediately terminals the request as `rejected`. Approvals count toward `policy.required_approvals`; the request stays `pending` until the quorum is met.

A background job every 10 seconds calls `expireTimeouts()`. Past `timeout_at` with no terminal decision becomes `timed_out`.

### Who decided? (Bob vs Alice)

The API never trusts the client to name the approver. The decide body has no `user_id` or email — only `{ decision, nonce }`. Identity is the **session Bearer token**.

When Bob taps Approve:

1. The phone sends `Authorization: Bearer <Bob's session token>` (SecureStore, issued at OTP login).
2. `requireSession()` hashes the token, looks it up in `sessions`, and loads that row's `user_id` → Bob.
3. `applyDecision(session.user, …)` inserts `decisions.user_id = Bob`.

Alice cannot “claim to be Bob.” Her token writes Alice. If she is not in the policy group, she gets `403 not eligible`. If she reuses Bob’s challenge nonce, it fails: nonces are stored as `(approval_id, user_id, nonce_hash)` and consumed against the **session’s** user.

Org API keys cannot decide. Create uses the API key; challenge/decide require a user session.

```mermaid
sequenceDiagram
    participant Phone as Bob's phone
    participant API as Quirna API
    participant DB as sessions / decisions

    Phone->>API: POST /v1/approvals/:id/decide<br/>Authorization: Bearer ses_bob<br/>{ decision, nonce }
    API->>DB: hash(ses_bob) → sessions.user_id
    DB-->>API: user = Bob
    API->>API: consumeChallenge(Bob, approval, nonce)
    API->>DB: INSERT decisions (user_id = Bob)
    Note over API: decided_by is Bob, not a name from the body
```

**Where impersonation is real:** whoever holds Bob’s session token *is* Bob.

- Steal the phone / SecureStore / intercept the token → approve as Bob.
- Read Bob’s email OTP → mint a new session as Bob.
- Skip Face ID or the Passcode. Both run only on the device and are not sent to the server. `examples/src/approve-once.ts` decides with HTTP: challenge, then decide. The “biometric challenge” is a 2-minute nonce proving a recent `POST /challenge` from that same session.

Sessions last 30 days. There is no device-bound key or server-verified biometric.

### 3b. Phone → API (Activity)

`GET /v1/activity` (session) lists terminal requests the user was nominated for or decided on, newest first, with `my_decision`. It powers the Activity screen and never includes pending rows.

### 4. API → caller

Only a **terminal** status notifies the caller (approved, rejected, or timed out). Intermediate votes do not.

```mermaid
flowchart LR
    pending["pending"]
    approved["approved"]
    rejected["rejected"]
    timed_out["timed_out"]

    pending -->|"quorum of approvals"| approved
    pending -->|"any eligible reject"| rejected
    pending -->|"timeout_at elapsed"| timed_out

    approved --> notify["Webhook and/or wait() returns"]
    rejected --> notify
    timed_out --> notify
```

Two ways to hear about it — they can be used together:

| Path | How | When to use |
| --- | --- | --- |
| **Webhook** | Create with `callback_url`. On terminal, API POSTs a signed `WebhookBody`, retried with backoff until a 2xx (7 attempts over ~3h45m) — see "Delivery and retries" below. | Event-driven callers that expose an HTTPS endpoint on the org allowlist. |
| **Polling** | `quirna.approvals.wait(id)` loops `GET /v1/approvals/:id` every 2s (15 min default). | Scripts, demos, or when you do not want a public callback. `get(id)` is the one-shot version. |

Webhook body (timeouts are mapped to `decision: "rejected"`):

```ts
{
  approval_id, kind, identifiers, message,
  requester_id, environment, tier,
  decision: "approved" | "rejected",
  decided_by, decided_at, event_id, timestamp
}
```

Headers: `x-quirna-signature`, `x-quirna-timestamp`, `x-quirna-event-id`, `x-quirna-key-id`. Verify with `verifyCallback(rawBody, headers, jwksOrUrl)` against `GET /v1/.well-known/jwks.json` (Ed25519, ±5 min timestamp skew).

**Delivery and retries** (`apps/api/src/callbacks.ts`): the first attempt fires as soon as the request turns terminal. A non-2xx response, a network error, or a 10s timeout counts as a failure and schedules the next attempt with growing backoff — 30s, 2m, 10m, 30m, 1h, 2h — for **7 attempts over ~3h45m**, after which the webhook is marked exhausted and not retried. The 10s poll loop in `index.ts` picks up due retries (`dueCallbackRetries()`). Every attempt carries the **same `event_id`** (`<approval_id>:<decided_at>`) with a fresh timestamp and signature, so receivers should dedupe on `event_id` and answer 2xx quickly. The audit log records `callback_attempted` / `callback_failed` (with `attempt` and `next_attempt_at`) / `callback_succeeded` / `callback_exhausted` per request; the row itself keeps `callback_attempts`, `callback_next_attempt_at`, `callback_delivered_at`, `callback_exhausted`. An exhausted webhook is deliberately **not** surfaced to the Organization (no badge, no email) — the audit trail is the record, and callers who need certainty poll with `wait()`.

**Signed decision records** ([ADR-0016](./adr/0016-signed-decision-records.md)): every decision is signed with the platform key in the same transaction that stores it. `decisions.signed_payload` holds the exact canonical JSON that was signed (`type: "quirna.decision"`, `v: 1`, who decided, the request, the policy paths, `outcome`, `satisfied_path`), `signature` is Ed25519 base64url over its UTF-8 bytes, and `kid` picks the key from `GET /v1/.well-known/jwks.json`, which keeps publishing retired keys. A valid signature proves the record was not altered after Quirna wrote it. It does not prove Quirna could not have signed something false, because Quirna holds the key. Orgs get these records out through the evidence export ([docs/evidence-export.md](./evidence-export.md), ADR-0017): JSON Lines with a signed manifest on Team, unsigned on Free, plus a CSV.

```mermaid
flowchart TB
    create["SDK create()"]
    api["API stores pending"]
    push["Expo push to policy group"]
    decide["Mobile: hold → biometric (passcode fallback) → challenge → decide"]
    terminal{"Terminal?"}
    webhook["POST callback_url if set"]
    poll["SDK wait() / get()"]

    create --> api --> push --> decide --> terminal
    terminal -->|yes| webhook
    terminal -->|yes| poll
    terminal -->|no, still pending| decide
```
