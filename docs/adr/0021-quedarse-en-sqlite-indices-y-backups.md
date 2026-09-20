# ADR-0021: Stay on SQLite; fix the indexes and back it up

## Status

accepted — 2026-09-16

> **Operationally, §2 below describes the intended design, not what runs.**
> Backups are driven by host cron, not a Coolify scheduled task, and land in
> `/var/backups/quirna` rather than a second volume — because the scheduled
> task was never created and this was found on 2026-09-17 with production
> holding no snapshots at all. `VACUUM INTO` and `integrity_check` are
> unchanged. [`docs/backup-runbook.md`](../backup-runbook.md) is the
> authority on what is wired up, how to verify it, and how to restore; it
> also has the steps to converge back to this ADR.

## Context

The trigger was a request to migrate the whole API from SQLite to Postgres.
The reason given was ergonomic: a Postgres instance is easier to query than a
file, and TypeORM is familiar. That is a real preference, and it is worth
saying plainly why it did not survive contact with the code.

`apps/api` is the only consumer of the database: 138 SQL call sites across
~30 files, 19 of them tests. All of them use `bun:sqlite`, which is
**synchronous** — `db.query(...).get()`, `.all()`, `.run()`, `claimed.changes`
in `callbacks.ts:110`, and a synchronous `db.transaction()` in
`approvals.ts:506` that writes the decision, its signature, the audit event
and the callback as one unit.

Every Postgres driver is async. So the migration is not a driver swap: every
one of those 138 call sites takes an `await`, every function containing one
becomes `async`, and that cascades up through the routes, `policy.ts`,
`kind-inference.ts` and `evidence-export.ts`. The synchronous transaction is
rewritten as async `BEGIN`/`COMMIT` with explicit connection handling. The 19
test files lose `config.dbPath = ":memory:"` and `resetDb()`'s sweep of
`sqlite_master`, so `bun test` starts requiring a live Postgres in CI. And
`apps/api/package.json`, which today has **zero external dependencies** by
deliberate choice (ADR-0010), gains a driver and probably an ORM.

### What the scale numbers actually say

SQLite is not the ceiling here, and it is worth being precise about why.

- **Writes.** SQLite in WAL does on the order of thousands of small
  transactions per second. One approval lifecycle is ~5 writes (the request,
  the decision, its signature, the audit event, the callback). At 1,000
  approvals/day that is ~0.06 writes per second — four to five orders of
  magnitude below the limit. This is not "not yet"; at realistic B2B volume
  it never arrives.
- **Reads.** With no network hop, SQLite reads faster than a Postgres on
  another host. Adding a round-trip per query would have made the API
  *slower* at this size, not faster.
- **The real find.** `migrations.ts` declared **zero** indexes. The only ones
  that existed were implicit, behind `PRIMARY KEY` and `UNIQUE`. Meanwhile
  the code filters on `token_hash` (5 tables, every authenticated request and
  every SDK call) and `org_id` (45 sites) — all full table scans. Because
  `bun:sqlite` is synchronous, one slow scan blocks the event loop for every
  other in-flight request. Those scans would have been just as slow in
  Postgres. The bottleneck was never the engine.

### Where the data actually lives

`data/quirna.sqlite` sits on a Docker volume on the Coolify VPS with **no
backup at all**, holding signed decisions (ADR-0016) — the thing the product
promises does not get lost. That, not scale and not the engine, was the
genuine risk this work found.

Querying production was the other stated motivation, and Postgres does not
solve it: a self-hosted Postgres also lives on the VPS, and reaching it from
a laptop still means an SSH tunnel or an exposed 5432 — which, for a database
holding private signing keys, is exactly what we do not want. The access
story is the same in both engines: `ssh` for ad-hoc debugging, and the admin
endpoints and evidence export (ADR-0017) for everything else.

## Decision

**Stay on SQLite.** Do not migrate to Postgres, and do not adopt an ORM.
Instead: add the missing indexes, and back the database up.

### 1. Indexes (migration `017_hot_path_indexes`)

Seven, additive, no existing migration touched:

- `token_hash` on `sessions`, `api_keys`, `system_keys`, `invites`,
  `magic_links` — value lookups on the auth path.
- `org_id` on `approval_requests` and `audit_events` — the only two tables
  that grow without bound.

`org_id` is deliberately **not** indexed on the other tables. Those that
declare `UNIQUE (org_id, ...)` — `users`, `groups`, `kind_policies`,
`org_settings`, `org_default_policies` — already use that composite index via
its leading column; verified with `EXPLAIN QUERY PLAN`. The four that still
scan on `org_id` (`api_keys`, `invites`, `otps`, `endpoint_allowlist`) are
bounded-size credential and config tables, so a scan stays cheap. This is a
known and accepted gap, not an oversight; revisit it if any of them starts
growing per-request.

