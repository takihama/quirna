import { db, type GroupRow, type OrgRow, type UserRow } from "./db";
import { createInvite, mintApiKey, requireAdmin } from "./auth";
import { id, nowIso } from "./ids";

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

export function setDefaultPolicy(
  orgId: string,
  groupId: string,
  requiredApprovals: number,
  requesterCanApprove: boolean,
  timeoutSeconds: number,
): void {
  db.query(
    `INSERT INTO org_default_policies
      (org_id, group_id, required_approvals, requester_can_approve, timeout_seconds)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(org_id) DO UPDATE SET
      group_id = excluded.group_id,
      required_approvals = excluded.required_approvals,
      requester_can_approve = excluded.requester_can_approve,
      timeout_seconds = excluded.timeout_seconds`,
  ).run(
    orgId,
    groupId,
    requiredApprovals,
    requesterCanApprove ? 1 : 0,
    timeoutSeconds,
  );
}

export function upsertKindPolicy(
  orgId: string,
  kind: string,
  groupId: string,
  requiredApprovals: number,
  requesterCanApprove: boolean,
  timeoutSeconds: number,
): void {
  db.query(
    `INSERT INTO kind_policies
      (id, org_id, kind, group_id, required_approvals, requester_can_approve, timeout_seconds)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(org_id, kind) DO UPDATE SET
      group_id = excluded.group_id,
      required_approvals = excluded.required_approvals,
      requester_can_approve = excluded.requester_can_approve,
      timeout_seconds = excluded.timeout_seconds`,
  ).run(
    id("knd"),
    orgId,
    kind,
    groupId,
    requiredApprovals,
    requesterCanApprove ? 1 : 0,
    timeoutSeconds,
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
    const result = createInvite(str("org_id"), str("email"));
    return Response.json(result);
  }

  if (req.method === "POST" && url.pathname === "/v1/admin/policies/default") {
    setDefaultPolicy(
      str("org_id"),
      str("group_id"),
      Number(body.required_approvals ?? 1),
      requesterCanApprove,
      Number(body.timeout_seconds ?? 14400),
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

  if (req.method === "GET" && url.pathname === "/v1/admin/users") {
    const orgId = url.searchParams.get("org_id");
    const users = db
      .query(`SELECT id, org_id, email, created_at FROM users WHERE org_id = ?`)
      .all(orgId) as UserRow[];
    return Response.json({ users });
  }

  return Response.json({ error: "not found" }, { status: 404 });
}
