import { afterEach, expect, test } from "bun:test";
import {
  addAllowlist,
  addMember,
  createGroup,
  createOrg,
  setDefaultPolicy,
  updateUserRole,
  upsertKindPolicy,
} from "./admin";
import { handle } from "./app";
import { createApproval } from "./approvals";
import { createInvite, issueSession } from "./auth";
import { db, type UserRow } from "./db";
import {
  admitRequest,
  checkLimit,
  getPlan,
  HARD_CEILING_MULTIPLIER,
  hasFeature,
  PLANS,
  planNotice,
  recordFairUse,
  recordRequestOverLimit,
  requireFeature,
  setOrgPlan,
  usage,
  usageSummary,
} from "./plans";
import { getOrgSettings } from "./settings";
import { resetDb } from "./test-support";

afterEach(() => {
  resetDb();
});

function seed() {
  const org = createOrg("Ladder");
  const group = createGroup(org.id, "ops");
  setDefaultPolicy(org.id, group.id, 1, false, 60);
  return { org, group };
}

function sessionFor(orgId: string, email: string, role: "admin" | "approver" = "admin") {
  const { userId } = createInvite(orgId, email, { role });
  const user = db
    .query(`SELECT id, org_id, email, name, role, created_at FROM users WHERE id = ?`)
    .get(userId) as UserRow;
  return issueSession(user).token;
}

