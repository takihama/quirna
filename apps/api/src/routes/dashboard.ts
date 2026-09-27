import { canApprove, isUserRole, type PolicyPath } from "@quirna/shared";
import {
  addAllowlist,
  addMember,
  createGroup,
  defaultPolicyGroupId,
  deleteGroup,
  deleteKindPolicy,
  deleteUser,
  findGroup,
  findGroupByName,
  findKindPolicy,
  findKindPolicyByKind,
  findUser,
  findUserByEmail,
  groupsOf,
  hasDefaultPolicy,
  listAllowlist,
  listKindPolicies,
  removeAllowlist,
  renameGroup,
  setDefaultPolicy,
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
import { billingView, createCheckout, createPortalSession, syncSeats } from "../billing";
import { type ApiKeyRow, db } from "../db";
import { cancelDeletion, state as deletionState, GRACE_DAYS, requestDeletion } from "../deletion";
import { MOBILE_PLATFORM } from "../devices";
import { buildCsvExport, buildJsonlExport, parseExportRange } from "../evidence-export";
import { error, json } from "../http/respond";
import type { RouteHandler, Router } from "../http/router";
import { nowIso } from "../ids";
import { isOwner, orgsForEmail, ownerOf, transferOwnership } from "../orgs";
import { checkLimit, getPlan, hasFeature, planNotice, usageSummary } from "../plans";
import { conditionOpOf, normalizePaths, tierOf } from "../policy";
import { rateLimitOrError } from "../rate-limit";
import { getOrgSettings, updateOrgSettings } from "../settings";
import { buildSlackInstallUrl, disconnectSlack, slackConnection } from "../slack";
import {
  BETA_PLATFORMS,
  type BetaPlatform,
  betaRequestsFor,
  notifyWaitlist,
  requestBetaAccess,
} from "../waitlist";

/** Evidence exports per org per hour (ADR-0017). Each one scans up to a year. */
const EXPORTS_PER_HOUR = 10;

/** Credentials older than this are flagged "rotate soon" in the console. */
const ROTATE_AFTER_DAYS = 90;

/**
 * The Console's own API (`/v1/dashboard/*`): everything the desktop console
 * reads and writes, always scoped to the session's Organization.
 *
 * Literal paths are registered before their `:id` siblings, the way every
 * route module here does it.
 */
export function registerDashboardRoutes(router: Router): void {
  /* -------------------------------------------------------------- reads */
  router.get("/v1/dashboard/overview", route(overviewRoute));
  router.get("/v1/dashboard/approvals", route(approvalsRoute));
  router.get("/v1/dashboard/api-keys", route(apiKeysRoute, "admin"));
  router.get("/v1/dashboard/systems", route(systemsRoute, "admin"));
  router.get("/v1/dashboard/export", route(exportRoute));
  router.get("/v1/dashboard/settings", route(readSettings));
  router.get("/v1/dashboard/plan", route(planRoute));
  router.get("/v1/dashboard/orgs", route(orgsRoute));

  /* -------------------------------------------------------- deletion */
  router.post("/v1/dashboard/account/deletion", route(requestAccountDeletion));
  router.delete("/v1/dashboard/account/deletion", route(cancelAccountDeletion));
  router.post("/v1/dashboard/org/deletion", route(requestOrgDeletion, "owner"));
  router.delete("/v1/dashboard/org/deletion", route(cancelOrgDeletion, "admin"));

  /* ------------------------------------------------------------ beta */
  router.post("/v1/dashboard/beta-access", route(betaAccessRoute));

  /* ----------------------------------------------------------- owner */
  router.post("/v1/dashboard/org/owner", route(transferOwnershipRoute, "owner"));

  /* ----------------------------------------------------- policy-admin */
  router.post("/v1/dashboard/policies/default", route(saveDefaultPolicy, "policyAdmin"));
  router.post("/v1/dashboard/policies/kind", route(createKindPolicy, "policyAdmin"));
  router.patch("/v1/dashboard/policies/:id", route(patchKindPolicy, "policyAdmin"));
  router.delete("/v1/dashboard/policies/:id", route(removeKindPolicy, "policyAdmin"));
  router.post("/v1/dashboard/groups/members", route(addGroupMember, "policyAdmin"));
  router.post("/v1/dashboard/groups", route(createGroupRoute, "policyAdmin"));
  router.patch("/v1/dashboard/groups/:id", route(patchGroup, "policyAdmin"));
  router.delete("/v1/dashboard/groups/:id", route(removeGroup, "policyAdmin"));

  /* ----------------------------------------------------------- admin */
  router.post("/v1/dashboard/invites", route(inviteRoute, "admin"));
  router.post("/v1/dashboard/users/:id/reenroll", route(reenrollRoute, "admin"));
  router.patch("/v1/dashboard/users/:id", route(patchUser, "admin"));
  router.delete("/v1/dashboard/users/:id", route(removeUser, "admin"));
  router.post("/v1/dashboard/allowlist", route(allowlistRoute, "admin"));
  router.delete("/v1/dashboard/allowlist/:id", route(removeAllowlistRoute, "admin"));
  router.post("/v1/dashboard/api-keys", route(mintApiKey, "admin"));
  router.post("/v1/dashboard/systems", route(createSystem, "admin"));
  router.post("/v1/dashboard/systems/:id/rotate", route(rotateSystemRoute, "admin"));
  router.post("/v1/dashboard/systems/:id/keys/:keyId/deprecate", route(deprecateKeyRoute, "admin"));
  router.delete("/v1/dashboard/systems/:id/keys/:keyId", route(deleteKeyRoute, "admin"));
  router.patch("/v1/dashboard/systems/:id", route(patchSystem, "admin"));
  router.delete("/v1/dashboard/systems/:id", route(removeSystem, "admin"));
  router.post("/v1/dashboard/slack/install-link", route(slackInstallLink, "admin"));
  router.delete("/v1/dashboard/slack/:teamId", route(slackDisconnect, "admin"));
  router.patch("/v1/dashboard/settings", route(patchSettings, "admin"));
  router.post("/v1/dashboard/billing/checkout", route(checkoutRoute, "owner"));
  router.post("/v1/dashboard/billing/portal", route(portalRoute, "owner"));
}

/**
 * Who may change what. Org admins do everything except what is the Owner's
 * (ADR-0028): Billing, closing the organization, handing it on. Policy admins
 * own policies and groups; everyone else reads. Systems (API keys) are
 * admin-only because they mint secrets.
 */
function permissions(user: AuthedUser["user"]) {
  const admin = user.role === "admin";
  const policyAdmin = admin || user.role === "policy_admin";
  const owner = admin && isOwner(user.org_id, user.id);
  return { admin, policyAdmin, owner };
}

type DashboardContext = {
  req: Request;
  url: URL;
  session: AuthedUser;
  orgId: string;
  body: Record<string, unknown>;
  /** `body[key]` as a string, the shape almost every field is read as. */
  str: (key: string) => string;
  perms: ReturnType<typeof permissions>;
};

type DashboardHandler = (
  ctx: DashboardContext,
  params: Record<string, string>,
) => Response | Promise<Response>;

/**
 * The preamble every route under this prefix shares — session, parsed body,
 * permissions — plus the one role check that route needs. A helper each route
 * calls rather than a middleware layer: there is exactly one thing to share,
 * and a route's own guard stays visible where the route is registered.
 */
function route(handler: DashboardHandler, guard?: "admin" | "policyAdmin" | "owner"): RouteHandler {
  return async ({ req, url, params }) => {
    const session = requireSession(req);
    if (!session) return error("unauthorized", 401);
    const perms = permissions(session.user);
    if (guard && !perms[guard]) {
      return error(
        guard === "owner" ? "only the organization's owner can do that" : "only admins can do that",
        403,
      );
    }
    const body =
      req.method === "GET" ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>);
    return handler(
      {
        req,
        url,
        session,
        orgId: session.user.org_id,
        body,
        str: (key: string) => String(body[key] ?? ""),
        perms,
      },
      params,
    );
  };
}

