/**
 * Helpers for `bun test`. The test DB is in-memory (config.dbPath) and shared
 * by every test in a file, so each test cleans up after itself with resetDb().
 * Not imported by production code.
 */
import { db } from "./db";

/** Tables that survive a reset: schema bookkeeping and the process-wide signing key cache. */
const KEEP = new Set(["schema_migrations", "platform_keys"]);

let tables: string[] | null = null;

function userTables(): string[] {
  if (tables) return tables;
  tables = (
    db
      .query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
      .all() as { name: string }[]
  )
    .map((row) => row.name)
    .filter((name) => !KEEP.has(name));
  return tables;
}

/** Empty every application table. Foreign keys are off for the duration so order does not matter. */
export function resetDb(): void {
  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    for (const table of userTables()) db.exec(`DELETE FROM "${table}";`);
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }
}
