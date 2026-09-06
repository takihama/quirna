import {
  addAllowlist,
  addMember,
  createGroup,
  deleteGroup,
  deleteUser,
  renameGroup,
  setDefaultPolicy,
  setUserGroup,
  updateUserName,
  upsertKindPolicy,
} from "./admin";
import { createInvite, deliverEnrollLink, listApiKeys, mintApiKey, requireSession, type AuthedUser } from "./auth";
import { listForOrg } from "./approvals";
import { db } from "./db";
import { error, json } from "./http";
import { tierOf } from "./policy";

export function handleDashboard(req: Request, url: URL): Promise<Response> | null {
  if (!url.pathname.startsWith("/v1/dashboard/")) return null;
  const session = requireSession(req);
  if (!session) return Promise.resolve(error("unauthorized", 401));
  return dispatchDashboard(req, url, session);
}

async function dispatchDashboard(
  req: Request,
  url: URL,
  session: AuthedUser,
): Promise<Response> {
  const orgId = session.user.org_id;
  const body =
    req.method === "GET"
      ? {}
      : ((await req.json().catch(() => ({}))) as Record<string, unknown>);
  const str = (key: string) => String(body[key] ?? "");
  const isAdmin = session.user.role === "admin";
  const forbidUnlessAdmin = () =>
    isAdmin ? null : error("only admins can do that", 403);

  if (req.method === "GET" && url.pathname === "/v1/dashboard/overview") {
    const org = db
      .query(`SELECT id, name, created_at FROM orgs WHERE id = ?`)
      .get(orgId) as { id: string; name: string; created_at: string } | undefined;
    const users = db
      .query(
        `SELECT u.id, u.email, u.name, u.role, u.created_at,
           CASE WHEN EXISTS (
             SELECT 1 FROM invites i
             WHERE i.org_id = u.org_id AND i.email = u.email AND i.claimed_at IS NOT NULL
           ) OR EXISTS (
             SELECT 1 FROM sessions s WHERE s.user_id = u.id
           ) THEN 1 ELSE 0 END AS verified
         FROM users u WHERE u.org_id = ? ORDER BY u.email`,
      )
      .all(orgId) as {
      id: string;
      email: string;
      name: string;
      role: string;
      created_at: string;
      verified: number;
    }[];
    const groups = db
      .query(`SELECT id, name, created_at FROM groups WHERE org_id = ? ORDER BY name`)
      .all(orgId);
    const memberships = db
      .query(
        `SELECT m.group_id, m.user_id, g.name AS group_name
         FROM group_memberships m
         JOIN groups g ON g.id = m.group_id
         WHERE g.org_id = ?`,
      )
      .all(orgId);
    const defaultPolicy = db
      .query(
        `SELECT group_id, tier, required_approvals, requester_can_approve, timeout_seconds
         FROM org_default_policies WHERE org_id = ?`,
      )
      .get(orgId);
    const kindPolicies = db
      .query(
        `SELECT kind, name, tier, group_id, required_approvals, requester_can_approve, timeout_seconds
         FROM kind_policies WHERE org_id = ? ORDER BY name, kind`,
      )
      .all(orgId);
    const allowlist = db
      .query(`SELECT id, url_prefix, created_at FROM endpoint_allowlist WHERE org_id = ?`)
      .all(orgId);
    return json({
      org,
      me: {
        id: session.user.id,
        role: session.user.role,
        email: session.user.email,
        name: session.user.name,
      },
      users: users.map((user) => ({ ...user, verified: user.verified === 1 })),
      groups,
      memberships,
      defaultPolicy,
      kindPolicies,
      allowlist,
    });
  }

  if (req.method === "GET" && url.pathname === "/v1/dashboard/approvals") {
    return json({ approvals: listForOrg(orgId) });
  }

  if (req.method === "GET" && url.pathname === "/v1/dashboard/api-keys") {
    if (!isAdmin) return error("only admins can do that", 403);
    return json({ org_id: orgId, keys: listApiKeys(orgId) });
  }

  const blocked = req.method === "GET" ? null : forbidUnlessAdmin();
  if (blocked) return blocked;

  if (req.method === "POST" && url.pathname === "/v1/dashboard/invites") {
    const email = str("email").trim().toLowerCase();
    if (!email) return error("email is required", 400);
    const role = str("role") === "admin" ? "admin" : "approver";
    const result = createInvite(orgId, email, { role });
    const requestedGroup = str("group_id");
    if (requestedGroup) {
      const groupId = requireGroupId(orgId, requestedGroup);
      if (!groupId) return error("group not found", 404);
      setUserGroup(orgId, result.userId, groupId);
    }
    try {
      const enroll = await deliverEnrollLink(result.userId, email);
      return json({ userId: result.userId, ...enroll });
    } catch (err) {
      const message = err instanceof Error ? err.message : "failed to send email";
      return error(message, 503);
    }
  }

  const reenroll = url.pathname.match(/^\/v1\/dashboard\/users\/([^/]+)\/reenroll$/);
  if (req.method === "POST" && reenroll) {
    const user = db
      .query(`SELECT id, email FROM users WHERE id = ? AND org_id = ?`)
      .get(reenroll[1], orgId) as { id: string; email: string } | undefined;
    if (!user) return error("not found", 404);
    try {
      const enroll = await deliverEnrollLink(user.id, user.email);
      return json({ userId: user.id, ...enroll });
    } catch (err) {
      const message = err instanceof Error ? err.message : "failed to send email";
      return error(message, 503);
    }
  }

  const userPath = url.pathname.match(/^\/v1\/dashboard\/users\/([^/]+)$/);
  if (req.method === "PATCH" && userPath) {
    if (body.name !== undefined) {
      const renamed = updateUserName(orgId, userPath[1]!, str("name"));
      if ("error" in renamed) return error(renamed.error, renamed.status);
    }
    if (body.group_id !== undefined) {
      const requested = str("group_id");
      if (!requested) {
        setUserGroup(orgId, userPath[1]!, null);
      } else {
        const groupId = requireGroupId(orgId, requested);
        if (!groupId) return error("group not found", 404);
        setUserGroup(orgId, userPath[1]!, groupId);
      }
    }
    return json({ ok: true });
  }

  if (req.method === "DELETE" && userPath) {
    const result = deleteUser(orgId, userPath[1]!, session.user.id);
    if ("error" in result) return error(result.error, result.status);
    return json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/dashboard/policies/default") {
    const groupId = requireGroupId(orgId, str("group_id"));
    if (!groupId) return error("group is required", 400);
    setDefaultPolicy(
      orgId,
      groupId,
      Number(body.required_approvals ?? 1),
      body.requester_can_approve === true,
      Number(body.timeout_seconds ?? 14400),
      tierOf(body.tier),
    );
    return json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/dashboard/policies/kind") {
    const kind = str("kind").trim();
    const name = str("name").trim();
    if (!kind) return error("kind is required", 400);
    if (!name) return error("name is required", 400);
    const groupId = requireGroupId(orgId, str("group_id"));
    if (!groupId) return error("group is required", 400);
    upsertKindPolicy(
      orgId,
      kind,
      groupId,
      Number(body.required_approvals ?? 1),
      body.requester_can_approve === true,
      Number(body.timeout_seconds ?? 14400),
      name,
      tierOf(body.tier),
    );
    return json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/dashboard/groups") {
    const name = str("name").trim();
    if (!name) return error("name is required", 400);
    const existing = db
      .query(`SELECT id, org_id, name, created_at FROM groups WHERE org_id = ? AND name = ?`)
      .get(orgId, name);
    if (existing) return json(existing);
    const group = createGroup(orgId, name);
    const hasDefault = db
      .query(`SELECT org_id FROM org_default_policies WHERE org_id = ?`)
      .get(orgId);
    if (!hasDefault) {
      setDefaultPolicy(orgId, group.id, 1, false, 14400);
    }
    return json(group);
  }

  const groupPath = url.pathname.match(/^\/v1\/dashboard\/groups\/([^/]+)$/);
  if (req.method === "PATCH" && groupPath) {
    const result = renameGroup(orgId, groupPath[1]!, str("name"));
    if ("error" in result) return error(result.error, result.status);
    return json({ ok: true });
  }

  if (req.method === "DELETE" && groupPath) {
    const result = deleteGroup(orgId, groupPath[1]!);
    if ("error" in result) return error(result.error, result.status);
    return json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/dashboard/groups/members") {
    const groupId = str("group_id");
    const userId = str("user_id");
    if (!groupId || !userId) return error("group_id and user_id are required", 400);
    const group = db
      .query(`SELECT id FROM groups WHERE id = ? AND org_id = ?`)
      .get(groupId, orgId);
    const user = db
      .query(`SELECT id FROM users WHERE id = ? AND org_id = ?`)
      .get(userId, orgId);
    if (!group || !user) return error("not found", 404);
    addMember(groupId, userId);
    return json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/dashboard/allowlist") {
    const prefix = str("url_prefix");
    if (!prefix) return error("url_prefix is required", 400);
    addAllowlist(orgId, prefix);
    return json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/dashboard/api-keys") {
    const token = mintApiKey(orgId, str("name") || "dashboard");
    return json({ token, org_id: orgId });
  }

  return error("not found", 404);
}

function requireGroupId(orgId: string, requested: string): string | null {
  if (!requested) return null;
  const group = db
    .query(`SELECT id FROM groups WHERE id = ? AND org_id = ?`)
    .get(requested, orgId) as { id: string } | undefined;
  return group?.id ?? null;
}
