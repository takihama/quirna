import {
  type ConditionOp,
  canApprove,
  isUserRole,
  type PolicyCondition,
  type PolicyPath,
  type Tier,
  type UserRole,
} from "@quirna/shared";
import { matchesPrefix, normalizePrefix } from "./allowlist";
import { audit } from "./audit";
import { config } from "./config";
import { db, type GroupRow, type OrgRow, type PolicyRow, type UserRow } from "./db";
import { id, nowIso } from "./ids";
import { isOwner } from "./orgs";
import { checkLimit } from "./plans";
import { conditionOpOf, normalizePaths, parsePaths, tierOf } from "./policy";

export function findOrgByName(name: string): OrgRow | undefined {
  return db
    .query(`SELECT id, name, created_at FROM orgs WHERE name = ? ORDER BY created_at ASC`)
    .get(name) as OrgRow | undefined;
}

export function findGroupByName(orgId: string, name: string): GroupRow | undefined {
  return db
    .query(`SELECT id, org_id, name, created_at FROM groups WHERE org_id = ? AND name = ?`)
    .get(orgId, name) as GroupRow | undefined;
}

/**
 * Scoped lookups. Every one of these takes `orgId` first and filters on it:
 * an id that belongs to another Organization must read as "not found", never
 * as someone else's row, so routes ask here instead of querying by id alone.
 */
export function findGroup(orgId: string, groupId: string): GroupRow | undefined {
  if (!groupId) return undefined;
  return db
    .query(`SELECT id, org_id, name, purpose, created_at FROM groups WHERE id = ? AND org_id = ?`)
    .get(groupId, orgId) as GroupRow | undefined;
}

export function findUser(orgId: string, userId: string): UserRow | undefined {
  if (!userId) return undefined;
  return db
    .query(
      `SELECT id, org_id, email, name, role, created_at FROM users WHERE id = ? AND org_id = ?`,
    )
    .get(userId, orgId) as UserRow | undefined;
}

export function findUserByEmail(orgId: string, email: string): UserRow | undefined {
  if (!email) return undefined;
  return db
    .query(
      `SELECT id, org_id, email, name, role, created_at FROM users WHERE org_id = ? AND email = ?`,
    )
    .get(orgId, email) as UserRow | undefined;
}

/** The Kind Policy for an exact (kind, environment), which is what an upsert replaces. */
export function findKindPolicyByKind(
  orgId: string,
  kind: string,
  environment: string,
): { id: string } | undefined {
  return db
    .query(`SELECT id FROM kind_policies WHERE org_id = ? AND kind = ? AND environment = ?`)
    .get(orgId, kind, environment) as { id: string } | undefined;
}

/** Operator listings (`/v1/admin/*`): every org, or the ones with an exact name. */
export function listOrgs(name?: string | null): OrgRow[] {
  return (
    name
      ? db
          .query(`SELECT id, name, created_at FROM orgs WHERE name = ? ORDER BY created_at ASC`)
          .all(name)
      : db.query(`SELECT id, name, created_at FROM orgs ORDER BY created_at ASC`).all()
  ) as OrgRow[];
}

export function listGroups(orgId: string, name?: string | null): GroupRow[] {
  return (
    name
      ? db
          .query(`SELECT id, org_id, name, created_at FROM groups WHERE org_id = ? AND name = ?`)
          .all(orgId, name)
      : db.query(`SELECT id, org_id, name, created_at FROM groups WHERE org_id = ?`).all(orgId)
  ) as GroupRow[];
}

export function listUsers(orgId: string): UserRow[] {
  return db
    .query(`SELECT id, org_id, email, name, role, created_at FROM users WHERE org_id = ?`)
    .all(orgId) as UserRow[];
}

/** Set a group's purpose, returning the value as stored. */
export function setGroupPurpose(groupId: string, purpose: string): string {
  const trimmed = purpose.trim();
  db.query(`UPDATE groups SET purpose = ? WHERE id = ?`).run(trimmed, groupId);
  return trimmed;
}

