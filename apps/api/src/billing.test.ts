import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { createOrg } from "./admin";
import { handle } from "./app";
import { createInvite, issueSession } from "./auth";
import { portalMember, syncSeats, verifyPolarSignature } from "./billing";
import { db, type UserRow } from "./db";
import { getPlan, planNotice, setOrgPlan } from "./plans";
import { resetDb } from "./test-support";

/** A Standard Webhooks secret: `whsec_` + base64 of the raw key. */
const KEY = Buffer.from("quirna-test-webhook-key-32-bytes");
const SECRET = `whsec_${KEY.toString("base64")}`;
const PRODUCT = "prod_team";

let polar: ReturnType<typeof stubPolar>;

beforeEach(() => {
  process.env.QUIRNA_POLAR_ACCESS_TOKEN = "polar_oat_test";
  process.env.QUIRNA_POLAR_WEBHOOK_SECRET = SECRET;
  process.env.QUIRNA_POLAR_PRODUCT_ID = PRODUCT;
  // Every test, not only the ones that expect a call: a webhook fires a seat
  // sync on its own, and tests never reach the network.
  polar = stubPolar();
});

afterEach(() => {
  polar.restore();
  delete process.env.QUIRNA_POLAR_ACCESS_TOKEN;
  delete process.env.QUIRNA_POLAR_WEBHOOK_SECRET;
  delete process.env.QUIRNA_POLAR_PRODUCT_ID;
  resetDb();
});

/* ------------------------------------------------------------- helpers */

function sign(id: string, timestamp: number, body: string, key: Buffer = KEY): string {
  return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
}

let deliveries = 0;

function webhook(
  type: string,
  data: Record<string, unknown>,
  opts: { id?: string; timestamp?: number; signature?: string } = {},
) {
  const body = JSON.stringify({ type, timestamp: new Date().toISOString(), data });
  const id = opts.id ?? `msg_${++deliveries}`;
  const timestamp = opts.timestamp ?? Math.floor(Date.now() / 1000);
  return handle(
    new Request("http://quirna.test/v1/billing/polar/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "webhook-id": id,
        "webhook-timestamp": String(timestamp),
        "webhook-signature": opts.signature ?? sign(id, timestamp, body),
      },
      body,
    }),
  );
}

function subscription(orgId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_1",
    status: "active",
    product_id: PRODUCT,
    customer_id: "cus_1",
    seats: 1,
    current_period_end: "2099-01-01T00:00:00Z",
    cancel_at_period_end: false,
    ends_at: null,
    ended_at: null,
    created_at: "2026-09-17T10:00:00Z",
    modified_at: "2026-09-17T10:00:00Z",
    metadata: { org_id: orgId },
    customer: { external_id: orgId },
    ...overrides,
  };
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
      method: "POST",
      ...init,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    }),
  );
}

type PolarCall = { method: string; path: string; body: Record<string, unknown> };

/**
 * Stub Polar's API at the fetch boundary, the way slack.test.ts stubs
 * Slack's. `respond` sets canned bodies by "METHOD /path".
 */
function stubPolar() {
  const calls: PolarCall[] = [];
  const responses: Record<string, unknown> = {};
  const refusals: Record<string, number[]> = {};
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    expect(url.origin).toBe("https://sandbox-api.polar.sh");
    const method = init?.method ?? "GET";
    const body = JSON.parse((init?.body as string | undefined) ?? "{}") as Record<string, unknown>;
    calls.push({ method, path: url.pathname, body });
    const refusal = refusals[`${method} ${url.pathname}`]?.shift();
    if (refusal) return Response.json({ error: "refused" }, { status: refusal });
    const canned = responses[`${method} ${url.pathname}`] ?? {};
    return Response.json(canned);
  }) as typeof fetch;
  return {
    calls,
    respond(canned: Record<string, unknown>) {
      Object.assign(responses, canned);
    },
    /** The next call to `key` answers `status` instead. */
    refuseOnce(key: string, status: number) {
      refusals[key] = [...(refusals[key] ?? []), status];
    },
    restore() {
      globalThis.fetch = original;
    },
  };
}

