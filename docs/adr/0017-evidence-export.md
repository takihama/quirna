# ADR-0017: The evidence export is JSON Lines with a signed manifest; Free gets it unsigned

## Status

accepted — 2026-09-13

## Context

ADR-0014 settled the keys and what a signature proves. ADR-0016 made every
decision signed as it is written. Neither shipped a way to get the record out:
there was no export endpoint, and `signed_export` was a plan flag gating
nothing. ZUR-25 is that endpoint. ADR-0014 left four questions open, and
ZUR-25 contradicted ADR-0014 on a fifth.

## Decision

### Free gets the export, unsigned

ZUR-25 said Free has no export at all. ADR-0014 said Free gets an unsigned
export. **ADR-0014 wins.** An org can always get its own record out. Team
buys the form a third party can check, not access to the data. Locking a
customer's own audit trail behind payment, in a product sold on that trail,
is the wrong line.

In practice both plans download the same JSON Lines. On Free every `signature`
and `kid` is `null`, on decisions that were in fact signed at write time and on
the manifest. Upgrading and re-exporting yields the same history, signed. The
Console labels the Free download "unsigned" and says where signatures come from.
`verifyExport` rejects an unsigned file (`unsigned_export`) rather than
passing it with a flag someone might not check.

### JSON Lines as the evidence, CSV as a separate convenience

The evidence file is JSON Lines (format in `packages/sdk/src/types.ts`,
`ExportLine`; guide in `docs/evidence-export.md`): a header, each approval
followed by its decisions and audit events, org-level events, then a manifest
as the last line.

The alternative in ADR-0014, a CSV plus a sidecar of signatures, makes the
verifier join two files, and CSV has no single canonical byte form. JSON Lines
can be streamed, and each decision line carries its `signed_payload` verbatim
(ADR-0016), so verifying needs no canonicalisation.

The CSV is one row per request. It is a separate download, and the Console
says outright that it is not evidence. Cells are quoted, and a leading
`= + - @` is prefixed with `'`: `message` and `identifiers` come from the
requester, and a CSV opened in Excel must not run their formulas.

### The manifest is a hash over bytes, signed as the last line

The manifest's `signed_payload` is canonical JSON (the `canonicalJson` from
ADR-0016). It carries a SHA-256 over the exact UTF-8 bytes of every line
before it, plus the line count, per-type counts, org and range.

This covers the gap ADR-0014 named: per-record signatures cannot show that a
record was left out. Hashing the bytes rather than a list of ids also catches
an edited approval or audit-event line. Those lines are not signed on their
own, because only decisions are signed at write time. Reordering or dropping a
line breaks the hash; recomputing the hash breaks the manifest signature. Both
cases are tested in `evidence-export.test.ts`.

The manifest is a line in the same file, not a second file, so evidence can't
be separated from its proof.

### Range 366 days, 10 exports per org per hour

One file covers at most 366 days, which is one SOC 2 audit period including a
leap year. Longer spans take several exports. Bare dates are UTC days, and a
bare `to` includes that whole day, so `2026-01-01`–`2026-12-31` is the full
year. The range defaults to the last 30 days.

The rate limit is 10 exports per Organization per hour, through the existing
in-process limiter. An export scans up to a year and builds the file in memory.
That is fine at current volume and is the first thing to revisit (streaming the
response) if an org's year stops fitting comfortably in memory.

### Admins and auditors only

Exporting is limited to `admin` and `auditor`, the role that exists for this.
Approvers and viewers can read requests in the Console, but not take the whole
record out in one file. Every export writes an org-level `exported` audit
event (who, format, range, signed), which shows up in later exports.

## Consequences

- **`@quirna/sdk` gains `verifyExport` and the `Export*` wire types.** The
  published package now owns the export format, just as it owns the webhook
  shape (ADR-0012). A format change is an SDK version bump. The v1 header and
  manifest carry `v` so a verifier can refuse versions it doesn't know.
- **The auditor doesn't need our package.** `docs/evidence-export.md` has a
  standalone script (WebCrypto only, Node 20+) that was run against a real
  export, and against a tampered one.
- **Policy conditions are not in the export.** `approval_requests` snapshots
  the policy name and quorum paths, not the condition, and exporting the
  *current* condition would misstate history. For auto-approvals, the
  `auto_approved` audit event records the condition that let the request
  through. Snapshotting the condition on every request is a separate change.
- **Ordering uses `rowid` as the tie-breaker**, not the random ids, so events
  in the same millisecond keep insertion order and the file reads in the
  order things happened.
- **Decisions from before migration 016** export with `signed_payload: null`
  and fail verification, which is correct.
- **Not built:** push-streaming to a destination (the removed `audit_export`
  setting), SIEM formats, or scheduled exports.