/** Whether the org has a default Policy at all — an org without one cannot route anything. */
export function hasDefaultPolicy(orgId: string): boolean {
  return !!db.query(`SELECT org_id FROM org_default_policies WHERE org_id = ?`).get(orgId);
}

/** The group the org's default Policy pages, used to seed a new user into it. */
export function defaultPolicyGroupId(orgId: string): string | undefined {
  const row = db.query(`SELECT group_id FROM org_default_policies WHERE org_id = ?`).get(orgId) as
    | { group_id: string }
    | undefined;
  return row?.group_id;
}

export function createOrg(name: string): OrgRow {
  const org = {
    id: id("org"),
    name,
    created_at: nowIso(),
  };
  db.query(`INSERT INTO orgs (id, name, created_at) VALUES (?, ?, ?)`).run(
    org.id,
    org.name,
    org.created_at,
  );
  return org;
}

export function createGroup(orgId: string, name: string, purpose = ""): GroupRow {
  const group = {
    id: id("grp"),
    org_id: orgId,
    name,
    purpose: purpose.trim(),
    created_at: nowIso(),
  };
  db.query(`INSERT INTO groups (id, org_id, name, purpose, created_at) VALUES (?, ?, ?, ?, ?)`).run(
    group.id,
    group.org_id,
    group.name,
    group.purpose,
    group.created_at,
  );
  return group;
}

/**
 * The Groups this user belongs to in this org.
 *
 * Nomination runs through Groups and only through Groups: push
 * (`pushTargets`), the phone's inbox and Activity (`isEligible`,
 * `activityFor`) all filter on `group_memberships`, and the org default
 * Policy names a Group like every other Policy does. So a User with a
 * deciding role and no Group is nominated by nothing and is never paged —
 * which is why the console refuses to leave one that way.
 */
export function groupsOf(orgId: string, userId: string): string[] {
  return (
    db
      .query(
        `SELECT m.group_id FROM group_memberships m
         JOIN groups g ON g.id = m.group_id
         WHERE m.user_id = ? AND g.org_id = ?`,
      )
      .all(userId, orgId) as { group_id: string }[]
  ).map((row) => row.group_id);
}

/** Replace a user's group set (the console's multi-group picker). */
export function setUserGroups(orgId: string, userId: string, groupIds: string[]): void {
  db.query(
    `DELETE FROM group_memberships
     WHERE user_id = ?
       AND group_id IN (SELECT id FROM groups WHERE org_id = ?)`,
  ).run(userId, orgId);
  for (const groupId of new Set(groupIds)) addMember(groupId, userId);
}

export function updateUserRole(
  orgId: string,
  userId: string,
  role: unknown,
  actorId?: string,
): { ok: true } | { error: string; status: number } {
  if (actorId && actorId === userId) {
    return { error: "you cannot change your own role", status: 409 };
  }
  if (!isUserRole(role)) return { error: "invalid role", status: 400 };
  const user = db
    .query(`SELECT id, role FROM users WHERE id = ? AND org_id = ?`)
    .get(userId, orgId) as { id: string; role: UserRole } | undefined;
  if (!user) return { error: "not found", status: 404 };
  if (role !== "admin" && isOwner(orgId, userId)) {
    return { error: "the owner stays an Org admin: transfer ownership first", status: 409 };
  }
  if (user.role === "admin" && role !== "admin") {
    const admins = db
      .query(`SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND role = 'admin'`)
      .get(orgId) as { n: number };
    if (admins.n <= 1) return { error: "cannot demote the last admin", status: 409 };
  }
  // Promoting a viewer/auditor to a deciding role takes an approver seat.
  if (!canApprove(user.role) && canApprove(role)) {
    const seat = checkLimit(orgId, "approvers");
    if (!seat.allowed) return { error: seat.error, status: seat.status };
  }
  db.query(`UPDATE users SET role = ? WHERE id = ? AND org_id = ?`).run(role, userId, orgId);
  return { ok: true };
}

export function addMember(groupId: string, userId: string): void {
  db.query(`INSERT OR IGNORE INTO group_memberships (group_id, user_id) VALUES (?, ?)`).run(
    groupId,
    userId,
  );
}

