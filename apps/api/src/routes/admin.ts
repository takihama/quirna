import { isUserRole } from "@quirna/shared";
import {
  addAllowlist,
  addMember,
  createGroup,
  createOrg,
  defaultPolicyGroupId,
  findGroupByName,
  listGroups,
  listOrgs,
  listUsers,
  setDefaultPolicy,
  setGroupPurpose,
  upsertKindPolicy,
} from "../admin";
import { createInvite, deliverOtp, mintSystem, normalizeKinds, requireAdmin } from "../auth";
import type { RouteHandler, Router } from "../http/router";
import { setOrgPlan } from "../plans";
import { conditionOpOf, normalizePaths, tierOf } from "../policy";
import { buildSlackInstallUrl, registerSlackIntegration } from "../slack";
import { listWaitlist } from "../waitlist";

/**
 * Operator routes (`/v1/admin/*`), gated by QUIRNA_ADMIN_TOKEN. Used by
 * `bun run cli bootstrap` and support — never by a customer, so nothing here
 * is metered against the plan ladder.
 */
export function registerAdminRoutes(router: Router): void {
  router.get("/v1/admin/orgs", route(listOrgsRoute));
  router.post("/v1/admin/orgs", route(createOrgRoute));
  router.post("/v1/admin/orgs/plan", route(planRoute));
  router.get("/v1/admin/waitlist", route(waitlistRoute));
  router.get("/v1/admin/groups", route(listGroupsRoute));
  router.post("/v1/admin/groups/members", route(addMemberRoute));
  router.post("/v1/admin/groups", route(createGroupRoute));
  router.post("/v1/admin/invites", route(inviteRoute));
  router.post("/v1/admin/policies/default", route(defaultPolicyRoute));
  router.post("/v1/admin/policies/kind", route(kindPolicyRoute));
  router.post("/v1/admin/allowlist", route(allowlistRoute));
  router.post("/v1/admin/api-keys", route(apiKeyRoute));
  router.post("/v1/admin/slack-integrations", route(slackIntegrationRoute));
  router.post("/v1/admin/slack-install-link", route(slackInstallLinkRoute));
  router.get("/v1/admin/users", route(listUsersRoute));
}

type AdminContext = {
  url: URL;
  body: Record<string, unknown>;
  /** `body[key]` as a string, the shape almost every field is read as. */
  str: (key: string) => string;
  /** The CLI posts booleans as strings, so both spellings count as true. */
  requesterCanApprove: boolean;
};

type AdminHandler = (ctx: AdminContext) => Response | Promise<Response>;

/** The operator token check and the parsed body, shared by every route here. */
function route(handler: AdminHandler): RouteHandler {
  return async ({ req, url }) => {
    if (!requireAdmin(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
    const body =
      req.method === "GET" ? {} : ((await req.json().catch(() => ({}))) as Record<string, unknown>);
    return handler({
      url,
      body,
      str: (key: string) => String(body[key] ?? ""),
      requesterCanApprove:
        body.requester_can_approve === true || body.requester_can_approve === "true",
    });
  };
}

function listOrgsRoute({ url }: AdminContext): Response {
  return Response.json({ orgs: listOrgs(url.searchParams.get("name")) });
}

function createOrgRoute({ str }: AdminContext): Response {
  return Response.json(createOrg(str("name") || "Org"));
}

/**
 * Operator-side plan changes (bootstrap, support). Note the /v1/admin routes
 * are ours, not a customer's, so they are never metered against the plan
 * ladder — `bun run cli bootstrap` seeds well past the free tier.
 */
function planRoute({ body, str }: AdminContext): Response {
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

/**
 * Prospects who signed up on quirna.com. Read-only; there is no console page
 * for it (the console is org configuration, the waitlist is not an org).
 */
function waitlistRoute(): Response {
  return Response.json({ entries: listWaitlist() });
}

function listGroupsRoute({ url }: AdminContext): Response {
  const orgId = url.searchParams.get("org_id") ?? "";
  return Response.json({ groups: listGroups(orgId, url.searchParams.get("name")) });
}

function createGroupRoute({ str }: AdminContext): Response {
  const existing = findGroupByName(str("org_id"), str("name"));
  if (existing && str("purpose")) {
    existing.purpose = setGroupPurpose(existing.id, str("purpose"));
  }
  return Response.json(existing ?? createGroup(str("org_id"), str("name"), str("purpose")));
}

function addMemberRoute({ str }: AdminContext): Response {
  addMember(str("group_id"), str("user_id"));
  return Response.json({ ok: true });
}

async function inviteRoute({ body, str }: AdminContext): Promise<Response> {
  const orgId = str("org_id");
  const email = str("email");
  const result = createInvite(orgId, email, {
    name: typeof body.name === "string" ? body.name : undefined,
    role: isUserRole(body.role) ? body.role : undefined,
  });
  const groupId = defaultPolicyGroupId(orgId);
  if (groupId) addMember(groupId, result.userId);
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

function defaultPolicyRoute({ body, str, requesterCanApprove }: AdminContext): Response {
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

function kindPolicyRoute({ body, str, requesterCanApprove }: AdminContext): Response {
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

function allowlistRoute({ str }: AdminContext): Response {
  const result = addAllowlist(str("org_id"), str("url_prefix"), { label: str("label") });
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });
  return Response.json(result);
}

function apiKeyRoute({ body, str }: AdminContext): Response {
  const minted = mintSystem(str("org_id"), str("name") || "default", {
    identifier: str("identifier"),
    environment: str("environment"),
    kinds: normalizeKinds(body.kinds),
  });
  return Response.json({ token: minted.token, id: minted.id });
}

function slackIntegrationRoute({ str }: AdminContext): Response {
  const integration = registerSlackIntegration(
    str("org_id"),
    str("team_id"),
    str("signing_secret"),
    str("default_kind") || "slack.request",
    str("team_name"),
  );
  return Response.json({ id: integration.id, team_id: integration.team_id });
}

function slackInstallLinkRoute({ str }: AdminContext): Response {
  try {
    const urlStr = buildSlackInstallUrl(str("org_id"), str("default_kind") || "slack.request");
    return Response.json({ url: urlStr });
  } catch (err) {
    const message = err instanceof Error ? err.message : "failed to build install link";
    return Response.json({ error: message }, { status: 500 });
  }
}

function listUsersRoute({ url }: AdminContext): Response {
  return Response.json({ users: listUsers(url.searchParams.get("org_id") ?? "") });
}
