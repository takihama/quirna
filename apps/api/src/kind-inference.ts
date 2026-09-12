import { db } from "./db";

/**
 * Guesses the `kind` of a free-text request (a Slack message, an @mention)
 * from the org's own Kind Policies — no NLP, no fixed keyword list. A
 * policy's `kind` ("refund") or `name` ("Customer Refund") counts as a match
 * when it appears as a whole word in the text; the longest match wins so a
 * more specific policy (say "wire_transfer" over "transfer") beats a shorter
 * one nested inside it.
 *
 * Returns `undefined` when nothing matches, so callers can fall back to an
 * explicit override or an integration default.
 */
export function inferKind(orgId: string, text: string): string | undefined {
  const haystack = text.toLowerCase();
  if (!haystack.trim()) return undefined;

  const policies = db.query(`SELECT kind, name FROM kind_policies WHERE org_id = ?`).all(orgId) as {
    kind: string;
    name: string;
  }[];

  let best: { kind: string; length: number } | undefined;
  for (const policy of policies) {
    for (const candidate of [policy.kind, policy.name]) {
      const needle = candidate.trim().toLowerCase();
      if (!needle) continue;
      const pattern = new RegExp(`\\b${escapeRegExp(needle)}\\b`);
      if (pattern.test(haystack) && (!best || needle.length > best.length)) {
        best = { kind: policy.kind, length: needle.length };
      }
    }
  }
  return best?.kind;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