export function deleteUser(
  orgId: string,
  userId: string,
  actorId?: string,
): { ok: true } | { error: string; status: number } {
  if (actorId && actorId === userId) {
    return { error: "you cannot delete your own user", status: 409 };
  }
  const user = db
    .query(`SELECT id, email, role FROM users WHERE id = ? AND org_id = ?`)
    .get(userId, orgId) as { id: string; email: string; role: string } | undefined;
  if (!user) return { error: "not found", status: 404 };
  if (isOwner(orgId, userId)) {
    return { error: "cannot delete the owner: they must transfer ownership first", status: 409 };
  }
  if (user.role === "admin") {
    const admins = db
      .query(`SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND role = 'admin'`)
      .get(orgId) as { n: number };
    if (admins.n <= 1) return { error: "cannot delete the last admin", status: 409 };
  }
  db.query(
    `DELETE FROM group_memberships WHERE user_id = ? AND group_id IN (SELECT id FROM groups WHERE org_id = ?)`,
  ).run(userId, orgId);
  db.query(`DELETE FROM decide_challenges WHERE user_id = ?`).run(userId);
  db.query(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
  db.query(`DELETE FROM devices WHERE user_id = ?`).run(userId);
  db.query(`DELETE FROM magic_links WHERE user_id = ?`).run(userId);
  db.query(`DELETE FROM invites WHERE org_id = ? AND email = ?`).run(orgId, user.email);
  db.query(`DELETE FROM otps WHERE org_id = ? AND email = ?`).run(orgId, user.email);
  db.query(`DELETE FROM users WHERE id = ? AND org_id = ?`).run(userId, orgId);
  return { ok: true };
}

export function updateUserName(
  orgId: string,
  userId: string,
  name: string,
): { ok: true } | { error: string; status: number } {
  const trimmed = name.trim();
  if (!trimmed) return { error: "name is required", status: 400 };
  const user = db.query(`SELECT id FROM users WHERE id = ? AND org_id = ?`).get(userId, orgId);
  if (!user) return { error: "not found", status: 404 };
  db.query(`UPDATE users SET name = ? WHERE id = ? AND org_id = ?`).run(trimmed, userId, orgId);
  return { ok: true };
}

export function renameGroup(
  orgId: string,
  groupId: string,
  name: string,
  purpose?: string,
): { ok: true } | { error: string; status: number } {
  const trimmed = name.trim();
  if (!trimmed) return { error: "name is required", status: 400 };
  const group = db
    .query(`SELECT id, purpose FROM groups WHERE id = ? AND org_id = ?`)
    .get(groupId, orgId) as { id: string; purpose: string } | undefined;
  if (!group) return { error: "not found", status: 404 };
  const clash = db
    .query(`SELECT id FROM groups WHERE org_id = ? AND name = ? AND id != ?`)
    .get(orgId, trimmed, groupId);
  if (clash) return { error: "a group with that name already exists", status: 409 };
  db.query(`UPDATE groups SET name = ?, purpose = ? WHERE id = ? AND org_id = ?`).run(
    trimmed,
    purpose !== undefined ? purpose.trim() : group.purpose,
    groupId,
    orgId,
  );
  return { ok: true };
}

export function deleteGroup(
  orgId: string,
  groupId: string,
): { ok: true } | { error: string; status: number } {
  const group = db.query(`SELECT id FROM groups WHERE id = ? AND org_id = ?`).get(groupId, orgId);
  if (!group) return { error: "not found", status: 404 };
  const usedByPolicy = listKindPolicies(orgId).some((policy) =>
    policy.paths.some((path) => path.some((line) => line.group_id === groupId)),
  );
  if (usedByPolicy) return { error: "group is used by a policy", status: 409 };
  const usedByDefault = db
    .query(`SELECT org_id FROM org_default_policies WHERE org_id = ? AND group_id = ?`)
    .get(orgId, groupId);
  if (usedByDefault) return { error: "group is used by the default policy", status: 409 };
  db.query(`DELETE FROM group_memberships WHERE group_id = ?`).run(groupId);
  db.query(`DELETE FROM groups WHERE id = ? AND org_id = ?`).run(groupId, orgId);
  return { ok: true };
}

export function setDefaultPolicy(
  orgId: string,
  groupId: string,
  requiredApprovals: number,
  requesterCanApprove: boolean,
  timeoutSeconds: number,
  tier: Tier = "routine",
): void {
  db.query(
    `INSERT INTO org_default_policies
      (org_id, group_id, required_approvals, requester_can_approve, timeout_seconds, tier)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(org_id) DO UPDATE SET
      group_id = excluded.group_id,
      required_approvals = excluded.required_approvals,
      requester_can_approve = excluded.requester_can_approve,
      timeout_seconds = excluded.timeout_seconds,
      tier = excluded.tier`,
  ).run(
    orgId,
    groupId,
    requiredApprovals,
    requesterCanApprove ? 1 : 0,
    timeoutSeconds,
    tierOf(tier),
  );
}

export type KindPolicyOptions = {
  /** '' (or omitted) = applies to every environment. */
  environment?: string;
  /** Full quorum rule; defaults to one line of `groupId` × `requiredApprovals`. */
  paths?: PolicyPath[];
  condition?: Partial<PolicyCondition>;
};

/**
 * Create or replace the Policy for (kind, environment). `groupId` and
 * `requiredApprovals` remain the legacy single-line rule and mirror the
 * first line of `paths` so older callers and the phone keep working.
 */
export function upsertKindPolicy(
  orgId: string,
  kind: string,
  groupId: string,
  requiredApprovals: number,
  requesterCanApprove: boolean,
  timeoutSeconds: number,
  name = "",
  tier: Tier = "routine",
  options: KindPolicyOptions = {},
): { id: string } {
  const policyName = name.trim() || kind;
  const paths = normalizePaths(options.paths);
  const effectivePaths = paths.length
    ? paths
    : [[{ group_id: groupId, n: Math.max(1, Math.floor(requiredApprovals) || 1) }]];
  const primary = effectivePaths[0]![0]!;
  const environment = (options.environment ?? "").trim();
  const condition = normalizeCondition(options.condition);
  const policyId = id("knd");
  db.query(
    `INSERT INTO kind_policies
      (id, org_id, kind, name, environment, group_id, required_approvals, requester_can_approve,
       timeout_seconds, tier, paths, condition_subject, condition_op, condition_value, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(org_id, kind, environment) DO UPDATE SET
      name = excluded.name,
      group_id = excluded.group_id,
      required_approvals = excluded.required_approvals,
      requester_can_approve = excluded.requester_can_approve,
      timeout_seconds = excluded.timeout_seconds,
      tier = excluded.tier,
      paths = excluded.paths,
      condition_subject = excluded.condition_subject,
      condition_op = excluded.condition_op,
      condition_value = excluded.condition_value`,
  ).run(
    policyId,
    orgId,
    kind,
    policyName,
    environment,
    primary.group_id,
    primary.n,
    requesterCanApprove ? 1 : 0,
    Math.max(0, Math.floor(timeoutSeconds) || 0),
    tierOf(tier),
    JSON.stringify(effectivePaths),
    condition.subject,
    condition.op,
    condition.value,
    nowIso(),
  );
  const row = db
    .query(`SELECT id FROM kind_policies WHERE org_id = ? AND kind = ? AND environment = ?`)
    .get(orgId, kind, environment) as { id: string };
  return { id: row.id };
}

export function normalizeCondition(value: Partial<PolicyCondition> | undefined): PolicyCondition {
  const op: ConditionOp = conditionOpOf(value?.op);
  return {
    subject:
      op === "always"
        ? ""
        : String(value?.subject ?? "")
            .trim()
            .slice(0, 80),
    op,
    value:
      op === "always"
        ? ""
        : String(value?.value ?? "")
            .trim()
            .slice(0, 200),
  };
}

export type KindPolicyView = {
  id: string;
  kind: string;
  name: string;
  environment: string;
  tier: Tier;
  group_id: string;
  required_approvals: number;
  requester_can_approve: boolean;
  timeout_seconds: number;
  paths: PolicyPath[];
  condition: PolicyCondition;
};

export function listKindPolicies(orgId: string): KindPolicyView[] {
  const rows = db
    .query(
      `SELECT id, kind, name, environment, tier, group_id, required_approvals, requester_can_approve,
              timeout_seconds, paths, condition_subject, condition_op, condition_value
       FROM kind_policies WHERE org_id = ? ORDER BY name, kind, environment`,
    )
    .all(orgId) as Required<PolicyRow>[];
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    name: row.name || row.kind,
    environment: row.environment,
    tier: tierOf(row.tier),
    group_id: row.group_id,
    required_approvals: row.required_approvals,
    requester_can_approve: row.requester_can_approve === 1,
    timeout_seconds: row.timeout_seconds,
    paths: parsePaths(row.paths, row),
    condition: {
      subject: row.condition_subject,
      op: conditionOpOf(row.condition_op),
      value: row.condition_value,
    },
  }));
}

