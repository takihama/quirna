import type { Tier } from "@checkpoint/shared";
import { db, type GroupRow, type OrgRow, type UserRow } from "./db";
import { createInvite, deliverOtp, mintApiKey, requireAdmin } from "./auth";
import { id, nowIso } from "./ids";
import { tierOf } from "./policy";
import { buildSlackInstallUrl, registerSlackIntegration } from "./slack";

export function findOrgByName(name: string): OrgRow | undefined {
  return db
    .query(`SELECT id, name, created_at FROM orgs WHERE name = ? ORDER BY created_at ASC`)
    .get(name) as OrgRow | undefined;
}

export function findGroupByName(orgId: string, name: string): GroupRow | undefined {
  return db
    .query(
      `SELECT id, org_id, name, created_at FROM groups WHERE org_id = ? AND name = ?`,
    )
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

export function createGroup(orgId: string, name: string): GroupRow {
  const group = { id: id("grp"), org_id: orgId, name, created_at: nowIso() };
  db.query(
    `INSERT INTO groups (id, org_id, name, created_at) VALUES (?, ?, ?, ?)`,
  ).run(group.id, group.org_id, group.name, group.created_at);
  return group;
}

export function addMember(groupId: string, userId: string): void {
  db.query(
    `INSERT OR IGNORE INTO group_memberships (group_id, user_id) VALUES (?, ?)`,
  ).run(groupId, userId);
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
  const user = db
    .query(`SELECT id FROM users WHERE id = ? AND org_id = ?`)
    .get(userId, orgId);
  if (!user) return { error: "not found", status: 404 };
  db.query(`UPDATE users SET name = ? WHERE id = ? AND org_id = ?`).run(
    trimmed,
    userId,
    orgId,
  );
  return { ok: true };
}

export function renameGroup(
  orgId: string,
  groupId: string,
  name: string,
): { ok: true } | { error: string; status: number } {
  const trimmed = name.trim();
  if (!trimmed) return { error: "name is required", status: 400 };
  const group = db
    .query(`SELECT id FROM groups WHERE id = ? AND org_id = ?`)
    .get(groupId, orgId);
  if (!group) return { error: "not found", status: 404 };
  const clash = db
    .query(`SELECT id FROM groups WHERE org_id = ? AND name = ? AND id != ?`)
    .get(orgId, trimmed, groupId);
  if (clash) return { error: "a group with that name already exists", status: 409 };
  db.query(`UPDATE groups SET name = ? WHERE id = ? AND org_id = ?`).run(
    trimmed,
    groupId,
    orgId,
  );
  return { ok: true };
}

export function deleteGroup(
  orgId: string,
  groupId: string,
): { ok: true } | { error: string; status: number } {
  const group = db
    .query(`SELECT id FROM groups WHERE id = ? AND org_id = ?`)
    .get(groupId, orgId);
  if (!group) return { error: "not found", status: 404 };
  const usedByPolicy = db
    .query(`SELECT id FROM kind_policies WHERE org_id = ? AND group_id = ?`)
    .get(orgId, groupId);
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

export function upsertKindPolicy(
  orgId: string,
  kind: string,
  groupId: string,
  requiredApprovals: number,
  requesterCanApprove: boolean,
  timeoutSeconds: number,
  name = "",
  tier: Tier = "routine",
): void {
  const policyName = name.trim() || kind;
  db.query(
    `INSERT INTO kind_policies
      (id, org_id, kind, name, group_id, required_approvals, requester_can_approve, timeout_seconds, tier)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(org_id, kind) DO UPDATE SET
      name = excluded.name,
      group_id = excluded.group_id,
      required_approvals = excluded.required_approvals,
      requester_can_approve = excluded.requester_can_approve,
      timeout_seconds = excluded.timeout_seconds,
      tier = excluded.tier`,
  ).run(
    id("knd"),
    orgId,
    kind,
    policyName,
    groupId,
    requiredApprovals,
    requesterCanApprove ? 1 : 0,
    timeoutSeconds,
    tierOf(tier),
  );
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
  const body = req.method === "GET" ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>);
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

  if (req.method === "GET" && url.pathname === "/v1/admin/groups") {
    const orgId = url.searchParams.get("org_id") ?? "";
    const name = url.searchParams.get("name");
    const groups = name
      ? db
          .query(
            `SELECT id, org_id, name, created_at FROM groups WHERE org_id = ? AND name = ?`,
          )
          .all(orgId, name)
      : db
          .query(`SELECT id, org_id, name, created_at FROM groups WHERE org_id = ?`)
          .all(orgId);
    return Response.json({ groups });
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/groups") {
    const existing = findGroupByName(str("org_id"), str("name"));
    return Response.json(existing ?? createGroup(str("org_id"), str("name")));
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
      role: body.role === "admin" || body.role === "approver" ? body.role : undefined,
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
    upsertKindPolicy(
      str("org_id"),
      str("kind"),
      str("group_id"),
      Number(body.required_approvals ?? 1),
      requesterCanApprove,
      Number(body.timeout_seconds ?? 14400),
      str("name") || str("kind"),
      tierOf(body.tier),
    );
    return Response.json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/allowlist") {
    addAllowlist(str("org_id"), str("url_prefix"));
    return Response.json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/api-keys") {
    const token = mintApiKey(str("org_id"), str("name") || "default");
    return Response.json({ token });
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
