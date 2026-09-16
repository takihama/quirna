import { canApprove, isUserRole, type PolicyPath } from "@quirna/shared";
import {
  addAllowlist,
  addMember,
  createGroup,
  deleteGroup,
  deleteKindPolicy,
  deleteUser,
  findKindPolicy,
  listKindPolicies,
  renameGroup,
  setDefaultPolicy,
  setUserGroup,
  setUserGroups,
  updateKindPolicy,
  updateUserName,
  updateUserRole,
  upsertKindPolicy,
} from "../admin";
import { listForOrg } from "../approvals";
import { audit } from "../audit";
import {
  type AuthedUser,
  createInvite,
  deleteSystem,
  deleteSystemKey,
  deliverEnrollLink,
  deprecateSystemKey,
  listApiKeys,
  listSystemKeys,
  MAX_ACTIVE_KEYS_PER_SYSTEM,
  mintSystem,
  normalizeKinds,
  requireSession,
  rotateSystem,
  updateSystem,
} from "../auth";
import { type ApiKeyRow, db } from "../db";
import { buildCsvExport, buildJsonlExport, parseExportRange } from "../evidence-export";
import { error, json } from "../http/respond";
import { nowIso } from "../ids";
import { orgsForEmail } from "../orgs";
import {
  checkLimit,
  getPlan,
  hasFeature,
  planNotice,
  requireFeature,
  usageSummary,
} from "../plans";
import { conditionOpOf, normalizePaths, tierOf } from "../policy";
import { rateLimitOrError } from "../rate-limit";
import { getOrgSettings, updateOrgSettings } from "../settings";
import { buildSlackInstallUrl, disconnectSlack, slackConnection } from "../slack";

/** Evidence exports per org per hour (ADR-0017). Each one scans up to a year. */
const EXPORTS_PER_HOUR = 10;

/** Credentials older than this are flagged "rotate soon" in the console. */
const ROTATE_AFTER_DAYS = 90;

export function handleDashboard(req: Request, url: URL): Promise<Response> | null {
  if (!url.pathname.startsWith("/v1/dashboard/")) return null;
  const session = requireSession(req);
  if (!session) return Promise.resolve(error("unauthorized", 401));
  return dispatchDashboard(req, url, session);
}

/**
 * Who may change what. Org admins do everything; policy admins own policies
 * and groups; everyone else reads. Systems (API keys) are admin-only because
 * they mint secrets.
 */
function permissions(role: string | undefined) {
  const admin = role === "admin";
  const policyAdmin = admin || role === "policy_admin";
  return { admin, policyAdmin };
}