export function findKindPolicy(orgId: string, policyId: string): KindPolicyView | undefined {
  return listKindPolicies(orgId).find((policy) => policy.id === policyId);
}

export function deleteKindPolicy(
  orgId: string,
  policyId: string,
): { ok: true } | { error: string; status: number } {
  const row = db
    .query(`SELECT id FROM kind_policies WHERE id = ? AND org_id = ?`)
    .get(policyId, orgId);
  if (!row) return { error: "not found", status: 404 };
  db.query(`DELETE FROM kind_policies WHERE id = ?`).run(policyId);
  return { ok: true };
}

/** Edit an existing Policy in place (the id survives, kind/env may change). */
export function updateKindPolicy(
  orgId: string,
  policyId: string,
  patch: {
    kind?: string;
    name?: string;
    environment?: string;
    tier?: unknown;
    requester_can_approve?: boolean;
    timeout_seconds?: number;
    paths?: unknown;
    condition?: Partial<PolicyCondition>;
  },
): { ok: true } | { error: string; status: number } {
  const current = findKindPolicy(orgId, policyId);
  if (!current) return { error: "not found", status: 404 };
  const kind = (patch.kind ?? current.kind).trim();
  if (!kind) return { error: "kind is required", status: 400 };
  const name = (patch.name ?? current.name).trim();
  if (!name) return { error: "name is required", status: 400 };
  const environment = (patch.environment ?? current.environment).trim();
  const paths = patch.paths !== undefined ? normalizePaths(patch.paths) : current.paths;
  if (!paths.length) return { error: "at least one approver group is required", status: 400 };
  for (const line of paths.flat()) {
    const group = db
      .query(`SELECT id FROM groups WHERE id = ? AND org_id = ?`)
      .get(line.group_id, orgId);
    if (!group) return { error: "group not found", status: 404 };
  }
  const clash = db
    .query(
      `SELECT id FROM kind_policies WHERE org_id = ? AND kind = ? AND environment = ? AND id != ?`,
    )
    .get(orgId, kind, environment, policyId);
  if (clash)
    return { error: "a policy for that action and environment already exists", status: 409 };
  const condition = normalizeCondition(patch.condition ?? current.condition);
  const primary = paths[0]![0]!;
  db.query(
    `UPDATE kind_policies SET
       kind = ?, name = ?, environment = ?, tier = ?, group_id = ?, required_approvals = ?,
       requester_can_approve = ?, timeout_seconds = ?, paths = ?,
       condition_subject = ?, condition_op = ?, condition_value = ?
     WHERE id = ? AND org_id = ?`,
  ).run(
    kind,
    name,
    environment,
    tierOf(patch.tier ?? current.tier),
    primary.group_id,
    primary.n,
    (patch.requester_can_approve ?? current.requester_can_approve) ? 1 : 0,
    Math.max(0, Math.floor(patch.timeout_seconds ?? current.timeout_seconds) || 0),
    JSON.stringify(paths),
    condition.subject,
    condition.op,
    condition.value,
    policyId,
    orgId,
  );
  return { ok: true };
}

