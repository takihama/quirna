# ADR-0014: The signed evidence export — one platform key, a `kid` on every record, and no retention window

## Status

accepted — 2026-09-12

## Context

The reason someone keeps an approval log is to hand it to a third party later:
an auditor, a customer's security review, a post-incident write-up. That reader
is not logged into the Console and has no reason to trust a CSV we produced — a
CSV is a text file, and anyone can edit a text file.

So the export has to answer a question the Console does not: *did Quirna
actually record this, or did the person showing it to me type it?* That is a
signature question, and the pieces to answer it already exist in the codebase:

- `apps/api/src/keys.ts` holds an Ed25519 key pair with a `kid`, persisted in
  `platform_keys`, generated on first use (or supplied through
  `config.signingPrivateJwk` / `config.signingKid`).
- The public half is already served at `/v1/.well-known/jwks.json` as JWKS
  (`alg: EdDSA`, `use: sig`) — publicly reachable, no auth.
- `signWebhook` already signs outbound callbacks with that same key, and
  `verifyWebhookSignature` is the verifier we ship to consumers.

What is *not* settled is the design of the export itself. `signed_export` exists
today only as a plan flag on the Team tier (`apps/api/src/plans.ts`), which
gates a feature nobody has built yet. Two questions have to be answered before
building it, because both are expensive to reverse once records are in
customers' hands.

Separately, `retention_months` (default 24) sits in `OrgSettings`. ADR-0002
marked it **stored only** — the Console renders it because the canvas draws it,
and nothing enforces it. That is a loose end this ADR has to close rather than
inherit.

## Decision

### One platform key, not a key per Organization

Records are signed with the **platform** key — the same key that signs webhooks
— not with a per-org key.

A per-org key sounds stronger and is weaker in the way that matters. The
auditor's problem is *distribution*: to check a signature they need the public
key, and they need to have gotten it from somewhere they trust. One key means
one well-known URL that anyone can fetch, cache, and compare across customers —
and a customer's claim is checkable by a reader who has never heard of that
customer. Per-org keys mean the verifier has to be told which key belongs to
which org, by us, over the same channel carrying the thing being verified. That
is a circle.

The property a per-org key would add is that org A cannot forge a record for
org B. But neither org holds a private key in either design — **we** sign, in
both. A per-org key protects against nothing in the threat model and multiplies
the key material to rotate, publish, and never lose.

`org_id` is inside the signed payload. Cross-org forgery would require the
platform private key, which is exactly what the single-key design already
protects.

### Every record carries the `kid`

Each exported record embeds the `kid` of the key that signed it, the same way
`signWebhook` returns one. Not the key, not a URL: the identifier.

This is what makes rotation survivable. The signature on a record exported in
2026 has to stay checkable in 2029, after the key has rotated — so the record
has to say *which* key, and the JWKS endpoint has to keep publishing retired
public keys (`platform_keys` already keeps every row; only the newest is used
for signing). Without a `kid`, rotating the platform key silently invalidates
every record ever exported, and we would find out from an auditor.

This mirrors [ADR-0004](./0004-system-key-rotation.md), where Systems hold up to
two active keys: overlap, then explicit deprecation. Same reasoning, one level
up.

### What the signature proves, and what it does not

Worth writing down, because this is the sentence a customer will paraphrase to
their auditor and it should not be paraphrased into something false.

**It proves:** this exact byte sequence was produced by the holder of the
platform private key, and has not been altered since. If a record says Ana
approved `deploy:api` at 14:03 and the signature verifies, then Quirna emitted
that statement — nobody edited the CSV afterwards.

**It does not prove:**

- **That Ana is Ana.** The signature attests to our record of the decision, not
  to the identity behind it. That chain is Google sign-in / SSO
  ([ADR-0003](./0003-google-sign-in.md)) and device registration, and it is only
  as strong as the org's own account hygiene.
- **That the export is complete.** A signature per record says each record is
  genuine; it says nothing about a record that was left out. Completeness needs
  the export as a whole to be signed too (a manifest over the record ids and the
  time range), which is part of the design — but a reader who checks only
  per-record signatures is not checking for omission, and should be told so.
- **That we could not have signed something false.** We hold the key. A
  signature raises tampering from "edit a text file" to "compromise the signing
  key", which is the honest claim. It is not a third-party notary and must not
  be sold as one.
- **When it was signed.** The signing input carries our timestamps; Ed25519 does
  not add a trusted clock.

### No retention window — limit the download instead

Approval records are kept **indefinitely**. There is no expiry job and no
`retention_months` enforcement.

Deleting a customer's audit trail on a schedule is a destructive default in a
product whose entire value is that the trail exists. The failure mode is
asymmetric: keeping too much costs storage — an approval record is a few hundred
bytes, and the meter that matters (`requests_per_month`) already caps how fast
they arrive — while deleting too much is unrecoverable at exactly the moment
someone needs it.

The pressure retention would have relieved is the **export**, not the storage:
an unbounded range on a big org is a slow query and a large file. So the limits
go on the download — a bounded time range per export, pagination, and the Team
gate that already exists — rather than on what we keep.

`retention_months` therefore stays what ADR-0002 made it: **stored, never
enforced**. Since this ADR makes that permanent rather than pending, the Console
must stop presenting it as a setting that does something. Either drop it from
the UI or label it as not enforced; leaving a dial that implies data is being
deleted on a schedule, when nothing is, is worse than not having it.

## Consequences

- `platform_keys` becomes **the** thing to back up. Losing the private key does
  not break sign-in, approvals, or the product — it breaks every signature ever
  issued, retroactively and permanently. This raises the stakes on the SQLite
  backup story still open in `docs/production-launch-todo.md` §2, and it is the
  strongest argument yet for supplying the key through
  `config.signingPrivateJwk` in production rather than letting the row be
  generated on first boot into a container's disk.
- **Retiring a key is not the same as deleting it.** Rotation must keep old
  public keys in JWKS forever. Any future "clean up old keys" impulse is a
  correctness bug, and the `platform_keys` rows and the JWKS handler should say
  so in a comment.
- **The verifier is a deliverable, not a footnote.** A signature nobody can
  check is decoration. `verifyWebhookSignature` already exists and
  `@quirna/sdk` already ships to npm ([ADR-0012](./0012-sdk-publishing.md)); the
  export verifier belongs in the same place, plus a copy-pasteable snippet the
  customer can hand to their auditor.
- **Signing is a Team feature; the audit trail is not.** Free orgs still get the
  full record and an unsigned export. Making evidence itself paid in a product
  sold on evidence would be the wrong line to draw — what Team buys is the
  third-party-checkable form of it.
- **`audit_export` and `export_destination`** (ADR-0002's other stored-only
  settings) are still not implemented. This ADR covers the on-demand download,
  not a push pipeline to an external destination.
- Not decided here: the file format (CSV plus a sidecar of signatures vs. JSON
  Lines with the signature inline), and whether the whole-export manifest is
  signed separately or as a trailing record. Both are implementation choices
  that do not change anything above.
