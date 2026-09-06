import { isTier, type PolicySnapshot, type Tier } from "@checkpoint/shared";
import { db, type PolicyRow } from "./db";

export function tierOf(value: unknown): Tier {
  return isTier(value) ? value : "routine";
}

export function resolvePolicy(
  orgId: string,
  kind: string,
): PolicySnapshot | { error: string } {
  const kindPolicy = db
    .query(
      `SELECT group_id, name, tier, required_approvals, requester_can_approve, timeout_seconds
       FROM kind_policies WHERE org_id = ? AND kind = ?`,
    )
    .get(orgId, kind) as PolicyRow | undefined;

  const row =
    kindPolicy ??
    (db
      .query(
        `SELECT group_id, 'Default policy' AS name, tier, required_approvals, requester_can_approve, timeout_seconds
         FROM org_default_policies WHERE org_id = ?`,
      )
      .get(orgId) as PolicyRow | undefined);

  if (!row) {
    return { error: "org has no default policy group; refuse to page nobody" };
  }

  const group = db
    .query(`SELECT id FROM groups WHERE id = ? AND org_id = ?`)
    .get(row.group_id, orgId);
  if (!group) {
    return { error: "policy group does not exist" };
  }

  const memberCount = (
    db
      .query(`SELECT COUNT(*) AS n FROM group_memberships WHERE group_id = ?`)
      .get(row.group_id) as { n: number }
  ).n;
  if (memberCount < 1) {
    return { error: "policy group has no members; refuse to page nobody" };
  }

  return {
    group_id: row.group_id,
    name: row.name?.trim() || kind,
    tier: tierOf(row.tier),
    required_approvals: row.required_approvals,
    requester_can_approve: row.requester_can_approve === 1,
    timeout_seconds: row.timeout_seconds,
  };
}

export function isRequester(user: { id: string; email: string }, requesterId: string): boolean {
  return user.id === requesterId || user.email === requesterId;
}

export function isEligible(
  user: { id: string; email: string },
  requesterId: string,
  groupId: string,
  requesterCanApprove: boolean,
): boolean {
  const member = db
    .query(
      `SELECT 1 FROM group_memberships WHERE group_id = ? AND user_id = ?`,
    )
    .get(groupId, user.id);
  if (!member) return false;
  if (requesterCanApprove) return true;
  return !isRequester(user, requesterId);
}