/**
 * Allowlist a webhook destination (ZUR-66). Validated and normalized here,
 * where it is saved, rather than only when a request first uses it — an
 * entry that could never match is a support ticket waiting to happen.
 */
export function addAllowlist(
  orgId: string,
  urlPrefix: string,
  options: { label?: string; actorId?: string } = {},
): { ok: true; id: string; url_prefix: string } | { error: string; status: number } {
  const normalized = normalizePrefix(urlPrefix, config.allowInsecureCallbacks);
  if (!normalized.ok) return { error: normalized.error, status: 400 };
  const existing = db
    .query(`SELECT id, url_prefix FROM endpoint_allowlist WHERE org_id = ?`)
    .all(orgId) as { id: string; url_prefix: string }[];
  // Older rows were stored as typed; compare them normalized too.
  if (
    existing.some((row) => {
      const n = normalizePrefix(row.url_prefix, true);
      return n.ok && n.prefix === normalized.prefix;
    })
  ) {
    return { error: "that URL is already on the allowlist", status: 409 };
  }
  const entryId = id("ep");
  const label = (options.label ?? "").trim().slice(0, 80);
  db.query(
    `INSERT INTO endpoint_allowlist (id, org_id, url_prefix, label, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(entryId, orgId, normalized.prefix, label, nowIso());
  audit(orgId, "allowlist.added", {
    id: entryId,
    url_prefix: normalized.prefix,
    user_id: options.actorId ?? null,
  });
  return { ok: true, id: entryId, url_prefix: normalized.prefix };
}

export function removeAllowlist(
  orgId: string,
  entryId: string,
  actorId?: string,
): { ok: true } | { error: string; status: number } {
  const row = db
    .query(`SELECT url_prefix FROM endpoint_allowlist WHERE id = ? AND org_id = ?`)
    .get(entryId, orgId) as { url_prefix: string } | undefined;
  if (!row) return { error: "not found", status: 404 };
  db.query(`DELETE FROM endpoint_allowlist WHERE id = ? AND org_id = ?`).run(entryId, orgId);
  audit(orgId, "allowlist.removed", {
    id: entryId,
    url_prefix: row.url_prefix,
    user_id: actorId ?? null,
  });
  return { ok: true };
}

export type AllowlistView = {
  id: string;
  url_prefix: string;
  label: string;
  created_at: string;
  /** The newest request whose callback_url fell under this entry, if any. */
  last_delivery: {
    approval_id: string;
    at: string;
    state: "delivered" | "retrying" | "failed" | "waiting";
  } | null;
};

/** Requests looked at for "last delivery": plenty for a row, bounded per page load. */
const DELIVERY_LOOKBACK = 200;

export function listAllowlist(orgId: string): AllowlistView[] {
  const entries = db
    .query(
      `SELECT id, url_prefix, label, created_at FROM endpoint_allowlist
       WHERE org_id = ? ORDER BY created_at ASC`,
    )
    .all(orgId) as Omit<AllowlistView, "last_delivery">[];
  if (!entries.length) return [];
  const recent = db
    .query(
      `SELECT id, callback_url, created_at, callback_delivered_at, callback_attempts,
              callback_exhausted, status
       FROM approval_requests
       WHERE org_id = ? AND callback_url <> ''
       ORDER BY created_at DESC LIMIT ?`,
    )
    .all(orgId, DELIVERY_LOOKBACK) as {
    id: string;
    callback_url: string;
    created_at: string;
    callback_delivered_at: string | null;
    callback_attempts: number;
    callback_exhausted: number;
    status: string;
  }[];
  return entries.map((entry) => {
    const hit = recent.find((r) => {
      try {
        return matchesPrefix(new URL(r.callback_url), entry.url_prefix);
      } catch {
        return false;
      }
    });
    if (!hit) return { ...entry, last_delivery: null };
    const state = hit.callback_delivered_at
      ? "delivered"
      : hit.callback_exhausted
        ? "failed"
        : hit.callback_attempts > 0
          ? "retrying"
          : "waiting";
    return {
      ...entry,
      last_delivery: {
        approval_id: hit.id,
        at: hit.callback_delivered_at ?? hit.created_at,
        state,
      },
    };
  });
}
