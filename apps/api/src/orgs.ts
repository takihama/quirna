import { audit } from "./audit";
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

/**
 * The Owner (ADR-0028): the Org admin who signed the organization up. Owns
 * Billing and closing the org; everything else an Org admin can do too.
 * Empty only for an org nobody has been invited into yet.
 */
export function ownerOf(orgId: string): string {
  const row = db.query(`SELECT owner_user_id FROM orgs WHERE id = ?`).get(orgId) as
    | { owner_user_id: string }
    | undefined;
  return row?.owner_user_id ?? "";
}

export function isOwner(orgId: string, userId: string): boolean {
  const owner = ownerOf(orgId);
  return owner !== "" && owner === userId;
}

/** Called when the first admin joins an org, so signup needs no extra step. */
export function claimOwnershipIfUnowned(orgId: string, userId: string): void {
  db.query(`UPDATE orgs SET owner_user_id = ? WHERE id = ? AND owner_user_id = ''`).run(
    userId,
    orgId,
  );
}

/**
 * Hand the organization to another Org admin. Only the current owner may,
 * and only to someone who can already run the org and is not on their way
 * out — a transfer to an account that is about to be anonymized would leave
 * the org ownerless in thirty days.
 */
export function transferOwnership(
  orgId: string,
  actorId: string,
  toUserId: string,
): { ok: true } | { error: string; status: number } {
  if (!isOwner(orgId, actorId)) {
    return { error: "only the owner can transfer the organization", status: 403 };
  }
  if (toUserId === actorId) return { error: "you already own this organization", status: 409 };
  const target = db
    .query(`SELECT role, deleted_at, deletion_requested_at FROM users WHERE id = ? AND org_id = ?`)
    .get(toUserId, orgId) as
    | { role: string; deleted_at: string; deletion_requested_at: string }
    | undefined;
  if (!target || target.deleted_at) return { error: "not found", status: 404 };
  if (target.role !== "admin") {
    return { error: "ownership can only go to an Org admin", status: 409 };
  }
  if (target.deletion_requested_at) {
    return { error: "that person is deleting their account", status: 409 };
  }
  db.query(`UPDATE orgs SET owner_user_id = ? WHERE id = ?`).run(toUserId, orgId);
  audit(orgId, "org.ownership_transferred", { from_user_id: actorId, to_user_id: toUserId });
  return { ok: true };
}
