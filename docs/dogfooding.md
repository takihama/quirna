# Dogfooding: our own bots ask Quirna first

Quirna's own bots take actions a person would want to see first: posting as
`@getquirna`, messaging a prospect, paying for infrastructure, deploying. This
document says how each one asks Quirna before acting, which Policies the
Organization needs for that, and what can be tried locally while production is
down.

It describes a setup we intend to run. None of it is wired up yet, and the
Policies below are suggestions to configure in the Console, not code.

Vocabulary is [`CONTEXT.md`](../CONTEXT.md)'s. The rules that matter most here:
the caller never chooses who approves ([ADR-0001](./adr/0001-slack-approval-creation.md),
[ADR-0030](./adr/0030-servidor-mcp.md)), and only `approved` means go.

## The three bots and their Kinds

| Bot | Kind | What it gates |
| --- | --- | --- |
| Quirna Leads | `outreach.post` | A public post as `@getquirna` (X, LinkedIn) |
| Quirna Leads | `outreach.dm` | A direct message or cold email to a named prospect |
| Quirna CoS | `billing.pay` | Any payment: VPS, domain, a subscription, a store fee |
| Quirna Tech | `code.deploy` | Pressing the Deploy button (`production` fast-forward, ADR-0023) |

### One System per bot

Register each bot as its own **System** (Console → Users → Systems), never one
shared API Key ([ADR-0030](./adr/0030-servidor-mcp.md), "La credencial"):

| System | Kinds it may request | Environment |
| --- | --- | --- |
| Quirna Leads | `outreach.post`, `outreach.dm` | Production |
| Quirna CoS | `billing.pay` | Production |
| Quirna Tech | `code.deploy` | Production (and Staging, if a staging deploy exists) |

Scoping the Kinds means a leaked Leads key can ask for a post but never for a
payment. A System key can only ask; it can never decide, because deciding
needs a Session on an enrolled phone, biometrics and a challenge nonce.

`requester_id` is the bot's stable id (`quirna-leads`, `quirna-cos`,
`quirna-tech`), and `requester_name` its display name (`Quirna Leads`).
**Never put a human's email in `requester_id`.** With requester self-approval
off, that human could no longer approve the request, and in a one-founder
Organization nobody else could either.

## Suggested Policies

### Groups

- **Founders**: Daniel, and only Daniel for now. He is the one User who can
  decide, so every Quorum Path below is a single line, "1 of Founders".

**When to add a second approver.** Add a second User with the Approver role,
in their own Group, when any of these happens:

- someone other than Daniel can act for Quirna;
- Daniel is going to be unreachable for longer than a Policy's expiry (a
  trip, a weekend offline), so requests would otherwise just time out;
- `billing.pay` starts covering amounts large enough that one person should
  not move them alone.

Then give `billing.pay` a second Path, "1 of Founders **and** 1 of the new
Group", and add the new Group as an alternative Path on the others so either
person can unblock a post or a deploy. Until then, a request Daniel does not
answer expires, which is the correct outcome, not a gap to design around.

### What the Free Plan allows

Free allows **2 Kind Policies beside the default** (`apps/api/src/plans.ts`).
Four Kinds therefore need either Team or the default Policy as the catch-all
([ADR-0026](./adr/0026-default-policy-is-the-catch-all.md)). On Free:

- **Default Policy** (covers `outreach.post` and `outreach.dm`): 1 of Founders,
  Tier `elevated`, requester may not approve, expiry 4 h. The default Policy has
  no Condition, so a human is always asked.
- **Kind Policy `billing.pay`** and **Kind Policy `code.deploy`**: as below.

On Team, all four get their own Kind Policy:

| Kind Policy | Environment | Quorum Paths | Condition ("Require approval when") | Tier | Expiry | Requester may approve |
| --- | --- | --- | --- | --- | --- | --- |
| `outreach.post` | Production | 1 of Founders | `always` | `elevated` | 4 h | No |
| `outreach.dm` | Production | 1 of Founders | `always` | `elevated` | 24 h | No |
| `billing.pay` | Production | 1 of Founders | `always` | `critical` | 1 h | No |
| `code.deploy` | Production | 1 of Founders | `always` | `critical` | 30 min | No |
| `code.deploy` | Staging | 1 of Founders | `migrations` `>` `0` | `elevated` | 30 min | No |

Notes on the choices:

- **Start with `always`.** A Condition that does not match Auto-approves: the
  request is stored as `approved` with no Decision and never reaches a phone.
  That is the right outcome for a routine case we trust, but none of these
  four are trusted yet. **Keep `always` on all of them for about two weeks of
  real requests**, then read the Record (what was asked, what Daniel approved
  without hesitating, what he rejected) and relax them one at a time. Two
  likely candidates:
  - `billing.pay` with `amount` `≥` `100`, so smaller renewals are
    Auto-approved.
  - `outreach.dm` with `channel` `in` `email`, so only X and LinkedIn DMs ask.
- **The operators are the real ones:** `always`, `>`, `≥`, `is`, `in` (stored
  as `always`, `gt`, `gte`, `is`, `in`, `packages/shared`). `is` and `in` are
  case-insensitive, and `in` matches whole tokens of the identifier, never
  substrings (`policy.ts`, `conditionRequiresApproval`).
- **Missing or unreadable values fail closed.** If a Condition names `amount`
  and the request has no `amount`, or one that is not a number, a human is
  asked.
- **Send amounts as plain decimals with a dot** (`"26.00"`). The comparison
  strips everything but digits, `.` and `-`, so `"USD 26.00"` and `"1,234.50"`
  work, but the Argentine `"1.234,50"` reads as 1.2345.
- **Expiry is the request's lifetime** (`timeout_seconds`), not how long a bot
  waits. A deploy approved two hours later should not still be valid, so
  `code.deploy` is short. A DM can wait a day.
- **Tier**: `critical` on `billing.pay` and production `code.deploy` drives the
  red chip and push priority, and with *critical ignores quiet hours* on in
  Settings it reaches the phone at night. A caller may raise Tier per request,
  never lower it.
- **Environment**: resolution is Kind Policy for (Kind, Environment), then
  Kind Policy for (Kind, any Environment), then the default Policy, matched
  case-insensitively. A bot that forgets `environment` gets the "All" Kind
  Policy or the default.

### Identifiers each Kind should send

Identifiers are flat string key/values shown under the headline on the phone,
and they are what Conditions match on.

| Kind | `message` (the headline) | `identifiers` |
| --- | --- | --- |
| `outreach.post` | `Post on X as @getquirna` | `channel` (`x`, `linkedin`), `text` (the full post), `link` if any |
| `outreach.dm` | `DM @handle on LinkedIn` | `channel`, `recipient`, `company`, `text` |
| `billing.pay` | `Pay UpCloud 26.00 USD` | `amount` (`"26.00"`), `currency` (`"USD"`), `vendor`, `invoice` or `reason` |
| `code.deploy` | `Deploy 187b972 to production` | `sha`, `branch` (`main`), `migrations` (`"0"`), `summary` |

## All three bots call Quirna from a script

Every bot asks through `@quirna/sdk` (0.2.1 on npm), or the same HTTP API
directly, from a small script the bot runs. None of them uses `@quirna/mcp`.

The reason is where the gate lives. `quirna.approvals.require(input, { timeoutMs })`
creates the request and blocks, and the action runs on the next line only if
`decision.status === "approved"`. No model judgment sits between the answer
and the action. With MCP, whether the bot acts after `NOT AUTHORIZED` is up to
the model reading the result. That is fine for an outside agent nobody wrote a
script for, but our bots can have one.

| Bot | Kinds | The script |
| --- | --- | --- |
| Quirna Leads | `outreach.post`, `outreach.dm` | Takes the drafted text and the target, asks, and posts or sends only on `approved`. The model drafts; the script decides whether the draft goes out. |
| Quirna CoS | `billing.pay` | Asks and pays only on `approved`. Today a human pays and CoS only prepares, so this is for when CoS holds a card. |
| Quirna Tech | `code.deploy` | Asks before dispatching the Deploy workflow (ADR-0023), with `sha` and `migrations` read from git, not from the model. |

Without the SDK, it is two calls with the System's API Key as a Bearer token:
`POST /v1/approvals` with the same JSON body as `CreateApprovalInput`, then
`GET /v1/approvals/:id` until `status` leaves `pending`. Never retry the
`POST`: it has no idempotency key, so a retry asks Daniel twice.

### The gate

```ts
import { Quirna } from "@quirna/sdk";

const quirna = new Quirna({ apiKey: process.env.QUIRNA_API_KEY ?? "" });

const decision = await quirna.approvals.require(
  {
    kind: "billing.pay",
    identifiers: { amount: "26.00", currency: "USD", vendor: "UpCloud", reason: "quirna-nyc1, November" },
    message: "Pay UpCloud 26.00 USD",
    requester_id: "quirna-cos",
    requester_name: "Quirna CoS",
    environment: "Production",
    tier: "critical",
  },
  { timeoutMs: 60 * 60 * 1000 },
);

if (decision.status !== "approved") {
  throw new Error(`not paying: ${decision.status}`);
}
// pay here, and only here
```