/** Lets the `void`-fired seat sync finish before asserting on it. */
async function settle() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await Bun.sleep(1);
}

/* ------------------------------------------------------------ signature */

test("verifies a Standard Webhooks signature and rejects the rest", () => {
  const now = 1_800_000_000;
  const body = '{"type":"subscription.active"}';
  const headers = (signature: string, timestamp = now) => ({
    id: "msg_1",
    timestamp: String(timestamp),
    signature,
  });
  expect(verifyPolarSignature(SECRET, headers(sign("msg_1", now, body)), body, now)).toBe(true);
  // Several signatures during a rotation: any one valid entry is enough.
  expect(
    verifyPolarSignature(SECRET, headers(`v1,bm9wZQ== ${sign("msg_1", now, body)}`), body, now),
  ).toBe(true);
  // Endpoints created before 2026-09-08: the key is the whole string's bytes.
  const legacy = sign("msg_1", now, body, Buffer.from(SECRET, "utf8"));
  expect(verifyPolarSignature(SECRET, headers(legacy), body, now)).toBe(true);

  expect(verifyPolarSignature(SECRET, headers(sign("msg_1", now, body)), `${body} `, now)).toBe(
    false,
  );
  expect(verifyPolarSignature(SECRET, headers(sign("msg_2", now, body)), body, now)).toBe(false);
  const old = now - 10 * 60;
  expect(verifyPolarSignature(SECRET, headers(sign("msg_1", old, body), old), body, now)).toBe(
    false,
  );
  expect(verifyPolarSignature(SECRET, { id: null, timestamp: null, signature: null }, body)).toBe(
    false,
  );
});

test("the webhook refuses a bad signature and answers 503 when billing is off", async () => {
  const org = createOrg("Acme");
  const bad = await webhook("subscription.active", subscription(org.id), {
    signature: "v1,AAAA",
  });
  expect(bad.status).toBe(401);
  expect(getPlan(org.id).id).toBe("free");

  delete process.env.QUIRNA_POLAR_WEBHOOK_SECRET;
  const off = await webhook("subscription.active", subscription(org.id));
  expect(off.status).toBe(503);
});

/* ------------------------------------------------------- subscriptions */

test("an active subscription puts the org on Team and records Polar's ids", async () => {
  const org = createOrg("Acme");
  sessionFor(org.id, "admin@acme.test");
  sessionFor(org.id, "a@acme.test", "approver");
  const res = await webhook("subscription.active", subscription(org.id, { seats: 2 }));
  expect(res.status).toBe(200);
  const plan = getPlan(org.id);
  expect(plan.id).toBe("team");
  expect(plan.effective).toBe("team");
  expect(plan.status).toBe("active");
  expect(plan.polar_customer_id).toBe("cus_1");
  expect(plan.polar_subscription_id).toBe("sub_1");
  const row = db.query(`SELECT polar_seats FROM orgs WHERE id = ?`).get(org.id) as {
    polar_seats: number;
  };
  expect(row.polar_seats).toBe(2);
  await settle();
  expect(polar.calls).toEqual([]); // two approvers, two seats: nothing to push
});

test("a subscription whose seats drifted from the approvers is corrected", async () => {
  const org = createOrg("Acme");
  sessionFor(org.id, "admin@acme.test");
  // Paid for 3 at checkout; one approver was removed before the payment landed.
  polar.respond({ "PATCH /v1/subscriptions/sub_1": { seats: 1 } });
  await webhook("subscription.active", subscription(org.id, { seats: 3 }));
  await settle();
  expect(polar.calls).toEqual([
    { method: "PATCH", path: "/v1/subscriptions/sub_1", body: { seats: 1 } },
  ]);
});

test("the org is found from the customer's external id when metadata is missing", async () => {
  const org = createOrg("Acme");
  await webhook("subscription.active", subscription(org.id, { metadata: {} }));
  expect(getPlan(org.id).id).toBe("team");
});

