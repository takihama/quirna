# ADR-0016: Decisions are signed at write time, over a stored canonical payload

## Status

accepted — 2026-09-13

## Context

A decision was a row — `id, approval_id, user_id, decision, created_at` — and
proved nothing beyond "this row exists in our database". Anyone with write
access to the SQLite file could turn a rejection into an approval and leave no
trace.

ADR-0014 (the signed evidence export, PR #37) settled the key model: one
platform key, a `kid` on every record, and an honest statement of what a
signature proves. It left open *how* records get signed. The export (ZUR-25)
cannot ship until they are, because an unsigned export is a CSV.

## Decision

### Sign when the decision is written, not when it is exported

`applyDecision` (`apps/api/src/approvals.ts`) now runs in one SQLite
transaction: build the payload, sign it, insert the decision with its
signature, write the audit event, flip the request status. If signing throws,
nothing is written — **no decision is ever stored unsigned**.

Signing at export time would only prove that the export matches the database
at export time, which is exactly the claim a tampered database also satisfies.

Bun's SQLite transactions are synchronous and WebCrypto is async, so
`keys.ts` gained a synchronous path: `loadKeyMaterial()` reads (or first-boot
generates) the key with `node:crypto`, and `signBytesSync` signs with a cached
`KeyObject`. Same Ed25519 key, same JWK in `platform_keys`; webhook signing
keeps using the async WebCrypto path unchanged.

### Store the exact signed bytes

`decisions` gains `signed_payload`, `signature` (base64url) and `kid`
(migration `016_decision_signatures`). `signed_payload` is the canonical JSON
that was signed, stored verbatim.

The alternative — re-deriving the payload from rows at export time — makes
every signature depend on data that legitimately changes: a policy gets
renamed, a user's email is edited, a group is deleted. Storing the bytes means
verification is `Ed25519.verify(jwk[kid], signature, signed_payload)` and
nothing else.

### What the payload carries

```json
{
  "type": "quirna.decision", "v": 1,
  "decision_id": "...", "org_id": "...", "approval_id": "...",
  "decision": "approved", "decided_at": "...",
  "decided_by": { "user_id": "...", "email": "..." },
  "request": { "kind", "identifiers", "message", "requester_id",
               "environment", "tier", "created_at" },
  "policy": { "name": "...", "paths": [[{ "group_id": "...", "n": 2 }]] },
  "outcome": "approved",
  "satisfied_path": 0
}
```

Self-contained on purpose: an auditor reading one record should not need a
second document to know who approved what, under which rule, in which
environment. `outcome` is the request status right after this decision
(`pending` for a partial approval), and `satisfied_path` is the index of the
quorum path this decision completed, or `null`. `type` and `v` domain-separate
it from webhook signing input and leave room for a v2.

Serialisation is `canonicalJson` (`apps/api/src/decision-records.ts`): keys
sorted at every level, no whitespace. For the types a payload holds — strings,
safe integers, booleans, null — this is byte-identical to RFC 8785 (JCS), so a
third party can reproduce it with any JCS library. Non-integer numbers throw
rather than risk a float formatting mismatch; identifiers are already strings.

### JWKS publishes every key that ever signed

`jwks()` used to publish only the current key, which contradicted ADR-0014:
the first rotation would have orphaned every signature made before it. It now
returns the current key plus every row in `platform_keys`.

A key supplied through `QUIRNA_SIGNING_PRIVATE_JWK` is recorded in
`platform_keys` too, with an empty `private_jwk` — the secret stays in the
environment, only the public half is kept so it survives being replaced. The
loader ignores rows with an empty `private_jwk` when picking a signing key.

## Consequences

- **Verification needs nothing from us but the JWKS.** The test
  (`decision-records.test.ts`) fetches `/v1/.well-known/jwks.json` over HTTP
  and verifies with plain WebCrypto — no Quirna code on the verifying side. It
  also checks that an edited payload and an unknown `kid` fail.
- **`platform_keys` rows must never be deleted**, and a rotated env key needs a
  new `QUIRNA_SIGNING_KID`. Reusing a `kid` (including the default `env`) for a
  different key makes older records unverifiable, because `INSERT OR IGNORE`
  keeps the first public key under that `kid`.
- **Decisions written before migration 016 are unsigned** and stay that way.
  There are no customer organizations yet, so this is dev and test data only.
  We do not backfill: signing old rows now would assert an integrity we never
  had for them.
- **Integrity, not non-repudiation.** Quirna holds the key and could sign
  anything in a customer's name (ADR-0014). Public docs must say so plainly.
- **Not decided here:** the export format, the whole-export manifest that
  proves completeness, and where the verifier ships (`@quirna/sdk`). That is
  ZUR-25.
