import { db } from "./db";

export type OrgSummary = { id: string; name: string };

export function getOrg(orgId: string): OrgSummary | null {
  return (
    (db.query(`SELECT id, name FROM orgs WHERE id = ?`).get(orgId) as OrgSummary | undefined) ??
    null
  );
}

/**
 * Every Organization an email belongs to, oldest first — the same email may
 * be a separate User in several orgs, so sign-in shows a picker.
 */
export function orgsForEmail(email: string): OrgSummary[] {
  return db
    .query(
      `SELECT o.id, o.name FROM users u JOIN orgs o ON o.id = u.org_id
       WHERE u.email = ? ORDER BY o.created_at ASC`,
    )
    .all(email) as OrgSummary[];
}