test("a redelivered webhook is a no-op", async () => {
  const org = createOrg("Acme");
  await webhook("subscription.active", subscription(org.id), { id: "msg_same" });
  setOrgPlan(org.id, { plan: "free", plan_status: "active" });
  const again = await webhook("subscription.active", subscription(org.id), { id: "msg_same" });
  expect(again.status).toBe(200);
  expect(((await again.json()) as { duplicate?: boolean }).duplicate).toBe(true);
  expect(getPlan(org.id).id).toBe("free");
});

test("an older event arriving late does not overwrite a newer one", async () => {
  const org = createOrg("Acme");
  await webhook(
    "subscription.canceled",
    subscription(org.id, {
      status: "canceled",
      ended_at: "2026-09-17T12:00:00Z",
      modified_at: "2026-09-17T12:00:00Z",
    }),
  );
  await webhook(
    "subscription.active",
    subscription(org.id, { modified_at: "2026-09-17T11:00:00Z" }),
  );
  expect(getPlan(org.id).status).toBe("canceled");
  expect(getPlan(org.id).effective).toBe("free");
});

test("canceling at period end keeps Team until the paid period ends", async () => {
  const org = createOrg("Acme");
  const periodEnd = "2026-10-17T00:00:00Z";
  await webhook(
    "subscription.canceled",
    subscription(org.id, { cancel_at_period_end: true, current_period_end: periodEnd }),
  );
  expect(getPlan(org.id, new Date("2026-10-01T00:00:00Z")).effective).toBe("team");
  expect(getPlan(org.id, new Date("2026-10-18T00:00:00Z")).effective).toBe("free");
});

test("a revoked subscription drops the org to free at once", async () => {
  const org = createOrg("Acme");
  await webhook("subscription.active", subscription(org.id));
  await webhook(
    "subscription.revoked",
    subscription(org.id, {
      status: "canceled",
      ended_at: "2026-09-17T12:00:00Z",
      modified_at: "2026-09-17T12:00:00Z",
    }),
  );
  expect(getPlan(org.id).effective).toBe("free");
});

test("past due keeps Team limits and shows a notice instead of blocking", async () => {
  const org = createOrg("Acme");
  await webhook("subscription.active", subscription(org.id));
  await webhook(
    "subscription.past_due",
    subscription(org.id, { status: "past_due", modified_at: "2026-09-17T12:00:00Z" }),
  );
  const plan = getPlan(org.id);
  expect(plan.status).toBe("past_due");
  expect(plan.effective).toBe("team");
  expect(plan.limits.approvers).toBeNull();
  expect(planNotice(org.id)?.kind).toBe("past_due");

  // Payment recovered: the notice goes.
  await webhook(
    "subscription.active",
    subscription(org.id, { modified_at: "2026-09-18T12:00:00Z" }),
  );
  expect(planNotice(org.id)).toBeNull();
});

test("events it cannot place are acknowledged, never retried into a disabled endpoint", async () => {
  const org = createOrg("Acme");
  const other = await webhook(
    "subscription.active",
    subscription(org.id, { product_id: "prod_something_else" }),
  );
  expect(other.status).toBe(200);
  const unknown = await webhook(
    "subscription.active",
    subscription("org_missing", { customer: { external_id: "org_missing" } }),
  );
  expect(unknown.status).toBe(200);
  const order = await webhook("order.paid", { id: "ord_1" });
  expect(order.status).toBe(200);
  expect(getPlan(org.id).id).toBe("free");
});

test("a late event about an ended subscription does not undo the current one", async () => {
  const org = createOrg("Acme");
  await webhook("subscription.active", subscription(org.id, { id: "sub_new" }));
  await webhook(
    "subscription.revoked",
    subscription(org.id, { id: "sub_old", status: "canceled", ended_at: "2026-09-01T00:00:00Z" }),
  );
  expect(getPlan(org.id).polar_subscription_id).toBe("sub_new");
  expect(getPlan(org.id).effective).toBe("team");
});

