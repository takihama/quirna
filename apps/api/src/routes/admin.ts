import { isUserRole } from "@quirna/shared";
import {
  addAllowlist,
  addMember,
  createGroup,
  createOrg,
  findGroupByName,
  setDefaultPolicy,
  upsertKindPolicy,
} from "../admin";
import { createInvite, deliverOtp, mintSystem, normalizeKinds, requireAdmin } from "../auth";
import { db, type UserRow } from "../db";
import { setOrgPlan } from "../plans";
import { conditionOpOf, normalizePaths, tierOf } from "../policy";
import { buildSlackInstallUrl, registerSlackIntegration } from "../slack";
import { listWaitlist } from "../waitlist";

/**
 * Operator routes (`/v1/admin/*`), gated by QUIRNA_ADMIN_TOKEN. Used by
 * `bun run cli bootstrap` and support — never by a customer, so nothing here
 * is metered against the plan ladder.
 */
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
