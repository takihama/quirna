# Evidence export

How an Organization gets its approval record out of Quirna, and how anyone
else can check that record wasn't changed. The design is in
[ADR-0017](./adr/0017-evidence-export.md). The keys and what a signature
proves are in [ADR-0014](./adr/0014-signed-evidence-export.md) and
[ADR-0016](./adr/0016-signed-decision-records.md).

## Getting it

Console → Settings → **Evidence export**. Pick a range and download:

| File | Who | What it is |
| --- | --- | --- |
| `.jsonl`, signed | Team | Every approval, decision and audit event in the range, with a signed manifest. This is the evidence. |
| `.jsonl`, unsigned | Free | The same records with `signature` and `kid` set to `null`. Useful for your own tooling, but it proves nothing to a third party. |
| `.csv` | every plan | One row per request, for reading in a spreadsheet. Not evidence. |

Only **admins** and **auditors** can export. One file covers at most **366
days**, and an Organization can run **10 exports per hour**. Nothing is ever
deleted (ADR-0014): to get more than a year, export several ranges.

The same thing over HTTP, with a Console session token:

```
GET /v1/dashboard/export?format=jsonl&from=2026-01-01&to=2026-12-31
Authorization: Bearer <session token>
```

`from` is inclusive and `to` is exclusive. A bare date means UTC midnight, and
a bare `to` date covers that whole day. Requests are selected by `created_at`.
The response header `x-quirna-export-signed` says whether the file is signed.

## What's in the file

JSON Lines: one JSON object per line, each ending in `\n`, in this order.

1. `{"type":"header", "format":"quirna.export", "v":1, "org_id", "org_name", "from", "to", "generated_at", "signed"}`
2. For each request in the range, oldest first:
   - `{"type":"approval", "approval":{…}}`: kind, identifiers, message,
     requester, environment, tier, final status, `auto_approved`, the policy
     name and quorum paths as they were when the request was created, and the
     timestamps.
   - `{"type":"decision", "decision_id", "approval_id", "signed_payload", "signature", "kid"}`
     for each decision. `signed_payload` is the exact JSON signed when the
     decision was recorded: who decided, the request, the policy, the resulting
     `outcome`, and which quorum path (`satisfied_path`) it completed.
   - `{"type":"audit_event", …}` for each event on that request: created,
     notified, reminded, decided, timed_out, callback attempts, and so on.
3. Organization-level audit events in the range (`approval_id: null`), such as
   Slack installs, plan limits and earlier exports.
4. `{"type":"manifest", "signed_payload", "signature", "kid"}`, always the
   last line. Its payload holds `sha256` (hex, over the UTF-8 bytes of every
   line above it, newlines included), `lines`, `counts`, `org_id`, `from`,
   `to` and `generated_at`.

Signatures are Ed25519, encoded as base64url. `kid` selects the key in
`https://api.quirna.com/v1/.well-known/jwks.json`. That endpoint keeps
publishing retired keys, so old exports stay verifiable.

## Verifying it

### With the SDK

```ts
import { verifyExport } from "@quirna/sdk";
const evidence = await verifyExport(await readFile(path, "utf8"));
```

It throws a `QuirnaError` whose `code` says what failed.

### Without any Quirna code

For an auditor who would rather not install our package. It needs Node 20+
(or Bun or Deno), with no dependencies. Save it as `verify-quirna-export.mjs`
and run `node verify-quirna-export.mjs <file.jsonl>`:

```js
import { readFile } from "node:fs/promises";

const JWKS_URL = "https://api.quirna.com/v1/.well-known/jwks.json";
const text = await readFile(process.argv[2], "utf8");
const lines = text.slice(0, -1).split("\n");
const manifestLine = JSON.parse(lines.at(-1));
const manifest = JSON.parse(manifestLine.signed_payload);

// 1. The manifest hash covers every byte above it.
const body = text.slice(0, text.length - lines.at(-1).length - 1);
const digest = Buffer.from(
  await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)),
).toString("hex");
if (digest !== manifest.sha256 || manifest.lines !== lines.length - 1) {
  throw new Error("file does not match its manifest: a line was changed, added or removed");
}

// 2. Every signature verifies against Quirna's public keys.
const { keys } = await (await fetch(JWKS_URL)).json();
async function verify({ kid, signature, signed_payload }) {
  if (!signature) throw new Error("unsigned record: this export is not evidence");
  const jwk = keys.find((k) => k.kid === kid);
  if (!jwk) throw new Error(`unknown key ${kid}`);
  const key = await crypto.subtle.importKey("jwk", jwk, "Ed25519", false, ["verify"]);
  const ok = await crypto.subtle.verify(
    "Ed25519",
    key,
    Buffer.from(signature, "base64url"),
    new TextEncoder().encode(signed_payload),
  );
  if (!ok) throw new Error(`bad signature (kid ${kid})`);
}

await verify(manifestLine);
let decisions = 0;
for (const line of lines.slice(1, -1).map((l) => JSON.parse(l))) {
  if (line.type !== "decision") continue;
  await verify(line);
  const payload = JSON.parse(line.signed_payload);
  if (payload.decision_id !== line.decision_id || payload.approval_id !== line.approval_id) {
    throw new Error(`decision ${line.decision_id} carries another record's payload`);
  }
  decisions += 1;
}
console.log(`OK: ${manifest.counts.approvals} requests, ${decisions} signed decisions, ${manifest.from} → ${manifest.to}`);
```

## What a valid export proves

**It proves** that Quirna produced this file and that nothing in it was
changed, added, removed or reordered afterwards. It also proves that each
decision reads exactly as it did when it was recorded.

**It does not prove:**

- **That the person behind an account is who the account says.** That depends
  on the org's sign-in (Google, email OTP) and device enrolment.
- **That Quirna couldn't have signed something false.** Quirna holds the
  signing key. This is integrity, not a third-party notary.
- **That the range holds every request the org ever made.** It holds every
  request Quirna had recorded in that range when `generated_at` was stamped.
- **What happened before decision signing existed** (migration 016). Those
  decisions export with `signed_payload: null` and fail verification.

A request's policy **condition** (for example, `amount > 1000`) is not
snapshotted on the request, so the export does not include it. The quorum
paths are included, and for auto-approved requests the `auto_approved` audit
event records the condition that let it through.