/* ------------------------------------------------------------ checkout */

test("checkout opens Polar with the org id and one seat per approver", async () => {
  const org = createOrg("Acme");
  const token = sessionFor(org.id, "admin@acme.test");
  createInvite(org.id, "a@acme.test", { role: "approver" });
  createInvite(org.id, "v@acme.test", { role: "viewer" });
  polar.respond({ "POST /v1/checkouts/": { url: "https://polar.test/checkout/abc" } });
  polar.calls.length = 0;
  {
    const res = await dashboard(token, "/v1/dashboard/billing/checkout");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { url: string }).url).toBe("https://polar.test/checkout/abc");
    const call = polar.calls[0]!;
    expect(call.body.products).toEqual([PRODUCT]);
    expect(call.body.seats).toBe(2); // the admin and the approver; the viewer never decides
    // Locked, so the buyer cannot pick a count the first sync would undo.
    expect(call.body.min_seats).toBe(2);
    expect(call.body.max_seats).toBe(2);
    expect(call.body.external_customer_id).toBe(org.id);
    expect(call.body.metadata).toEqual({ org_id: org.id });
    expect(call.body.customer_email).toBe("admin@acme.test");
  }
});

test("checkout retries without the email when Polar refuses its domain", async () => {
  const org = createOrg("Acme");
  const token = sessionFor(org.id, "admin@acme.test");
  polar.refuseOnce("POST /v1/checkouts/", 422);
  polar.respond({ "POST /v1/checkouts/": { url: "https://polar.test/checkout/abc" } });
  const res = await dashboard(token, "/v1/dashboard/billing/checkout");
  expect(res.status).toBe(200);
  expect(polar.calls.map((c) => c.body.customer_email)).toEqual(["admin@acme.test", undefined]);
});

test("checkout is admin-only, refused on Team, and 503 when billing is off", async () => {
  const org = createOrg("Acme");
  const admin = sessionFor(org.id, "admin@acme.test");
  const approver = sessionFor(org.id, "a@acme.test", "approver");
  expect((await dashboard(approver, "/v1/dashboard/billing/checkout")).status).toBe(403);

  setOrgPlan(org.id, { plan: "team", plan_status: "active" });
  expect((await dashboard(admin, "/v1/dashboard/billing/checkout")).status).toBe(409);

  setOrgPlan(org.id, { plan: "free" });
  delete process.env.QUIRNA_POLAR_ACCESS_TOKEN;
  expect((await dashboard(admin, "/v1/dashboard/billing/checkout")).status).toBe(503);
});

test("a Polar outage is a 503 with a message, not a crash", async () => {
  const org = createOrg("Acme");
  const token = sessionFor(org.id, "admin@acme.test");
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch;
  try {
    const res = await dashboard(token, "/v1/dashboard/billing/checkout");
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toContain("billing provider");
  } finally {
    globalThis.fetch = original;
  }
});

/* -------------------------------------------------------------- portal */

test("the portal link needs a Polar customer", async () => {
  const org = createOrg("Acme");
  const token = sessionFor(org.id, "admin@acme.test");
  expect((await dashboard(token, "/v1/dashboard/billing/portal")).status).toBe(404);

  setOrgPlan(org.id, { polar_customer_id: "cus_1" });
  polar.respond({
    "GET /v1/customers/cus_1/members": {
      items: [
        { id: "mem_other", email: "someone@acme.test", role: "member" },
        { id: "mem_owner", email: "card@acme.test", role: "owner" },
      ],
    },
    "POST /v1/customer-sessions/": { customer_portal_url: "https://polar.test/portal/xyz" },
  });
  polar.calls.length = 0;
  {
    const res = await dashboard(token, "/v1/dashboard/billing/portal");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { url: string }).url).toBe("https://polar.test/portal/xyz");
    const session = polar.calls.find((c) => c.path === "/v1/customer-sessions/")!;
    expect(session.body.customer_id).toBe("cus_1");
    // Seat-based customers are team customers: Polar needs a member. This
    // admin is not one, so they enter as the owner.
    expect(session.body.member_id).toBe("mem_owner");
  }
});

