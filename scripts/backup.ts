/**
 * Snapshot the SQLite database (ADR-0021).
 *
 * Run by a Coolify scheduled task inside the api container, hourly:
 *   bun run scripts/backup.ts
 *
 * `VACUUM INTO` is the only correct way to copy a live SQLite database: it
 * takes a read transaction, so it is consistent even while the API is
 * writing, and it writes a single defragmented file with no -wal/-shm
 * sidecars to keep alongside it. Copying the file with `cp` while the
 * process is running would not be safe.
 *
 * The snapshot lands in QUIRNA_BACKUP_DIR, which must be a *different*
 * volume from the one holding the database — a snapshot that shares a
 * volume with its source dies in the same accident it exists to survive.
 *
 * This is deliberately a Bun script and not a shell script using sqlite3:
 * the runtime image is oven/bun:slim, which has no sqlite3 binary, and
 * bun:sqlite is already there. No new dependency (ADR-0010).
 */
import { Database } from "bun:sqlite";
import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const dbPath = Bun.env.QUIRNA_DB_PATH ?? "data/quirna.sqlite";
const backupDir = Bun.env.QUIRNA_BACKUP_DIR ?? "backups";
/** Hourly for 7 days. The database is well under a megabyte, so this is free. */
const keep = Number(Bun.env.QUIRNA_BACKUP_KEEP ?? 168);

/**
 * Off-site upload is step 2 of ADR-0021 and is not built yet. The variable is
 * read here on purpose: it fails loudly rather than letting someone set it
 * and believe snapshots are leaving the VPS when they are not. When it is
 * implemented, encryption is not optional — the snapshot contains session and
 * API-key hashes and the private signing keys in `platform_keys`, so it must
 * be encrypted to QUIRNA_BACKUP_AGE_RECIPIENT before it leaves the host.
 */
const remote = Bun.env.QUIRNA_BACKUP_REMOTE;
if (remote) {
  console.error(
    "QUIRNA_BACKUP_REMOTE is set but off-site upload is not implemented (ADR-0021, step 2).\n" +
      "Unset it, or implement the upload — it must encrypt to QUIRNA_BACKUP_AGE_RECIPIENT first.",
  );
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const name = `quirna-${stamp}.sqlite`;
const dest = join(backupDir, name);

mkdirSync(backupDir, { recursive: true });

const source = new Database(dbPath, { readonly: true });
source.query("VACUUM INTO ?").run(dest);
source.close();

// A snapshot nobody verified is not a backup: read it back before we count it
// as one, and delete it if it is corrupt so rotation cannot retire a good
// snapshot in favour of a broken one.
const snapshot = new Database(dest, { readonly: true });
const integrity = (snapshot.query("PRAGMA integrity_check").get() as { integrity_check: string })
  .integrity_check;
snapshot.close();

if (integrity !== "ok") {
  rmSync(dest, { force: true });
  console.error(`backup failed integrity_check (${integrity}); snapshot discarded`);
  process.exit(1);
}

// Rotate: keep the newest `keep` snapshots. Names sort chronologically because
// the timestamp is ISO-8601, so lexicographic order is chronological order.
const snapshots = readdirSync(backupDir)
  .filter((file) => file.startsWith("quirna-") && file.endsWith(".sqlite"))
  .sort();
const stale = snapshots.slice(0, Math.max(0, snapshots.length - keep));
for (const file of stale) rmSync(join(backupDir, file), { force: true });

const size = statSync(dest).size;
console.log(
  JSON.stringify({
    event: "backup.ok",
    file: name,
    bytes: size,
    kept: Math.min(snapshots.length, keep),
    pruned: stale.length,
  }),
);