function dashboard(token: string, path: string, init: RequestInit = {}) {
  return handle(
    new Request(`http://quirna.test${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(init.headers ?? {}),
      },
    }),
  );
}

/* --------------------------------------------------------- definitions */

test("every org starts on the free tier, active", () => {
  const { org } = seed();
  const plan = getPlan(org.id);
  expect(plan.id).toBe("free");
  expect(plan.status).toBe("active");
  expect(plan.effective).toBe("free");
  expect(plan.limits).toEqual(PLANS.free.limits);
  expect(plan.price_usd_per_approver_month).toBe(0);
  expect(plan.polar_subscription_id).toBeNull();
});

test("an unknown org is treated as free (fail closed), not an exception", () => {
  expect(getPlan("org_nope").effective).toBe("free");
  expect(hasFeature("org_nope", "signed_export")).toBe(false);
});

test("setOrgPlan moves the org to Team and back, validating input", () => {
  const { org } = seed();
  const team = setOrgPlan(org.id, {
    plan: "team",
    polar_customer_id: "cus_1",
    polar_subscription_id: "sub_1",
  });
  expect("error" in team).toBe(false);
  if ("error" in team) return;
  expect(team.effective).toBe("team");
  expect(team.limits.approvers).toBeNull();
  expect(team.polar_subscription_id).toBe("sub_1");
  // Untouched fields survive a partial patch.
  const status = setOrgPlan(org.id, { plan_status: "past_due" });
  if ("error" in status) throw new Error(status.error);
  expect(status.polar_customer_id).toBe("cus_1");

  expect(setOrgPlan(org.id, { plan: "enterprise" as never })).toMatchObject({ status: 400 });
  expect(setOrgPlan(org.id, { plan_status: "paused" as never })).toMatchObject({ status: 400 });
  expect(setOrgPlan("org_nope", { plan: "team" })).toMatchObject({ status: 404 });
});

test("a canceled Team subscription keeps Team until the paid period ends", () => {
  const { org } = seed();
  const inTenDays = new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString();
  setOrgPlan(org.id, { plan: "team", plan_status: "canceled", plan_ends_at: inTenDays });
  const canceled = getPlan(org.id);
  expect(canceled.id).toBe("team");
  expect(canceled.status).toBe("canceled");
  expect(canceled.effective).toBe("team");
  expect(canceled.plan_ends_at).toBe(inTenDays);

  // The day after the period ends, the same row reads as free.
  const later = new Date(Date.now() + 11 * 24 * 3600 * 1000);
  expect(getPlan(org.id, later).effective).toBe("free");
  expect(getPlan(org.id, later).limits.approvers).toBe(3);
});

test("a canceled subscription with no known period end drops at once; past_due keeps Team", () => {
  const { org } = seed();
  setOrgPlan(org.id, { plan: "team", plan_status: "canceled" });
  expect(getPlan(org.id).effective).toBe("free");

  setOrgPlan(org.id, { plan_status: "past_due" });
  expect(getPlan(org.id).effective).toBe("team");
});

/* -------------------------------------------------------------- meters */

test("approver seats count people who may decide, not viewers or auditors", () => {
  const { org } = seed();
  createInvite(org.id, "a@l.test", { role: "admin" });
  createInvite(org.id, "b@l.test", { role: "policy_admin" });
  createInvite(org.id, "c@l.test", { role: "viewer" });
  createInvite(org.id, "d@l.test", { role: "auditor" });
  expect(usage(org.id, "approvers")).toEqual({ used: 2, limit: 3 });
  expect(checkLimit(org.id, "approvers").allowed).toBe(true);
  createInvite(org.id, "e@l.test", { role: "approver" });
  const fourth = checkLimit(org.id, "approvers");
  expect(fourth.allowed).toBe(false);
  if (fourth.allowed) return;
  expect(fourth.status).toBe(402);
  expect(fourth.error).toContain("3 approvers");
  // Asking for room for several at once.
  setOrgPlan(org.id, { plan: "team" });
  expect(checkLimit(org.id, "approvers", 50).allowed).toBe(true);
});

test("policies count Kind Policies only, never the default", () => {
  const { org, group } = seed();
  expect(usage(org.id, "policies")).toEqual({ used: 0, limit: 2 });
  upsertKindPolicy(org.id, "refund", group.id, 1, false, 60, "Refunds");
  expect(checkLimit(org.id, "policies").allowed).toBe(true);
  upsertKindPolicy(org.id, "wire", group.id, 1, false, 60, "Wires");
  expect(usage(org.id, "policies").used).toBe(2);
  expect(checkLimit(org.id, "policies")).toMatchObject({ allowed: false, status: 402 });
});

test("requests meter is a rolling 30-day window", () => {
  process.env.QUIRNA_ALLOW_INSECURE_CALLBACKS = "1";
  const { org, group } = seed();
  const alice = createInvite(org.id, "alice@l.test");
  addMember(group.id, alice.userId);
  addAllowlist(org.id, "http://127.0.0.1:8787/");
  for (let i = 0; i < 3; i++) {
    const created = createApproval(org.id, {
      kind: "refund",
      identifiers: { i: String(i) },
      message: `Refund ${i}`,
      requester_id: "bot@l.test",
    });
    if ("error" in created) throw new Error(created.error);
  }
  // One old request outside the window must not count.
  db.query(`UPDATE approval_requests SET created_at = ? WHERE message = 'Refund 0'`).run(
    new Date(Date.now() - 40 * 24 * 3600 * 1000).toISOString(),
  );
  expect(usage(org.id, "requests")).toEqual({ used: 2, limit: 100 });
  expect(usageSummary(org.id)).toMatchObject({
    approvers: { used: 1, limit: 3 },
    policies: { used: 0, limit: 2 },
    requests: { used: 2, limit: 100 },
  });
});

/* ------------------------------------------------------ request soft cap */

/** Backfills `n` requests inside the rolling window without paying for createApproval each time. */
function backfillRequests(orgId: string, n: number, ageMs = 60_000) {
  const createdAt = new Date(Date.now() - ageMs).toISOString();
  const insert = db.query(
    `INSERT INTO approval_requests (
      id, org_id, kind, identifiers, message, requester_id, requester_name, environment, tier,
      status, callback_url, policy_group_id, policy_name, policy_required_approvals,
      policy_requester_can_approve, policy_paths, api_key_id, auto_approved, event_id,
      decided_at, timeout_at, created_at
    ) VALUES (?, ?, 'refund', '{}', 'fill', 'bot@l.test', 'Bot', '', 'routine',
      'approved', '', 'grp', 'refund', 1, 0, '[]', '', 0, 'evt', ?, ?, ?)`,
  );
  const batch = crypto.randomUUID().slice(0, 8);
  for (let i = 0; i < n; i++) {
    insert.run(`apr_fill_${batch}_${i}`, orgId, createdAt, createdAt, createdAt);
  }
}

function requestNow(orgId: string, i: number) {
  return createApproval(orgId, {
    kind: "refund",
    identifiers: { i: String(i) },
    message: `Refund ${i}`,
    requester_id: "bot@l.test",
  });
}

function limitEvents(orgId: string) {
  return db
    .query(`SELECT payload FROM audit_events WHERE org_id = ? AND type = 'plan_limit_reached'`)
    .all(orgId) as { payload: string }[];
}

test("the 101st free request is still created; admins are told once per window", () => {
  const { org, group } = seed();
  const alice = createInvite(org.id, "alice@l.test");
  addMember(group.id, alice.userId);
  createInvite(org.id, "admin@l.test", { role: "admin" });
  backfillRequests(org.id, PLANS.free.limits.requests_per_month!);
  expect(admitRequest(org.id)).toMatchObject({ allowed: true, used: 100, over_limit: true });

  const first = requestNow(org.id, 101);
  if ("error" in first) throw new Error(first.error);
  expect(first.approval.status).toBe("pending"); // never auto-approved past the line
  expect(usage(org.id, "requests").used).toBe(101);
  expect(limitEvents(org.id)).toHaveLength(1);
  expect(JSON.parse(limitEvents(org.id)[0]!.payload)).toMatchObject({
    meter: "requests",
    used: 101,
    limit: 100,
    plan: "free",
  });

  // The 102nd flows too, and does not nag again.
  const second = requestNow(org.id, 102);
  expect("error" in second).toBe(false);
  expect(limitEvents(org.id)).toHaveLength(1);
  expect(recordRequestOverLimit(org.id)).toBe(false);

  // Once the last notice is a full window old, the next one tells them again.
  const longAgo = new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString();
  db.query(`UPDATE orgs SET requests_notice_at = ? WHERE id = ?`).run(longAgo, org.id);
  expect(recordRequestOverLimit(org.id)).toBe(true);
  expect(limitEvents(org.id)).toHaveLength(2);
});

test("the Console gets a notice past the soft cap and nothing below it", async () => {
  const { org } = seed();
  const token = sessionFor(org.id, "admin@l.test");
  expect(planNotice(org.id)).toBeNull();
  backfillRequests(org.id, 100);
  expect(planNotice(org.id)).toBeNull(); // at the line is fine; past it is not
  backfillRequests(org.id, 4, 30_000);
  const notice = planNotice(org.id);
  expect(notice).toMatchObject({ meter: "requests", used: 104, limit: 100 });
  expect(notice!.message).toContain("upgrade to Team");

  const plan = (await (await dashboard(token, "/v1/dashboard/plan")).json()) as {
    notice: { used: number } | null;
  };
  expect(plan.notice?.used).toBe(104);
  const overview = (await (await dashboard(token, "/v1/dashboard/overview")).json()) as {
    planNotice: { used: number } | null;
  };
  expect(overview.planNotice?.used).toBe(104);

  setOrgPlan(org.id, { plan: "team" });
  expect(planNotice(org.id)).toBeNull();
});

test("ten times the plan limit is an abuse guard: refused, and says it is not billing", () => {
  const { org, group } = seed();
  const alice = createInvite(org.id, "alice@l.test");
  addMember(group.id, alice.userId);
  const ceiling = PLANS.free.limits.requests_per_month! * HARD_CEILING_MULTIPLIER;
  backfillRequests(org.id, ceiling - 1);

  const last = requestNow(org.id, ceiling);
  expect("error" in last).toBe(false);

  const refused = requestNow(org.id, ceiling + 1);
  expect(refused).toMatchObject({ status: 429 });
  if (!("error" in refused)) throw new Error("expected the abuse guard to refuse");
  expect(refused.error).toContain("abuse guard");
  expect(refused.error).toContain("not a billing limit");
  expect(usage(org.id, "requests").used).toBe(ceiling);

  // Team has no metered line, so the multiple does not apply to it — but it
  // is not unbounded either; its own ceiling is absolute and much further up.
  setOrgPlan(org.id, { plan: "team" });
  expect(admitRequest(org.id)).toMatchObject({
    allowed: true,
    limit: null,
    over_limit: false,
    fair_use_exceeded: false,
  });
  expect("error" in requestNow(org.id, ceiling + 2)).toBe(false);
});

test("an unmetered plan gets a fair-use mark that tells only us, and a ceiling that refuses", () => {
  const saved = {
    mark: Bun.env.QUIRNA_FAIR_USE_REQUESTS,
    ceiling: Bun.env.QUIRNA_UNLIMITED_REQUEST_CEILING,
  };
  // config reads Bun.env lazily, so small numbers here beat inserting 50k rows.
  Bun.env.QUIRNA_FAIR_USE_REQUESTS = "20";
  Bun.env.QUIRNA_UNLIMITED_REQUEST_CEILING = "25";
  try {
    const { org, group } = seed();
    addMember(group.id, createInvite(org.id, "alice@l.test").userId);
    createInvite(org.id, "admin@l.test", { role: "admin" });
    setOrgPlan(org.id, { plan: "team" });

    backfillRequests(org.id, 19);
    expect(admitRequest(org.id)).toMatchObject({ allowed: true, fair_use_exceeded: false });

    backfillRequests(org.id, 1, 30_000);
    expect(admitRequest(org.id)).toMatchObject({
      allowed: true,
      limit: null,
      used: 20,
      over_limit: false,
      fair_use_exceeded: true,
    });

    // Past the mark the request is created exactly as before — the mark is
    // ours, so nothing about it reaches the customer.
    const past = requestNow(org.id, 21);
    if ("error" in past) throw new Error(past.error);
    expect(planNotice(org.id)).toBeNull();
    // Not an audit event: those land in the customer's signed evidence export.
    expect(limitEvents(org.id)).toHaveLength(0);
    // ...and it told us exactly once in this window.
    expect(recordFairUse(org.id)).toBe(false);
    const longAgo = new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString();
    db.query(`UPDATE orgs SET fair_use_notice_at = ? WHERE id = ?`).run(longAgo, org.id);
    expect(recordFairUse(org.id)).toBe(true);

    // The ceiling is the abuse guard, and it refuses even though they pay.
    backfillRequests(org.id, 4, 90_000);
    expect(usage(org.id, "requests").used).toBe(25);
    const refused = requestNow(org.id, 26);
    expect(refused).toMatchObject({ status: 429 });
    if (!("error" in refused)) throw new Error("expected the abuse guard to refuse");
    expect(refused.error).toContain("abuse guard");
    expect(refused.error).toContain("not a billing limit");
    expect(refused.error).toContain("unmetered is not unbounded");
  } finally {
    Bun.env.QUIRNA_FAIR_USE_REQUESTS = saved.mark;
    Bun.env.QUIRNA_UNLIMITED_REQUEST_CEILING = saved.ceiling;
    if (saved.mark === undefined) delete Bun.env.QUIRNA_FAIR_USE_REQUESTS;
    if (saved.ceiling === undefined) delete Bun.env.QUIRNA_UNLIMITED_REQUEST_CEILING;
  }
});

test("the first approver and policy refusals are written down, once each (ADR-0013 signal 3)", () => {
  const { org, group } = seed();
  for (const email of ["a@l.test", "b@l.test", "c@l.test"]) {
    addMember(group.id, createInvite(org.id, email).userId);
  }
  expect(checkLimit(org.id, "approvers").allowed).toBe(false);
  // Retrying the invite is not a second data point: the question ADR-0013
  // asks is which ceiling bit first, not how many times someone pushed on it.
  expect(checkLimit(org.id, "approvers").allowed).toBe(false);
  expect(limitEvents(org.id)).toHaveLength(1);

  upsertKindPolicy(org.id, "refund", group.id, 1, false, 60, "Refund");
  upsertKindPolicy(org.id, "wire", group.id, 1, false, 60, "Wire");
  expect(checkLimit(org.id, "policies").allowed).toBe(false);
  const meters = limitEvents(org.id).map((e) => (JSON.parse(e.payload) as { meter: string }).meter);
  expect(meters).toEqual(["approvers", "policies"]);
});

/* ------------------------------------------------------------ features */

test("signed export is Team-only", () => {
  const { org } = seed();
  expect(hasFeature(org.id, "signed_export")).toBe(false);
  expect(requireFeature(org.id, "signed_export")).toMatchObject({ status: 402 });
  setOrgPlan(org.id, { plan: "team" });
  expect(hasFeature(org.id, "signed_export")).toBe(true);
  expect(requireFeature(org.id, "signed_export")).toEqual({ ok: true });
});

/* -------------------------------------------------- enforcement (HTTP) */

test("Console: the fourth approver is refused with 402; a viewer is not a seat", async () => {
  const { org } = seed();
  const token = sessionFor(org.id, "admin@l.test");
  createInvite(org.id, "two@l.test", { role: "approver" });
  createInvite(org.id, "three@l.test", { role: "approver" });

  const viewer = await dashboard(token, "/v1/dashboard/invites", {
    method: "POST",
    body: JSON.stringify({ email: "viewer@l.test", role: "viewer" }),
  });
  expect(viewer.status).toBe(200);

  const fourth = await dashboard(token, "/v1/dashboard/invites", {
    method: "POST",
    body: JSON.stringify({ email: "four@l.test", role: "approver" }),
  });
  expect(fourth.status).toBe(402);
  expect(((await fourth.json()) as { error: string }).error).toContain("upgrade to Team");
  expect(db.query(`SELECT id FROM users WHERE email = 'four@l.test'`).get()).toBeNull();

  // Re-inviting someone who already holds a seat is not a new seat.
  const again = await dashboard(token, "/v1/dashboard/invites", {
    method: "POST",
    body: JSON.stringify({ email: "two@l.test", role: "approver" }),
  });
  expect(again.status).toBe(200);

  // Promoting the viewer into a deciding role would be a fourth seat.
  const viewerId = (
    db.query(`SELECT id FROM users WHERE email = 'viewer@l.test'`).get() as { id: string }
  ).id;
  expect(updateUserRole(org.id, viewerId, "approver")).toMatchObject({ status: 402 });
  const promote = await dashboard(token, `/v1/dashboard/users/${viewerId}`, {
    method: "PATCH",
    body: JSON.stringify({ role: "approver" }),
  });
  expect(promote.status).toBe(402);

  setOrgPlan(org.id, { plan: "team" });
  const unlimited = await dashboard(token, "/v1/dashboard/invites", {
    method: "POST",
    body: JSON.stringify({ email: "four@l.test", role: "approver" }),
  });
  expect(unlimited.status).toBe(200);
});

test("Console: a third Kind Policy is refused on free; replacing one is not", async () => {
  const { org, group } = seed();
  const token = sessionFor(org.id, "admin@l.test");
  const policy = (kind: string, name: string, environment = "") =>
    dashboard(token, "/v1/dashboard/policies/kind", {
      method: "POST",
      body: JSON.stringify({ kind, name, group_id: group.id, environment }),
    });

  expect((await policy("refund", "Refunds")).status).toBe(200);
  expect((await policy("wire", "Wires")).status).toBe(200);
  // Same (kind, environment) = an edit, still within the two slots.
  expect((await policy("refund", "Refunds v2")).status).toBe(200);
  const third = await policy("ban", "Bans");
  expect(third.status).toBe(402);
  expect(usage(org.id, "policies").used).toBe(2);
  // A different environment of the same kind is a new Policy, so it counts.
  expect((await policy("refund", "Prod refunds", "Production")).status).toBe(402);

  setOrgPlan(org.id, { plan: "team" });
  expect((await policy("ban", "Bans")).status).toBe(200);
});

test("Console: no setting is plan-gated, so a Free org can still save its settings", async () => {
  const { org } = seed();
  const token = sessionFor(org.id, "admin@l.test");
  const saved = await dashboard(token, "/v1/dashboard/settings", {
    method: "PATCH",
    body: JSON.stringify({ remind_half: false }),
  });
  expect(saved.status).toBe(200);
  expect(getOrgSettings(org.id).remind_half).toBe(false);
});

test("Console: GET /v1/dashboard/plan and the overview report plan + usage", async () => {
  const { org } = seed();
  const token = sessionFor(org.id, "admin@l.test");
  const res = await dashboard(token, "/v1/dashboard/plan");
  expect(res.status).toBe(200);
  const data = (await res.json()) as {
    plan: { id: string; effective: string; limits: { approvers: number | null } };
    usage: { approvers: { used: number; limit: number | null } };
  };
  expect(data.plan.id).toBe("free");
  expect(data.plan.limits.approvers).toBe(3);
  expect(data.usage.approvers).toEqual({ used: 1, limit: 3 });

  const overview = (await (await dashboard(token, "/v1/dashboard/overview")).json()) as {
    plan?: { id: string };
    usage?: { policies: { used: number } };
  };
  expect(overview.plan?.id).toBe("free");
  expect(overview.usage?.policies.used).toBe(0);
});

test("Operator API: /v1/admin/orgs/plan moves an org along the ladder", async () => {
  process.env.QUIRNA_ADMIN_TOKEN = "test-admin";
  const { org } = seed();
  const res = await handle(
    new Request("http://quirna.test/v1/admin/orgs/plan", {
      method: "POST",
      headers: { authorization: "Bearer test-admin", "content-type": "application/json" },
      body: JSON.stringify({ org_id: org.id, plan: "team", polar_subscription_id: "sub_9" }),
    }),
  );
  expect(res.status).toBe(200);
  expect(getPlan(org.id)).toMatchObject({ effective: "team", polar_subscription_id: "sub_9" });

  const bad = await handle(
    new Request("http://quirna.test/v1/admin/orgs/plan", {
      method: "POST",
      headers: { authorization: "Bearer test-admin", "content-type": "application/json" },
      body: JSON.stringify({ org_id: org.id, plan: "gold" }),
    }),
  );
  expect(bad.status).toBe(400);
});