Verified: all 7 queries moved from `SCAN` to `SEARCH ... USING INDEX` against
a populated copy of the database.

### 2. Backups (`scripts/backup.ts`)

Hourly, driven by a Coolify scheduled task, keeping 168 snapshots (7 days).
The database is under a megabyte, so the frequency is free and it puts the
RPO at one hour instead of one day.

`VACUUM INTO` is the only correct way to copy a live SQLite database: it
takes a read transaction, so the snapshot is consistent while the API is
writing, and it produces a single defragmented file with no `-wal`/`-shm`
sidecars. Verified by snapshotting while 1,269 writes landed concurrently.

It is a Bun script, not a shell script calling `sqlite3`: the runtime image
is `oven/bun:1.4-slim`, which has no `sqlite3` binary, and `bun:sqlite` is
already there. No new dependency (ADR-0010).

The snapshot is read back and `PRAGMA integrity_check`ed before it counts,
and discarded if it fails — so rotation can never retire a good snapshot in
favour of a broken one. A backup nobody verified is not a backup.

Snapshots go to `/app/backups`, a **second volume**, never a subdirectory of
`quirna-data`: a snapshot sharing a volume with its source dies in the same
accident it exists to survive.

### 3. Off-site is step 2, and it has a deadline

For now the snapshot stays on the same VPS. This is worth being honest about:
it covers a bad migration, an accidental `DELETE`, an app bug, a redeploy that
eats the volume — the *most likely* causes of data loss in a small system. It
does **not** cover the VPS dying, the disk failing, or the host being
compromised. It covers the probable, not the catastrophic.

`age` encryption is deliberately **not** in this step. Against an attacker who
already has the VPS it buys nothing — the live database is right there — and
it would only add key management. But the latch is wired: `backup.ts` reads
`QUIRNA_BACKUP_REMOTE` and exits non-zero, because off-site upload is not
implemented and nobody should be able to set that variable and believe
snapshots are leaving the host. When it is implemented, encryption to
`QUIRNA_BACKUP_AGE_RECIPIENT` is mandatory before the file leaves: the
snapshot holds session and API-key hashes and the private signing keys in
`platform_keys`.

**Trigger: off-site backups stop being optional before the closed-beta cohort
(ADR-0031) generates real approvals.** While the data is ours and seeded by
hand, losing it is an annoyance; with third-party signed decisions in it, it
is the product. Intended destination: Cloudflare R2 (already on Cloudflare for
the domain; free egress makes restoring cheap), 30-day lifecycle rule on the
bucket rather than logic in the script.

### 4. What reopens this decision

Written down so it is not re-litigated by intuition in three months. Only
these count:

1. **A second API instance is needed.** This is the one true wall: SQLite is
   one process writing one file, and two containers cannot share it safely.
   It arrives long before any throughput limit.
2. **An external service needs to read the database directly.**
3. **Writes block the event loop and the indexes are already exhausted.**

"I am more comfortable with psql" is explicitly **not** a trigger. Local
querying is solved today by any GUI that opens a `.sqlite` file (TablePlus,
DBeaver, Beekeeper) or by `sqlite3` on the VPS for production — the same
method in both places, which is what we want.

## Consequences

- The 138 call sites stay synchronous; `bun test` keeps using `:memory:` and
  stays at ~1.7s for 195 tests with no service dependency in CI.
- `apps/api` keeps its zero-dependency property.
- A new manual step in the Coolify panel (the scheduled task and the second
  volume), which adds to the panel debt already tracked in ADR-0011.
- Backups are on the same host until the trigger above fires. This is a known,
  dated gap, not an accident.
- `synchronous` is left at the SQLite default (`FULL`). The write volume does
  not justify relaxing it for throughput we do not need.

## Restore drill

Run on 2026-09-16 against a populated copy, not just documented:

1. `bun run scripts/backup.ts` → snapshot written and integrity-checked.
2. Copy the snapshot into place as `quirna.sqlite`.
3. Open it and run `migrate()` as the API does at boot — a no-op on a current
   snapshot; 17 migrations recorded.
4. `PRAGMA integrity_check` → `ok`; `PRAGMA foreign_key_check` → empty.
5. Row counts intact across `orgs`, `users`, `groups`, `approval_requests`,
   `decisions`, `audit_events`, `platform_keys`, `system_keys`.
6. **A signed decision (ADR-0016) still verifies after the restore**, checked
   with Ed25519 against the `public_jwk` in the restored `platform_keys`.
   This is the property that matters most: a restore that loses signature
   validity would restore the rows and destroy the evidence.

To restore in production: stop the api container, copy the chosen snapshot
over `data/quirna.sqlite` (removing any `-wal`/`-shm` left beside it), start
the container. `migrate()` runs at boot and is a no-op on a current snapshot.
