#!/usr/bin/env bun
/**
 * Print public halves from a quirna.sqlite snapshot's platform_keys.
 *
 * Use after a restore drill, or to build QUIRNA_SIGNING_HISTORICAL_PUBLIC_JWKS
 * when the private for an old kid is gone. Never prints private_jwk values.
 *
 * Usage:
 *   bun run scripts/extract-signing-publics.ts ~/quirna-backups/quirna-prod-2026-09-18.sqlite
 *   bun run scripts/extract-signing-publics.ts path/to.sqlite --json-array
 */
import { Database } from "bun:sqlite";

const path = process.argv[2];
const asArray = process.argv.includes("--json-array");
if (!path) {
  console.error("usage: bun run scripts/extract-signing-publics.ts <sqlite> [--json-array]");
  process.exit(1);
}

const db = new Database(path, { readonly: true });
const rows = db
  .query(
    `SELECT kid, public_jwk, length(private_jwk) AS private_len
     FROM platform_keys ORDER BY created_at`,
  )
  .all() as { kid: string; public_jwk: string; private_len: number }[];

const publics = rows.map((row) => {
  const jwk = JSON.parse(row.public_jwk) as Record<string, unknown>;
  delete jwk.d;
  return { ...jwk, kid: row.kid, key_ops: ["verify"] };
});

if (asArray) {
  console.log(JSON.stringify(publics));
} else {
  for (const row of rows) {
    const hasPrivate = row.private_len > 0;
    console.log(`# kid=${row.kid} private_in_snapshot=${hasPrivate ? "yes" : "no (public only)"}`);
  }
  console.log(JSON.stringify(publics, null, 2));
}
