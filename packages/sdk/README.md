# @quirna/sdk

Human approval for anything your code is about to do. Official client for the
[Quirna](https://quirna.com) API.

Your code asks for permission; a named human approves it on a device Quirna can
attest; the decision comes back signed and keeps an audit trail. No approve
button ever lives in email, chat, or a dashboard.

```sh
npm install @quirna/sdk
```

## Ask, and wait for an answer

```ts
import { Quirna } from "@quirna/sdk";

const quirna = new Quirna(); // reads QUIRNA_API_KEY

const decision = await quirna.approvals.require({
  kind: "refund",
  identifiers: { refund_id: "re_123", amount: "250.00", currency: "USD" },
  message: "Refund 250.00 USD",
  requester_id: "billing-agent",
});

if (decision.status !== "approved") throw new Error("not approved");
```

`require` blocks until a human answers — up to 15 minutes by default, tunable
with `{ timeoutMs }`. That suits a script, a job, or an agent. It does not suit
an HTTP handler with a user waiting on the other end: for that, use a webhook.

## Ask, and get called back

```ts
await quirna.approvals.create({
  kind: "refund",
  identifiers: { refund_id: "re_123" },
  message: "Refund 250.00 USD",
  requester_id: "billing-agent",
  callback_url: "https://api.example.com/hooks/quirna",
});
```

Quirna POSTs to `callback_url` once the request is decided. Verify it before
acting on it — the signature is what makes the decision evidence:

```ts
import { verifyCallback } from "@quirna/sdk";

const raw = await req.text(); // the raw body, before any JSON parsing
const body = await verifyCallback(raw, req.headers);

if (body.decision === "approved") execute(body.identifiers.refund_id);
```

`verifyCallback` checks the Ed25519 signature against Quirna's published JWKS,
rejects a timestamp more than five minutes from your clock, and fails closed on
anything it cannot verify. It caches the key set and refetches only when it
sees a key id it doesn't recognize, so rotation needs nothing from you.

## Configuration

| Variable | Default |
| --- | --- |
| `QUIRNA_API_KEY` | — required, or pass `{ apiKey }` |
| `QUIRNA_BASE_URL` | `https://api.quirna.com` |

## API

- `approvals.create(input)` — create a request, return immediately
- `approvals.get(id)` — fetch its current state
- `approvals.wait(id, options?)` — poll until it leaves `pending`
- `approvals.require(input, options?)` — `create` + `wait`
- `verifyCallback(rawBody, headers, jwksOrUrl?)` — verify a signed callback
- `fetchJwks(baseUrl?)` — fetch the signing key set

Every failure throws a `QuirnaError` carrying `status` and a stable `code`
(`wait_timeout`, `bad_signature`, `timestamp_skew`, `unknown_key`, …).

Runs on Node 20+, Bun, Deno, workers and browsers: `fetch` and WebCrypto only,
no dependencies. (`verifyCallback` needs Ed25519 in WebCrypto — Node 18 lacks
it.)

## License

MIT
