import {
  type ConditionOp,
  canApprove,
  isUserRole,
  type PolicyCondition,
  type PolicyPath,
  type Tier,
  type UserRole,
} from "@quirna/shared";
import { createInvite, deliverOtp, mintSystem, normalizeKinds, requireAdmin } from "./auth";
import { db, type GroupRow, type OrgRow, type PolicyRow, type UserRow } from "./db";
import { id, nowIso } from "./ids";
import { checkLimit, setOrgPlan } from "./plans";
import { conditionOpOf, normalizePaths, parsePaths, tierOf } from "./policy";
import { buildSlackInstallUrl, registerSlackIntegration } from "./slack";
import { listWaitlist } from "./waitlist";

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

export function setUserGroup(orgId: string, userId: string, groupId: string | null): void {
  db.query(
    `DELETE FROM group_memberships
     WHERE user_id = ?
       AND group_id IN (SELECT id FROM groups WHERE org_id = ?)`,
  ).run(userId, orgId);
  if (groupId) addMember(groupId, userId);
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

export function addAllowlist(orgId: string, urlPrefix: string): void {
  db.query(
    `INSERT INTO endpoint_allowlist (id, org_id, url_prefix, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(id("ep"), orgId, urlPrefix, nowIso());
}

export function handleAdmin(req: Request, url: URL): Response | Promise<Response> | null {
  if (!url.pathname.startsWith("/v1/admin/")) return null;

  if (!requireAdmin(req)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  return dispatchAdmin(req, url);
}

async function dispatchAdmin(req: Request, url: URL): Promise<Response> {
  const body =
    req.method === "GET" ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>);
  const str = (key: string) => String(body[key] ?? "");
  const requesterCanApprove =
    body.requester_can_approve === true || body.requester_can_approve === "true";

  if (req.method === "GET" && url.pathname === "/v1/admin/orgs") {
    const name = url.searchParams.get("name");
    const orgs = name
      ? db
          .query(`SELECT id, name, created_at FROM orgs WHERE name = ? ORDER BY created_at ASC`)
          .all(name)
      : db.query(`SELECT id, name, created_at FROM orgs ORDER BY created_at ASC`).all();
    return Response.json({ orgs });
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/orgs") {
    return Response.json(createOrg(str("name") || "Org"));
  }

  // Operator-side plan changes (bootstrap, support). Note the /v1/admin
  // routes are ours, not a customer's, so they are never metered against
  // the plan ladder — `bun run cli bootstrap` seeds well past the free tier.
  if (req.method === "POST" && url.pathname === "/v1/admin/orgs/plan") {
    const result = setOrgPlan(str("org_id"), {
      plan: body.plan !== undefined ? (body.plan as never) : undefined,
      plan_status: body.plan_status !== undefined ? (body.plan_status as never) : undefined,
      plan_ends_at: body.plan_ends_at !== undefined ? str("plan_ends_at") || null : undefined,
      trial_ends_at: body.trial_ends_at !== undefined ? str("trial_ends_at") || null : undefined,
      polar_customer_id:
        body.polar_customer_id !== undefined ? str("polar_customer_id") || null : undefined,
      polar_subscription_id:
        body.polar_subscription_id !== undefined ? str("polar_subscription_id") || null : undefined,
    });
    if ("error" in result) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ plan: result });
  }

  // Prospects who signed up on quirna.com. Read-only; there is no console
  // page for it (the console is org configuration, the waitlist is not an org).
  if (req.method === "GET" && url.pathname === "/v1/admin/waitlist") {
    return Response.json({ entries: listWaitlist() });
  }

  if (req.method === "GET" && url.pathname === "/v1/admin/groups") {
    const orgId = url.searchParams.get("org_id") ?? "";
    const name = url.searchParams.get("name");
    const groups = name
      ? db
          .query(`SELECT id, org_id, name, created_at FROM groups WHERE org_id = ? AND name = ?`)
          .all(orgId, name)
      : db.query(`SELECT id, org_id, name, created_at FROM groups WHERE org_id = ?`).all(orgId);
    return Response.json({ groups });
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/groups") {
    const existing = findGroupByName(str("org_id"), str("name"));
    if (existing && str("purpose")) {
      db.query(`UPDATE groups SET purpose = ? WHERE id = ?`).run(
        str("purpose").trim(),
        existing.id,
      );
      existing.purpose = str("purpose").trim();
    }
    return Response.json(existing ?? createGroup(str("org_id"), str("name"), str("purpose")));
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/groups/members") {
    addMember(str("group_id"), str("user_id"));
    return Response.json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/invites") {
    const orgId = str("org_id");
    const email = str("email");
    const result = createInvite(orgId, email, {
      name: typeof body.name === "string" ? body.name : undefined,
      role: isUserRole(body.role) ? body.role : undefined,
    });
    const policy = db
      .query(`SELECT group_id FROM org_default_policies WHERE org_id = ?`)
      .get(orgId) as { group_id: string } | undefined;
    if (policy) addMember(policy.group_id, result.userId);
    const sendOtp = body.send_otp !== false && body.bootstrap !== true;
    if (!sendOtp) return Response.json(result);
    try {
      const otp = await deliverOtp(orgId, email.trim().toLowerCase());
      return Response.json({ userId: result.userId, ...otp });
    } catch (err) {
      const message = err instanceof Error ? err.message : "failed to send otp";
      return Response.json({ userId: result.userId, mailed: false, error: message });
    }
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/policies/default") {
    setDefaultPolicy(
      str("org_id"),
      str("group_id"),
      Number(body.required_approvals ?? 1),
      requesterCanApprove,
      Number(body.timeout_seconds ?? 14400),
      tierOf(body.tier),
    );
    return Response.json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/policies/kind") {
    const created = upsertKindPolicy(
      str("org_id"),
      str("kind"),
      str("group_id"),
      Number(body.required_approvals ?? 1),
      requesterCanApprove,
      Number(body.timeout_seconds ?? 14400),
      str("name") || str("kind"),
      tierOf(body.tier),
      {
        environment: str("environment"),
        paths: normalizePaths(body.paths),
        condition: {
          subject: str("condition_subject"),
          op: conditionOpOf(body.condition_op),
          value: str("condition_value"),
        },
      },
    );
    return Response.json({ ok: true, id: created.id });
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/allowlist") {
    addAllowlist(str("org_id"), str("url_prefix"));
    return Response.json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/api-keys") {
    const minted = mintSystem(str("org_id"), str("name") || "default", {
      identifier: str("identifier"),
      environment: str("environment"),
      kinds: normalizeKinds(body.kinds),
    });
    return Response.json({ token: minted.token, id: minted.id });
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/slack-integrations") {
    const integration = registerSlackIntegration(
      str("org_id"),
      str("team_id"),
      str("signing_secret"),
      str("default_kind") || "slack.request",
      str("team_name"),
    );
    return Response.json({ id: integration.id, team_id: integration.team_id });
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/slack-install-link") {
    try {
      const urlStr = buildSlackInstallUrl(str("org_id"), str("default_kind") || "slack.request");
      return Response.json({ url: urlStr });
    } catch (err) {
      const message = err instanceof Error ? err.message : "failed to build install link";
      return Response.json({ error: message }, { status: 500 });
    }
  }

  if (req.method === "GET" && url.pathname === "/v1/admin/users") {
    const orgId = url.searchParams.get("org_id");
    const users = db
      .query(`SELECT id, org_id, email, name, role, created_at FROM users WHERE org_id = ?`)
      .all(orgId) as UserRow[];
    return Response.json({ users });
  }

  return Response.json({ error: "not found" }, { status: 404 });
}