async function dispatchDashboard(req: Request, url: URL, session: AuthedUser): Promise<Response> {
  const orgId = session.user.org_id;
  const body =
    req.method === "GET" ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>);
  const str = (key: string) => String(body[key] ?? "");
  const perms = permissions(session.user.role);
  const forbidden = () => error("only admins can do that", 403);

  /* ------------------------------------------------------------- reads */

  if (req.method === "GET" && url.pathname === "/v1/dashboard/overview") {
    return json(overview(orgId, session, perms));
  }

  if (req.method === "GET" && url.pathname === "/v1/dashboard/approvals") {
    return json({ approvals: listForOrg(orgId) });
  }

  if (req.method === "GET" && url.pathname === "/v1/dashboard/api-keys") {
    if (!perms.admin) return forbidden();
    return json({ org_id: orgId, keys: listApiKeys(orgId) });
  }

  if (req.method === "GET" && url.pathname === "/v1/dashboard/systems") {
    if (!perms.admin) return forbidden();
    return json({ systems: listSystems(orgId) });
  }

  /**
   * Evidence export (ADR-0017). Admins and auditors only — it is the whole
   * record in one file. Every plan gets it; only Team gets signatures.
   */
  if (req.method === "GET" && url.pathname === "/v1/dashboard/export") {
    const role = session.user.role;
    if (role !== "admin" && role !== "auditor") {
      return error("only admins and auditors can export evidence", 403);
    }
    const format = url.searchParams.get("format") ?? "jsonl";
    if (format !== "jsonl" && format !== "csv") {
      return error("format must be jsonl or csv", 400);
    }
    const range = parseExportRange(url.searchParams.get("from"), url.searchParams.get("to"));
    if ("error" in range) return error(range.error, range.status);
    const limited = rateLimitOrError("export", orgId, EXPORTS_PER_HOUR, 3600_000, orgId);
    if (limited) return limited;

    const signed = format === "jsonl" && hasFeature(orgId, "signed_export");
    const content =
      format === "jsonl" ? buildJsonlExport(orgId, range, signed) : buildCsvExport(orgId, range);
    audit(orgId, "exported", {
      user_id: session.user.id,
      format,
      from: range.from,
      to: range.to,
      signed,
    });
    const day = (iso: string) => iso.slice(0, 10);
    // `to` is exclusive; name the file by the last day it actually covers.
    const lastDay = new Date(Date.parse(range.to) - 1).toISOString();
    const filename = `quirna-evidence-${day(range.from)}-to-${day(lastDay)}.${format}`;
    return new Response(content, {
      headers: {
        "content-type":
          format === "jsonl" ? "application/x-ndjson; charset=utf-8" : "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}"`,
        "x-quirna-export-signed": String(signed),
        "cache-control": "no-store",
      },
    });
  }

  if (req.method === "GET" && url.pathname === "/v1/dashboard/settings") {
    return json({ settings: getOrgSettings(orgId) });
  }

  /** What the org is on and how much of it is used — the Billing tab's data. */
  if (req.method === "GET" && url.pathname === "/v1/dashboard/plan") {
    return json({ plan: getPlan(orgId), usage: usageSummary(orgId), notice: planNotice(orgId) });
  }

  /** Organizations this email belongs to — powers "Switch organization". */
  if (req.method === "GET" && url.pathname === "/v1/dashboard/orgs") {
    return json({ orgs: orgsForEmail(session.user.email) });
  }

  /* ------------------------------------------------- policy-admin writes */

  const policyPath = url.pathname.match(/^\/v1\/dashboard\/policies\/([^/]+)$/);
  const groupPath = url.pathname.match(/^\/v1\/dashboard\/groups\/([^/]+)$/);
  const policyWrite =
    url.pathname.startsWith("/v1/dashboard/policies") ||
    url.pathname.startsWith("/v1/dashboard/groups");
  if (policyWrite && !perms.policyAdmin) return forbidden();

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
    const paths = normalizePaths(body.paths);
    const groupId = paths.length ? null : requireGroupId(orgId, str("group_id"));
    if (!paths.length && !groupId) return error("group is required", 400);
    for (const line of paths.flat()) {
      if (!requireGroupId(orgId, line.group_id)) return error("group not found", 404);
    }
    // Replacing the Policy for an existing (kind, environment) is an edit;
    // only a new pair takes a slot on the ladder.
    const environment = str("environment").trim();
    const replacing = db
      .query(`SELECT id FROM kind_policies WHERE org_id = ? AND kind = ? AND environment = ?`)
      .get(orgId, kind, environment);
    if (!replacing) {
      const slot = checkLimit(orgId, "policies");
      if (!slot.allowed) return error(slot.error, slot.status);
    }
    const created = upsertKindPolicy(
      orgId,
      kind,
      groupId ?? paths[0]![0]!.group_id,
      Number(body.required_approvals ?? 1),
      body.requester_can_approve === true,
      Number(body.timeout_seconds ?? getOrgSettings(orgId).default_expiry_seconds),
      name,
      tierOf(body.tier),
      {
        environment: str("environment"),
        paths,
        condition: conditionFrom(body),
      },
    );
    return json({ ok: true, id: created.id, policy: findKindPolicy(orgId, created.id) });
  }

  if (req.method === "PATCH" && policyPath) {
    const result = updateKindPolicy(orgId, policyPath[1]!, {
      kind: body.kind !== undefined ? str("kind") : undefined,
      name: body.name !== undefined ? str("name") : undefined,
      environment: body.environment !== undefined ? str("environment") : undefined,
      tier: body.tier,
      requester_can_approve:
        typeof body.requester_can_approve === "boolean" ? body.requester_can_approve : undefined,
      timeout_seconds:
        body.timeout_seconds !== undefined ? Number(body.timeout_seconds) : undefined,
      paths: body.paths,
      condition:
        body.condition !== undefined || body.condition_op !== undefined
          ? conditionFrom(body)
          : undefined,
    });
    if ("error" in result) return error(result.error, result.status);
    return json({ ok: true, policy: findKindPolicy(orgId, policyPath[1]!) });
  }

  if (req.method === "DELETE" && policyPath) {
    const result = deleteKindPolicy(orgId, policyPath[1]!);
    if ("error" in result) return error(result.error, result.status);
    return json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/dashboard/groups") {
    const name = str("name").trim();
    if (!name) return error("name is required", 400);
    const existing = db
      .query(
        `SELECT id, org_id, name, purpose, created_at FROM groups WHERE org_id = ? AND name = ?`,
      )
      .get(orgId, name);
    if (existing) return json(existing);
    const group = createGroup(orgId, name, str("purpose"));
    const hasDefault = db
      .query(`SELECT org_id FROM org_default_policies WHERE org_id = ?`)
      .get(orgId);
    if (!hasDefault) {
      setDefaultPolicy(orgId, group.id, 1, false, 14400);
    }
    return json(group);
  }

  if (req.method === "PATCH" && groupPath) {
    const current = db
      .query(`SELECT name FROM groups WHERE id = ? AND org_id = ?`)
      .get(groupPath[1]!, orgId) as { name: string } | undefined;
    if (!current) return error("not found", 404);
    const result = renameGroup(
      orgId,
      groupPath[1]!,
      body.name !== undefined ? str("name") : current.name,
      body.purpose !== undefined ? str("purpose") : undefined,
    );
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
    const group = db.query(`SELECT id FROM groups WHERE id = ? AND org_id = ?`).get(groupId, orgId);
    const user = db.query(`SELECT id FROM users WHERE id = ? AND org_id = ?`).get(userId, orgId);
    if (!group || !user) return error("not found", 404);
    addMember(groupId, userId);
    return json({ ok: true });
  }

  /* -------------------------------------------------------- admin writes */

  if (req.method !== "GET" && !perms.admin) return forbidden();

  if (req.method === "POST" && url.pathname === "/v1/dashboard/invites") {
    const email = str("email").trim().toLowerCase();
    if (!email) return error("email is required", 400);
    const role = isUserRole(body.role) ? body.role : "approver";
    const name = str("name").trim();
    // A seat is taken by a new person who may decide, or by re-inviting a
    // viewer/auditor into a deciding role. Re-inviting an approver is free.
    const existing = db
      .query(`SELECT role FROM users WHERE org_id = ? AND email = ?`)
      .get(orgId, email) as { role: string | null } | undefined;
    const takesSeat = canApprove(role) && (!existing || !canApprove(existing.role));
    if (takesSeat) {
      const seat = checkLimit(orgId, "approvers");
      if (!seat.allowed) return error(seat.error, seat.status);
    }
    const result = createInvite(orgId, email, { role, name: name || undefined });
    const groupIds = groupIdsFrom(orgId, body);
    if ("error" in groupIds) return error(groupIds.error, 404);
    if (groupIds.ids.length) setUserGroups(orgId, result.userId, groupIds.ids);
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
      .get(reenroll[1]!, orgId) as { id: string; email: string } | undefined;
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
    if (body.role !== undefined) {
      const changed = updateUserRole(orgId, userPath[1]!, body.role, session.user.id);
      if ("error" in changed) return error(changed.error, changed.status);
    }
    if (body.group_ids !== undefined) {
      const groupIds = groupIdsFrom(orgId, body);
      if ("error" in groupIds) return error(groupIds.error, 404);
      setUserGroups(orgId, userPath[1]!, groupIds.ids);
    } else if (body.group_id !== undefined) {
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

  if (req.method === "POST" && url.pathname === "/v1/dashboard/allowlist") {
    const prefix = str("url_prefix");
    if (!prefix) return error("url_prefix is required", 400);
    addAllowlist(orgId, prefix);
    return json({ ok: true });
  }

  if (req.method === "POST" && url.pathname === "/v1/dashboard/api-keys") {
    const minted = mintSystem(orgId, str("name") || "dashboard");
    return json({ token: minted.token, org_id: orgId, id: minted.id });
  }

  if (req.method === "POST" && url.pathname === "/v1/dashboard/systems") {
    const name = str("name").trim();
    if (!name) return error("name is required", 400);
    const minted = mintSystem(orgId, name, {
      identifier: str("identifier"),
      environment: str("environment"),
      kinds: normalizeKinds(body.kinds),
    });
    return json({ id: minted.id, token: minted.token, org_id: orgId });
  }

  const systemRotate = url.pathname.match(/^\/v1\/dashboard\/systems\/([^/]+)\/rotate$/);
  if (req.method === "POST" && systemRotate) {
    const rotated = rotateSystem(orgId, systemRotate[1]!);
    if (!rotated) return error("not found", 404);
    if ("error" in rotated) return error(rotated.error, rotated.status);
    return json({ id: systemRotate[1], token: rotated.token });
  }

  const systemKeyDeprecate = url.pathname.match(
    /^\/v1\/dashboard\/systems\/([^/]+)\/keys\/([^/]+)\/deprecate$/,
  );
  if (req.method === "POST" && systemKeyDeprecate) {
    const result = deprecateSystemKey(orgId, systemKeyDeprecate[1]!, systemKeyDeprecate[2]!);
    if ("error" in result) return error(result.error, result.status);
    return json({ ok: true });
  }

  const systemKeyPath = url.pathname.match(/^\/v1\/dashboard\/systems\/([^/]+)\/keys\/([^/]+)$/);
  if (req.method === "DELETE" && systemKeyPath) {
    const result = deleteSystemKey(orgId, systemKeyPath[1]!, systemKeyPath[2]!);
    if ("error" in result) return error(result.error, result.status);
    return json({ ok: true });
  }

  const systemPath = url.pathname.match(/^\/v1\/dashboard\/systems\/([^/]+)$/);
  if (req.method === "PATCH" && systemPath) {
    const result = updateSystem(orgId, systemPath[1]!, {
      name: body.name !== undefined ? str("name") : undefined,
      identifier: body.identifier !== undefined ? str("identifier") : undefined,
      environment: body.environment !== undefined ? str("environment") : undefined,
      kinds: body.kinds !== undefined ? normalizeKinds(body.kinds) : undefined,
    });
    if ("error" in result) return error(result.error, result.status);
    return json({ ok: true });
  }

  if (req.method === "DELETE" && systemPath) {
    const result = deleteSystem(orgId, systemPath[1]!);
    if ("error" in result) return error(result.error, result.status);
    return json({ ok: true });
  }

  /**
   * The org admin's own "Add to Slack" link. Same builder as the operator
   * endpoint, but the org comes from the session instead of the body, which is
   * the whole reason connecting Slack can be self-serve (ADR-0015, ZUR-38).
   */
  if (req.method === "POST" && url.pathname === "/v1/dashboard/slack/install-link") {
    if (!slackConnection(orgId).configured) {
      return error("Slack is not configured on this Quirna instance", 503);
    }
    const defaultKind = str("default_kind").trim() || "slack.request";
    return json({ url: buildSlackInstallUrl(orgId, defaultKind) });
  }

  /** Forget a workspace. Scoped by org, so one org cannot disconnect another's. */
  const slackWorkspace = url.pathname.match(/^\/v1\/dashboard\/slack\/([^/]+)$/);
  if (req.method === "DELETE" && slackWorkspace) {
    const result = await disconnectSlack(orgId, slackWorkspace[1]!);
    if ("error" in result) return error(result.error, result.status);
    return json({ ok: true, team_name: result.team_name });
  }

  if (req.method === "PATCH" && url.pathname === "/v1/dashboard/settings") {
    if (body.sso_only === true) {
      const sso = requireFeature(orgId, "sso");
      if ("error" in sso) return error(sso.error, sso.status);
    }
    return json({ settings: updateOrgSettings(orgId, body) });
  }

  return error("not found", 404);
}

/* ------------------------------------------------------------ helpers */

function conditionFrom(body: Record<string, unknown>) {
  const nested = (body.condition ?? {}) as Record<string, unknown>;
  return {
    subject: String(nested.subject ?? body.condition_subject ?? ""),
    op: conditionOpOf(nested.op ?? body.condition_op),
    value: String(nested.value ?? body.condition_value ?? ""),
  };
}

function groupIdsFrom(
  orgId: string,
  body: Record<string, unknown>,
): { ids: string[] } | { error: string } {
  const raw = Array.isArray(body.group_ids) ? body.group_ids : body.group_id ? [body.group_id] : [];
  const ids: string[] = [];
  for (const value of raw) {
    const requested = String(value ?? "").trim();
    if (!requested) continue;
    const groupId = requireGroupId(orgId, requested);
    if (!groupId) return { error: "group not found" };
    ids.push(groupId);
  }
  return { ids };
}

function requireGroupId(orgId: string, requested: string): string | null {
  if (!requested) return null;
  const group = db
    .query(`SELECT id FROM groups WHERE id = ? AND org_id = ?`)
    .get(requested, orgId) as { id: string } | undefined;
  return group?.id ?? null;
}

export type SystemKeyView = {
  id: string;
  token_prefix: string;
  status: "active" | "deprecated";
  created_at: string;
  deprecated_at: string | null;
  last_used_at: string | null;
  /** Days since this key was minted. */
  credential_age_days: number;
  rotate_soon: boolean;
};

export type SystemView = {
  id: string;
  name: string;
  identifier: string;
  environment: string;
  kinds: string[];
  created_at: string;
  keys: SystemKeyView[];
  /** False once the system already holds MAX_ACTIVE_KEYS_PER_SYSTEM active keys. */
  can_rotate: boolean;
  requests_30d: number;
};

function listSystems(orgId: string): SystemView[] {
  const rows = db
    .query(
      `SELECT id, org_id, name, identifier, environment, kinds, created_at
       FROM api_keys WHERE org_id = ? ORDER BY created_at ASC`,
    )
    .all(orgId) as ApiKeyRow[];
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const now = Date.parse(nowIso());
  return rows.map((row) => {
    const requests = db
      .query(
        `SELECT COUNT(*) AS n FROM approval_requests WHERE org_id = ? AND api_key_id = ? AND created_at >= ?`,
      )
      .get(orgId, row.id, since) as { n: number };
    let kinds: string[] = [];
    try {
      kinds = JSON.parse(row.kinds || "[]") as string[];
    } catch {
      kinds = [];
    }
    const keys = listSystemKeys(row.id).map((key) => {
      const mintedAt = Date.parse(key.created_at);
      const ageDays = Number.isFinite(mintedAt) ? Math.floor((now - mintedAt) / 86_400_000) : 0;
      return {
        id: key.id,
        token_prefix: key.token_prefix,
        status: key.status,
        created_at: key.created_at,
        deprecated_at: key.deprecated_at || null,
        last_used_at: key.last_used_at || null,
        credential_age_days: ageDays,
        rotate_soon: key.status === "active" && ageDays >= ROTATE_AFTER_DAYS,
      };
    });
    const activeCount = keys.filter((k) => k.status === "active").length;
    return {
      id: row.id,
      name: row.name,
      identifier: row.identifier,
      environment: row.environment,
      kinds,
      created_at: row.created_at,
      keys,
      can_rotate: activeCount < MAX_ACTIVE_KEYS_PER_SYSTEM,
      requests_30d: requests.n,
    };
  });
}

type DeviceState = "enrolled" | "missing" | "cannot_approve";

function deviceFor(
  userId: string,
  role: string | undefined,
): { label: string; state: DeviceState } {
  if (!canApprove(role)) return { label: "Cannot approve", state: "cannot_approve" };
  const device = db
    .query(
      `SELECT d.name, d.push_token FROM devices d
       JOIN sessions s ON s.device_id = d.id
       WHERE d.user_id = ? AND s.expires_at > ?
       ORDER BY s.created_at DESC LIMIT 1`,
    )
    .get(userId, nowIso()) as { name: string; push_token: string | null } | undefined;
  if (!device) return { label: "No device enrolled", state: "missing" };
  const label =
    device.name?.trim() || (device.push_token ? "Enrolled · push on" : "Enrolled · push off");
  return { label, state: "enrolled" };
}

function overview(
  orgId: string,
  session: AuthedUser,
  perms: { admin: boolean; policyAdmin: boolean },
) {
  const org = db.query(`SELECT id, name, created_at FROM orgs WHERE id = ?`).get(orgId) as
    | { id: string; name: string; created_at: string }
    | undefined;
  const users = db
    .query(
      `SELECT u.id, u.email, u.name, u.role, u.created_at,
         CASE WHEN EXISTS (
           SELECT 1 FROM invites i
           WHERE i.org_id = u.org_id AND i.email = u.email AND i.claimed_at IS NOT NULL
         ) OR EXISTS (
           SELECT 1 FROM sessions s WHERE s.user_id = u.id
         ) THEN 1 ELSE 0 END AS verified,
         (SELECT MAX(d.created_at) FROM decisions d WHERE d.user_id = u.id) AS last_decision_at
       FROM users u WHERE u.org_id = ? ORDER BY u.name, u.email`,
    )
    .all(orgId) as {
    id: string;
    email: string;
    name: string;
    role: string;
    created_at: string;
    verified: number;
    last_decision_at: string | null;
  }[];
  const groups = db
    .query(
      `SELECT g.id, g.name, g.purpose, g.created_at,
         (SELECT COUNT(*) FROM group_memberships m WHERE m.group_id = g.id) AS member_count
       FROM groups g WHERE g.org_id = ? ORDER BY g.name`,
    )
    .all(orgId) as {
    id: string;
    name: string;
    purpose: string;
    created_at: string;
    member_count: number;
  }[];
  const memberships = db
    .query(
      `SELECT m.group_id, m.user_id, g.name AS group_name
       FROM group_memberships m
       JOIN groups g ON g.id = m.group_id
       WHERE g.org_id = ?`,
    )
    .all(orgId) as { group_id: string; user_id: string; group_name: string }[];
  const defaultPolicy = db
    .query(
      `SELECT group_id, tier, required_approvals, requester_can_approve, timeout_seconds
       FROM org_default_policies WHERE org_id = ?`,
    )
    .get(orgId);
  const kindPolicies = listKindPolicies(orgId);
  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  const policyCount = new Map<string, number>();
  for (const policy of kindPolicies) {
    for (const groupId of new Set(policy.paths.flat().map((line) => line.group_id))) {
      policyCount.set(groupId, (policyCount.get(groupId) ?? 0) + 1);
    }
  }
  const allowlist = db
    .query(`SELECT id, url_prefix, created_at FROM endpoint_allowlist WHERE org_id = ?`)
    .all(orgId);
  return {
    org,
    me: {
      id: session.user.id,
      role: session.user.role,
      email: session.user.email,
      name: session.user.name,
    },
    permissions: perms,
    users: users.map((user) => {
      const mine = memberships.filter((m) => m.user_id === user.id);
      return {
        ...user,
        verified: user.verified === 1,
        group_ids: mine.map((m) => m.group_id),
        groups: mine.map((m) => ({ id: m.group_id, name: m.group_name })),
        device: deviceFor(user.id, user.role),
        can_approve: canApprove(user.role),
      };
    }),
    groups: groups.map((group) => ({
      ...group,
      policy_count: policyCount.get(group.id) ?? 0,
    })),
    memberships,
    defaultPolicy,
    kindPolicies: kindPolicies.map((policy) => ({
      ...policy,
      paths: policy.paths.map((path: PolicyPath) =>
        path.map((line) => ({ ...line, group_name: groupName.get(line.group_id) ?? "—" })),
      ),
    })),
    systems: perms.admin ? listSystems(orgId) : [],
    // Only admins may connect a workspace, so only they are told about one.
    slack: perms.admin ? slackConnection(orgId) : null,
    settings: getOrgSettings(orgId),
    allowlist,
    plan: getPlan(orgId),
    usage: usageSummary(orgId),
    // Soft-cap banner (ZUR-27): the Console shows it, never acts on it.
    planNotice: planNotice(orgId),
  };
}
