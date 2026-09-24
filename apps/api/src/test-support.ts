/**
 * Helpers for `bun test`. The test DB is in-memory (config.dbPath) and shared
 * by every test in a file, so each test cleans up after itself with resetDb().
 * Not imported by production code.
 */
import { db } from "./db";
import { resetRateLimits } from "./rate-limit";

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

/**
 * Empty every application table, and the state that lives outside them.
 * Foreign keys are off for the duration so order does not matter.
 *
 * The rate limiter is a process-wide Map, not a table, and `bun test` shares
 * one process between test files. Left alone it counts every sign-in the
 * whole suite performs against one window — 20 requests per 10 minutes for
 * `POST /v1/auth/otp/request`, all under the key `anonymous`, since no test
 * sends an `x-forwarded-for`. Test 21 got a 429, so `dev_otp` came back
 * undefined, so the token did, and the next call answered 401 — a failure
 * that names neither the limiter nor the test that filled it, and that moves
 * to whichever test happens to be 21st. Adding three tests was enough to make
 * CI red while the same suite passed on a laptop, because Bun spreads files
 * across processes by machine.
 */
export function resetDb(): void {
  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    for (const table of userTables()) db.exec(`DELETE FROM "${table}";`);
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }
  resetRateLimits();
}
