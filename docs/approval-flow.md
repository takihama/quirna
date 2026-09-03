# Approval flow

A calling system creates an approval through the SDK. Checkpoint stores it, pushes eligible approvers, and when the request becomes terminal (approved, rejected, or timed out) the caller learns the outcome by **webhook** or **polling**.

```mermaid
sequenceDiagram
    autonumber
    actor Caller as Calling system
    participant SDK as Checkpoint SDK
    participant API as Checkpoint API
    participant Expo as Expo Push
    actor Approver as Approver (mobile)
    participant Hook as Client webhook

    Caller->>SDK: approvals.create({ kind, identifiers, message, requester_id, callback_url? })
    SDK->>API: POST /v1/approvals (Bearer API key)
    API->>API: Resolve policy for kind, insert pending approval
    API-->>Expo: notifyPush() to devices in the policy group
    Expo-->>Approver: "Approval needed" + approvalId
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
        Approver->>Approver: Local biometric
        Approver->>API: POST /v1/approvals/:id/challenge
        API-->>Approver: nonce (2 min TTL)
        Approver->>API: POST /v1/approvals/:id/decide { decision, nonce }
        API->>API: applyDecision() — record vote, maybe flip status
        alt Became terminal (quorum met, rejected, or later timeout)
            API->>Hook: POST callback_url (signed WebhookBody)
            Note over Hook: verifyCallback() via JWKS
        else Still pending (e.g. 1 of 2 approved)
            API-->>Approver: Approval still pending
        end
    end
```

## What happens at each hop

### 1. SDK → API

`Checkpoint.create()` / `checkpoint.approvals.create()` posts `CreateApprovalInput` to `POST /v1/approvals` with the org API key.

```ts
{
  kind: "refund",
  identifiers: { refund_id: "re_1", amount: "50.00" },
  message: "Refund 50 USD",
  requester_id: "support@acme.com",
  callback_url: "https://you.example/webhooks/checkpoint", // optional
}
```

The API resolves the org policy for `kind` (kind-specific, else org default), snapshots quorum and timeout onto the row, and stores `status: pending`. If `callback_url` is set, it must match the org's endpoint allowlist (HTTPS unless insecure callbacks are enabled).

### 2. API → mobile push

After insert, `notifyPush()` is fire-and-forget. It looks up Expo push tokens for devices whose users are in the policy group, then POSTs to Expo:

- title: `Approval needed`
- body: the approval `message`
- data: `{ approvalId }`

Push is an alert. The inbox itself is refreshed by polling `GET /v1/approvals` every 4 seconds.

### 3. Approver → API (decide)

Deciding is three steps, session-authenticated:

1. **Biometric** on device (`LocalAuthentication`) — not verified server-side.
2. **`POST /v1/approvals/:id/challenge`** — API issues a nonce (2 minute TTL).
3. **`POST /v1/approvals/:id/decide`** `{ decision: "approved" | "rejected", nonce }` — API consumes the nonce and records the vote.

Any eligible reject immediately terminals the request as `rejected`. Approvals count toward `policy.required_approvals`; the request stays `pending` until the quorum is met.

A background job every 10 seconds calls `expireTimeouts()`. Past `timeout_at` with no terminal decision becomes `timed_out`.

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
| **Webhook** | Create with `callback_url`. On terminal, API POSTs a signed `WebhookBody` once. | Event-driven callers that expose an HTTPS endpoint on the org allowlist. |
| **Polling** | `checkpoint.approvals.wait(id)` loops `GET /v1/approvals/:id` every 2s (15 min default). | Scripts, demos, or when you do not want a public callback. `get(id)` is the one-shot version. |

Webhook body (timeouts are mapped to `decision: "rejected"`):

```ts
{
  approval_id, kind, identifiers, message,
  decision: "approved" | "rejected",
  decided_by, decided_at, event_id, timestamp
}
```

Headers: `x-checkpoint-signature`, `x-checkpoint-timestamp`, `x-checkpoint-event-id`, `x-checkpoint-key-id`. Verify with `verifyCallback(rawBody, headers, jwksOrUrl)` against `GET /v1/.well-known/jwks.json` (Ed25519, ±5 min timestamp skew). Delivery is a single attempt; there is no retry loop.

```mermaid
flowchart TB
    create["SDK create()"]
    api["API stores pending"]
    push["Expo push to policy group"]
    decide["Mobile: biometric → challenge → decide"]
    terminal{"Terminal?"}
    webhook["POST callback_url if set"]
    poll["SDK wait() / get()"]

    create --> api --> push --> decide --> terminal
    terminal -->|yes| webhook
    terminal -->|yes| poll
    terminal -->|no, still pending| decide
```