/* -------------------------------------------------------------- reads */

function overviewRoute({ orgId, session, perms }: DashboardContext): Response {
  return json(overview(orgId, session, perms));
}

function approvalsRoute({ orgId }: DashboardContext): Response {
  return json({ approvals: listForOrg(orgId) });
}

function apiKeysRoute({ orgId }: DashboardContext): Response {
  return json({ org_id: orgId, keys: listApiKeys(orgId) });
}

function systemsRoute({ orgId }: DashboardContext): Response {
  return json({ systems: listSystems(orgId) });
}

/**
 * Evidence export (ADR-0017). Admins and auditors only — it is the whole
 * record in one file. Every plan gets it; only Team gets signatures.
 */
function exportRoute({ orgId, url, session }: DashboardContext): Response {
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

function readSettings({ orgId }: DashboardContext): Response {
  return json({ settings: getOrgSettings(orgId) });
}

/** What the org is on and how much of it is used — the Billing tab's data. */
function planRoute({ orgId, perms }: DashboardContext): Response {
  return json({
    plan: getPlan(orgId),
    usage: usageSummary(orgId),
    notice: planNotice(orgId),
    // Billing is the owner's screen (ADR-0028); nobody else is sent it.
    billing: perms.owner ? billingView(orgId) : null,
  });
}

/** Organizations this email belongs to — powers "Switch organization". */
function orgsRoute({ session }: DashboardContext): Response {
  return json({ orgs: orgsForEmail(session.user.email) });
}

/* ------------------------------------------------- policy-admin writes */

function saveDefaultPolicy({ orgId, body, str }: DashboardContext): Response {
  const group = findGroup(orgId, str("group_id"));
  if (!group) return error("group is required", 400);
  setDefaultPolicy(
    orgId,
    group.id,
    Number(body.required_approvals ?? 1),
    body.requester_can_approve === true,
    Number(body.timeout_seconds ?? 14400),
    tierOf(body.tier),
  );
  return json({ ok: true });
}

function createKindPolicy({ orgId, body, str }: DashboardContext): Response {
  const kind = str("kind").trim();
  const name = str("name").trim();
  if (!kind) return error("kind is required", 400);
  if (!name) return error("name is required", 400);
  const paths = normalizePaths(body.paths);
  const group = paths.length ? null : findGroup(orgId, str("group_id"));
  if (!paths.length && !group) return error("group is required", 400);
  for (const line of paths.flat()) {
    if (!findGroup(orgId, line.group_id)) return error("group not found", 404);
  }
  // Replacing the Policy for an existing (kind, environment) is an edit;
  // only a new pair takes a slot on the ladder.
  const environment = str("environment").trim();
  if (!findKindPolicyByKind(orgId, kind, environment)) {
    const slot = checkLimit(orgId, "policies");
    if (!slot.allowed) return error(slot.error, slot.status);
  }
  const created = upsertKindPolicy(
    orgId,
    kind,
    group?.id ?? paths[0]![0]!.group_id,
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

function patchKindPolicy({ orgId, body, str }: DashboardContext, params: Record<string, string>) {
  const policyId = params.id!;
  const result = updateKindPolicy(orgId, policyId, {
    kind: body.kind !== undefined ? str("kind") : undefined,
    name: body.name !== undefined ? str("name") : undefined,
    environment: body.environment !== undefined ? str("environment") : undefined,
    tier: body.tier,
    requester_can_approve:
      typeof body.requester_can_approve === "boolean" ? body.requester_can_approve : undefined,
    timeout_seconds: body.timeout_seconds !== undefined ? Number(body.timeout_seconds) : undefined,
    paths: body.paths,
    condition:
      body.condition !== undefined || body.condition_op !== undefined
        ? conditionFrom(body)
        : undefined,
  });
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true, policy: findKindPolicy(orgId, policyId) });
}

function removeKindPolicy({ orgId }: DashboardContext, params: Record<string, string>): Response {
  const result = deleteKindPolicy(orgId, params.id!);
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

function createGroupRoute({ orgId, str }: DashboardContext): Response {
  const name = str("name").trim();
  if (!name) return error("name is required", 400);
  const existing = findGroupByName(orgId, name);
  if (existing) return json(existing);
  const group = createGroup(orgId, name, str("purpose"));
  // An org's first group becomes the default Policy's group: without one,
  // nothing can be routed anywhere.
  if (!hasDefaultPolicy(orgId)) setDefaultPolicy(orgId, group.id, 1, false, 14400);
  return json(group);
}

function patchGroup({ orgId, body, str }: DashboardContext, params: Record<string, string>) {
  const current = findGroup(orgId, params.id!);
  if (!current) return error("not found", 404);
  const result = renameGroup(
    orgId,
    params.id!,
    body.name !== undefined ? str("name") : current.name,
    body.purpose !== undefined ? str("purpose") : undefined,
  );
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

function removeGroup({ orgId }: DashboardContext, params: Record<string, string>): Response {
  const result = deleteGroup(orgId, params.id!);
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

function addGroupMember({ orgId, str }: DashboardContext): Response {
  const groupId = str("group_id");
  const userId = str("user_id");
  if (!groupId || !userId) return error("group_id and user_id are required", 400);
  if (!findGroup(orgId, groupId) || !findUser(orgId, userId)) return error("not found", 404);
  addMember(groupId, userId);
  return json({ ok: true });
}

/* -------------------------------------------------------- admin writes */

async function inviteRoute({ orgId, body, str }: DashboardContext): Promise<Response> {
  const email = str("email").trim().toLowerCase();
  if (!email) return error("email is required", 400);
  const role = isUserRole(body.role) ? body.role : "approver";
  const name = str("name").trim();
  // A seat is taken by a new person who may decide, or by re-inviting a
  // viewer/auditor into a deciding role. Re-inviting an approver is free.
  const existing = findUserByEmail(orgId, email);
  const takesSeat = canApprove(role) && (!existing || !canApprove(existing.role));
  if (takesSeat) {
    const seat = checkLimit(orgId, "approvers");
    if (!seat.allowed) return error(seat.error, seat.status);
  }
  const result = createInvite(orgId, email, { role, name: name || undefined });
  const groupIds = groupIdsFrom(orgId, body);
  if ("error" in groupIds) return error(groupIds.error, 404);
  if (groupIds.ids.length) setUserGroups(orgId, result.userId, groupIds.ids);
  else seedDefaultGroup(orgId, result.userId, role);
  void syncSeats(orgId);
  try {
    const enroll = await deliverEnrollLink(result.userId, email);
    return json({ userId: result.userId, ...enroll });
  } catch (err) {
    const message = err instanceof Error ? err.message : "failed to send email";
    return error(message, 503);
  }
}

async function reenrollRoute(
  { orgId }: DashboardContext,
  params: Record<string, string>,
): Promise<Response> {
  const user = findUser(orgId, params.id!);
  if (!user) return error("not found", 404);
  try {
    const enroll = await deliverEnrollLink(user.id, user.email);
    return json({ userId: user.id, ...enroll });
  } catch (err) {
    const message = err instanceof Error ? err.message : "failed to send email";
    return error(message, 503);
  }
}

function patchUser(
  { orgId, session, body, str }: DashboardContext,
  params: Record<string, string>,
): Response {
  const userId = params.id!;
  if (body.name !== undefined) {
    const renamed = updateUserName(orgId, userId, str("name"));
    if ("error" in renamed) return error(renamed.error, renamed.status);
  }
  if (body.role !== undefined) {
    const changed = updateUserRole(orgId, userId, body.role, session.user.id);
    if ("error" in changed) return error(changed.error, changed.status);
    // Promoted into a deciding role with no Group, they would hear nothing.
    if (body.group_ids === undefined && body.group_id === undefined) {
      seedDefaultGroup(orgId, userId, str("role"));
    }
    void syncSeats(orgId);
  }
  if (body.group_ids !== undefined || body.group_id !== undefined) {
    const groupIds = groupIdsFrom(orgId, body);
    if ("error" in groupIds) return error(groupIds.error, 404);
    const user = findUser(orgId, userId);
    if (!groupIds.ids.length && user && canApprove(user.role)) {
      return error("someone who can decide must be in at least one group", 409);
    }
    setUserGroups(orgId, userId, groupIds.ids);
  }
  return json({ ok: true });
}

function removeUser(
  { orgId, session }: DashboardContext,
  params: Record<string, string>,
): Response {
  const result = deleteUser(orgId, params.id!, session.user.id);
  if ("error" in result) return error(result.error, result.status);
  void syncSeats(orgId);
  return json({ ok: true });
}

/**
 * Deletion (ADR-0025). Asking is done here, signed in; confirming happens
 * from a mailed link on a public route, because a session proves a login and
 * not that the person holding the laptop owns the mailbox.
 *
 * Closing the organization is the owner's (ADR-0028); cancelling a pending
 * closure is any Org admin's, because stopping something irreversible should
 * never wait on one person. Leaving is open to all: anyone may delete their
 * own account — except the owner, who hands the org on first — which is the
 * whole point of the Play requirement this satisfies.
 */
/**
 * "Request beta access" on the Console's store buttons: any role may ask.
 * The email is the session's; the body only says which app.
 */
function betaAccessRoute({ orgId, session, str }: DashboardContext): Response {
  const platform = str("platform");
  if (!(BETA_PLATFORMS as readonly string[]).includes(platform)) {
    return error(`platform must be one of ${BETA_PLATFORMS.join(", ")}`, 400);
  }
  const org = db.query(`SELECT name FROM orgs WHERE id = ?`).get(orgId) as { name: string } | null;
  const result = requestBetaAccess(session.user, org?.name ?? "", platform as BetaPlatform);
  if (result.isNew) void notifyWaitlist(result.entry);
  return json({ ok: true, beta_requested: result.platforms });
}

async function requestAccountDeletion({ orgId, session }: DashboardContext): Promise<Response> {
  const result = await requestDeletion({
    subject: "user",
    subjectId: session.user.id,
    orgId,
    actorId: session.user.id,
    to: session.user.email,
  });
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

async function cancelAccountDeletion({ orgId, session }: DashboardContext): Promise<Response> {
  const result = await cancelDeletion("user", session.user.id, orgId);
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

async function requestOrgDeletion({ orgId, session }: DashboardContext): Promise<Response> {
  const result = await requestDeletion({
    subject: "org",
    subjectId: orgId,
    orgId,
    actorId: session.user.id,
    to: session.user.email,
  });
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

async function cancelOrgDeletion({ orgId }: DashboardContext): Promise<Response> {
  const result = await cancelDeletion("org", orgId, orgId);
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

/**
 * Handing the organization to another Org admin (ADR-0028). The old owner
 * stays an Org admin; nothing else about either person changes.
 */
function transferOwnershipRoute({ orgId, session, str }: DashboardContext): Response {
  const result = transferOwnership(orgId, session.user.id, str("user_id"));
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

/**
 * Billing (ZUR-29). The owner only (ADR-0028): the checkout charges the org's card and the
 * portal shows its invoices. Both answer a Polar URL the Console opens.
 */
async function checkoutRoute({ orgId, session }: DashboardContext): Promise<Response> {
  const result = await createCheckout(orgId, session.user.email);
  if ("error" in result) return error(result.error, result.status);
  return json(result);
}

async function portalRoute({ orgId, session }: DashboardContext): Promise<Response> {
  const result = await createPortalSession(orgId, session.user.email);
  if ("error" in result) return error(result.error, result.status);
  return json(result);
}

/** Webhook allowlist (ZUR-66): the Console's Webhooks page. */
function allowlistRoute({ orgId, session, str }: DashboardContext): Response {
  const prefix = str("url_prefix");
  if (!prefix) return error("url_prefix is required", 400);
  const result = addAllowlist(orgId, prefix, { label: str("label"), actorId: session.user.id });
  if ("error" in result) return error(result.error, result.status);
  return json(result);
}

function removeAllowlistRoute(
  { orgId, session }: DashboardContext,
  params: Record<string, string>,
): Response {
  const result = removeAllowlist(orgId, params.id!, session.user.id);
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

function mintApiKey({ orgId, str }: DashboardContext): Response {
  const minted = mintSystem(orgId, str("name") || "dashboard");
  return json({ token: minted.token, org_id: orgId, id: minted.id });
}

function createSystem({ orgId, body, str }: DashboardContext): Response {
  const name = str("name").trim();
  if (!name) return error("name is required", 400);
  const minted = mintSystem(orgId, name, {
    identifier: str("identifier"),
    environment: str("environment"),
    kinds: normalizeKinds(body.kinds),
  });
  return json({ id: minted.id, token: minted.token, org_id: orgId });
}

function rotateSystemRoute({ orgId }: DashboardContext, params: Record<string, string>): Response {
  const rotated = rotateSystem(orgId, params.id!);
  if (!rotated) return error("not found", 404);
  if ("error" in rotated) return error(rotated.error, rotated.status);
  return json({ id: params.id, token: rotated.token });
}

function deprecateKeyRoute({ orgId }: DashboardContext, params: Record<string, string>): Response {
  const result = deprecateSystemKey(orgId, params.id!, params.keyId!);
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

function deleteKeyRoute({ orgId }: DashboardContext, params: Record<string, string>): Response {
  const result = deleteSystemKey(orgId, params.id!, params.keyId!);
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

function patchSystem({ orgId, body, str }: DashboardContext, params: Record<string, string>) {
  const result = updateSystem(orgId, params.id!, {
    name: body.name !== undefined ? str("name") : undefined,
    identifier: body.identifier !== undefined ? str("identifier") : undefined,
    environment: body.environment !== undefined ? str("environment") : undefined,
    kinds: body.kinds !== undefined ? normalizeKinds(body.kinds) : undefined,
  });
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

function removeSystem({ orgId }: DashboardContext, params: Record<string, string>): Response {
  const result = deleteSystem(orgId, params.id!);
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true });
}

/**
 * The org admin's own "Add to Slack" link. Same builder as the operator
 * endpoint, but the org comes from the session instead of the body, which is
 * the whole reason connecting Slack can be self-serve (ADR-0015, ZUR-38).
 */
function slackInstallLink({ orgId, str }: DashboardContext): Response {
  if (!slackConnection(orgId).configured) {
    return error("Slack is not configured on this Quirna instance", 503);
  }
  const defaultKind = str("default_kind").trim() || "slack.request";
  return json({ url: buildSlackInstallUrl(orgId, defaultKind) });
}

/** Forget a workspace. Scoped by org, so one org cannot disconnect another's. */
async function slackDisconnect(
  { orgId }: DashboardContext,
  params: Record<string, string>,
): Promise<Response> {
  const result = await disconnectSlack(orgId, params.teamId!);
  if ("error" in result) return error(result.error, result.status);
  return json({ ok: true, team_name: result.team_name });
}

/** "Every change here is written to the record" (the Settings subtitle). */
function patchSettings({ orgId, body, session }: DashboardContext): Response {
  const before = getOrgSettings(orgId);
  const settings = updateOrgSettings(orgId, body);
  const changed = (Object.keys(settings) as (keyof typeof settings)[]).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(settings[key]),
  );
  if (changed.length) {
    audit(orgId, "settings.updated", {
      user_id: session.user.id,
      changed: Object.fromEntries(changed.map((key) => [key, settings[key]])),
    });
  }
  return json({ settings });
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

/**
 * Put a new or newly promoted decider into the org default Policy's Group
 * when the console named none. Nomination is by Group alone (`groupsOf`), so
 * the alternative is someone who looks like an approver in the console and is
 * never paged by anything, not even the default Policy. Roles that cannot
 * decide are left out of it, and an existing Group set is never touched.
 */
function seedDefaultGroup(orgId: string, userId: string, role: string): void {
  if (!canApprove(role)) return;
  if (groupsOf(orgId, userId).length) return;
  const groupId = defaultPolicyGroupId(orgId);
  if (groupId) addMember(groupId, userId);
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
    const group = findGroup(orgId, requested);
    if (!group) return { error: "group not found" };
    ids.push(group.id);
  }
  return { ids };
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

type DeviceState = "enrolled" | "push_off" | "missing" | "cannot_approve";

function deviceFor(
  userId: string,
  role: string | undefined,
): { label: string; state: DeviceState } {
  if (!canApprove(role)) return { label: "Cannot approve", state: "cannot_approve" };
  // A console login also creates a device row and must not pass for an approval
  // device, so only rows the phone claimed (`platform`) count. Pre-023 rows
  // never claimed one: a push token is the old proof that they were a phone.
  // Push is how a request reaches the phone, not how it approves — a phone that
  // was denied notifications is enrolled, and says so with a warning.
  const device = db
    .query(
      `SELECT d.name, d.push_token FROM devices d
       JOIN sessions s ON s.device_id = d.id
       WHERE d.user_id = ? AND s.expires_at > ?
         AND (d.platform = ? OR d.push_token IS NOT NULL)
       ORDER BY (d.push_token IS NOT NULL) DESC, s.created_at DESC LIMIT 1`,
    )
    .get(userId, nowIso(), MOBILE_PLATFORM) as
    | { name: string; push_token: string | null }
    | undefined;
  if (!device) return { label: "No device enrolled", state: "missing" };
  const name = device.name?.trim() || "Enrolled";
  if (!device.push_token) return { label: `${name} · push off`, state: "push_off" };
  return { label: name, state: "enrolled" };
}

function overview(orgId: string, session: AuthedUser, perms: ReturnType<typeof permissions>) {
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
       FROM users u WHERE u.org_id = ? AND u.deleted_at = '' ORDER BY u.name, u.email`,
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
  // Admins only, like everything that says where signed decisions go.
  const allowlist = perms.admin ? listAllowlist(orgId) : [];
  return {
    org,
    me: {
      id: session.user.id,
      role: session.user.role,
      email: session.user.email,
      name: session.user.name,
      is_owner: perms.owner,
      beta_requested: betaRequestsFor(session.user.email),
    },
    owner_user_id: ownerOf(orgId),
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
    // Soft-cap and past-due banner (ZUR-27, ZUR-29): the Console shows it,
    // never acts on it.
    planNotice: planNotice(orgId),
    // Billing is the owner's screen (ADR-0028); nobody else is sent it.
    billing: perms.owner ? billingView(orgId) : null,
    // A pending deletion rides along with every load rather than needing its
    // own fetch: the banner has to be right on the first paint, and a stale
    // one is the difference between noticing on day 2 and on day 31.
    deletion: {
      grace_days: GRACE_DAYS,
      account: pendingDeletion("user", session.user.id),
      organization: perms.admin ? pendingDeletion("org", orgId) : null,
    },
  };
}

/** Just the two dates the banner needs, or null when nothing is pending. */
function pendingDeletion(
  subject: "user" | "org",
  subjectId: string,
): { requested_at: string; delete_after: string; confirmed: boolean } | null {
  const row = deletionState(subject, subjectId);
  if (!row?.deletion_requested_at) return null;
  return {
    requested_at: row.deletion_requested_at,
    delete_after: row.delete_after,
    confirmed: row.delete_after !== "",
  };
}