`require` throws `QuirnaError` with `code: "wait_timeout"` if the wait gives
up before the Policy's expiry. The request is still live then; reconcile with
`approvals.get(id)` rather than creating a new one. `create` is never retried
by the SDK, so a human is never asked twice by accident.

### Until production is back

The bots run off the Mac and cannot reach an API on it. Dogfooding against the
bots waits for `api.quirna.com`. Everything below runs on the Mac alone.

## What can be tested locally now

From a checkout on the Mac (`bun install` once), with `.env` from
`.env.example`, which ships `QUIRNA_DEV=1`: OTP codes and Enroll Links print in
the API terminal and no mail is sent ([`product-shape.md`](./product-shape.md),
"Mail and local dev").

```bash
cp .env.example .env
bun run api            # :3000
bun run dashboard      # :3001, the Console
bun run site           # :3002, optional
bun run cli bootstrap  # org "Northwind Labs" on Team, alice + bob, canvas Policies;
                       # writes QUIRNA_API_KEY / QUIRNA_ORG_ID into .env
```

Then:

| What | How |
| --- | --- |
| The four Kinds and their Policies | Console → Policies: create the Kind Policies above (bootstrap puts the org on Team, so all four fit). Console → Users → Systems: register Quirna Leads / CoS / Tech, scoped to their Kinds. |
| Conditions, Auto-approve, fail-closed | Create requests with and without the subject identifier. For example `migrations: "0"` on Staging should Auto-approve; a missing `amount` should still ask. `bun run example:wait` is the template (`examples/src/wait.ts`). |
| Deciding without a phone | `bun run example:approve`: challenge → decide over HTTP with dev Sessions, the same endpoints the phone uses. |
| The SDK gate and signed webhooks | `bun run example:wait` (blocks on a decision). `bun run example:webhook`, then `curl -X POST http://127.0.0.1:8787/refunds -H 'content-type: application/json' -d '{"amount":"50.00"}'`; the example verifies the callback with `verifyCallback`. `QUIRNA_ALLOW_INSECURE_CALLBACKS=1` in `.env` allows the `http://127.0.0.1` callback. |
| A bot's gate script | Point the SDK at the local API with `QUIRNA_BASE_URL=http://127.0.0.1:3000` (the SDK reads it from the environment) and the local System's key in `QUIRNA_API_KEY`, then run the script with `bun run`. Decide on the phone (below). `bun run example:approve` decides only the request it creates itself. |
| The MCP server, for outside agents (not our bots) | `claude mcp add quirna-local --env QUIRNA_API_KEY=ck_… --env QUIRNA_BASE_URL=http://127.0.0.1:3000 -- bun run "$PWD/packages/mcp/src/bin.ts"`, then ask the agent to do something risky. |
| The phone | Same Wi-Fi, dev build installed once (`bun run ios` / `bun run android` in `apps/mobile`), then `bun run mobile`. Enroll `alice@quirna.local` with the code from the API terminal. The inbox polls, so requests appear without push. |
| The canvas data | `bun run example:seed` puts the design canvas's four requests in Pending. |
| Images build and talk | `docker compose up --build` (api, dashboard, site from the real Dockerfiles, two volumes as ADR-0021 wants). |
| Backups and restore | `QUIRNA_BACKUP_DIR=./backups bun run scripts/backup.ts` against the local database, then the local restore in [`backup-runbook.md`](./backup-runbook.md). |
| The checks | `bun run check`, `bun run typecheck`, `bun run typecheck:mobile`, `bun test`. |

## What cannot be tested locally

- **Push to a real phone.** Expo push needs an EAS build with APNs/FCM
  credentials on the `com.quirna.app` bundle id (launch TODO §4). The dev
  build polls instead.
- **Slack.** Needs a public HTTPS URL and a Slack app. `scripts/slack-oauth-setup.sh`
  can do it with a tunnel, but not on plain localhost.
- **Polar.** Checkout and the billing webhook need Polar to reach the API.
  This was done once with the sandbox and ngrok (2026-09-17); production Polar
  needs `api.quirna.com`.
- **Real email.** `QUIRNA_DEV=1` skips Resend by design. A Resend key with
  `QUIRNA_DEV=0` works locally but sends real mail.
- **Google sign-in** for an outside account, the Cloudflare edge, TLS, and
  anything in `scripts/security-scan.sh`: those are properties of the
  production host.
- **The bots themselves.** They run off the Mac and cannot reach
  `127.0.0.1:3000`.
- **`bun run example:payments`** runs locally but needs a funded Base Sepolia
  test wallet (see its README), so it is not offline.