test("an admin who is a Polar member enters the portal as themselves", () => {
  const members = [
    { id: "mem_owner", email: "card@acme.test", role: "owner" },
    { id: "mem_me", email: "Me@Acme.test", role: "member" },
    { id: "mem_billing", email: "b@acme.test", role: "billing_manager" },
  ];
  expect(portalMember(members, "me@acme.test")?.id).toBe("mem_me");
  expect(portalMember(members, "nobody@acme.test")?.id).toBe("mem_owner");
  expect(portalMember(members.slice(1), "nobody@acme.test")?.id).toBe("mem_billing");
  expect(portalMember([], "me@acme.test")).toBeUndefined();
});

/* ----------------------------------------------------------- seat sync */

test("inviting an approver pushes the new seat count to the subscription", async () => {
  const org = createOrg("Acme");
  const token = sessionFor(org.id, "admin@acme.test");
  await webhook("subscription.active", subscription(org.id, { seats: 1 }));
  polar.respond({ "PATCH /v1/subscriptions/sub_1": { seats: 2 } });
  polar.calls.length = 0;
  {
    const res = await dashboard(token, "/v1/dashboard/invites", {
      body: JSON.stringify({ email: "b@acme.test", role: "approver" }),
    });
    expect(res.status).toBe(200);
    await settle();
    const patch = polar.calls.find((c) => c.method === "PATCH");
    expect(patch?.path).toBe("/v1/subscriptions/sub_1");
    expect(patch?.body).toEqual({ seats: 2 });
    const row = db.query(`SELECT polar_seats FROM orgs WHERE id = ?`).get(org.id) as {
      polar_seats: number;
    };
    expect(row.polar_seats).toBe(2);
  }
});

test("a burst of syncs sends one update to Polar", async () => {
  const org = createOrg("Acme");
  sessionFor(org.id, "admin@acme.test");
  sessionFor(org.id, "a@acme.test", "approver");
  await webhook("subscription.active", subscription(org.id, { seats: 2 }));
  await settle();
  polar.calls.length = 0;
  polar.respond({ "PATCH /v1/subscriptions/sub_1": { seats: 3 } });
  createInvite(org.id, "b@acme.test", { role: "approver" });
  await Promise.all([syncSeats(org.id), syncSeats(org.id), syncSeats(org.id)]);
  expect(polar.calls.filter((c) => c.method === "PATCH")).toHaveLength(1);
});

test("seat sync leaves Polar alone when nothing changed or the subscription is ending", async () => {
  const org = createOrg("Acme");
  sessionFor(org.id, "admin@acme.test");
  polar.calls.length = 0;
  await syncSeats(org.id); // no subscription at all
  await webhook("subscription.active", subscription(org.id, { seats: 1 }));
  await settle();
  await syncSeats(org.id); // one approver, one seat
  await webhook(
    "subscription.canceled",
    subscription(org.id, { cancel_at_period_end: true, modified_at: "2026-09-18T00:00:00Z" }),
  );
  createInvite(org.id, "b@acme.test", { role: "approver" });
  await syncSeats(org.id); // ending: do not bill another seat
  expect(polar.calls).toEqual([]);
});

/* ---------------------------------------------------------------- view */

test("the plan endpoint reports what billing the Console can offer", async () => {
  const org = createOrg("Acme");
  const token = sessionFor(org.id, "admin@acme.test");
  const res = await handle(
    new Request("http://quirna.test/v1/dashboard/plan", {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  const data = (await res.json()) as {
    billing: { configured: boolean; approvers: number; price_usd_per_seat_month: number };
  };
  expect(data.billing.configured).toBe(true);
  expect(data.billing.approvers).toBe(1);
  expect(data.billing.price_usd_per_seat_month).toBe(18);
});
