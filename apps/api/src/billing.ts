import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "./config";
import { db } from "./db";
import { nowIso } from "./ids";
import { log } from "./log";
import { getPlan, PLANS, type PlanStatus, setOrgPlan, usage } from "./plans";

/**
 * Polar, the merchant of record (ADR-0009): checkout, the subscription
 * webhook, seat sync and the customer portal. `plans.ts` still answers
 * "what may this org do"; this module only moves an org along the ladder
 * when Polar says money moved.
 *
 * No SDK: four endpoints and one signature scheme are less code than the
 * dependency (docs/architecture.md §7).
 *
 * The org is carried to Polar twice — as checkout `metadata.org_id` (copied
 * onto the subscription) and as the customer's `external_id` — so a
 * subscription can always be mapped back, whichever one an event carries.
 */

/** Statuses of a subscription that is still being paid for, or retried. */
const LIVE: ReadonlySet<string> = new Set(["active", "trialing", "past_due", "unpaid"]);

/** Polar's seat-based products cap a subscription at this many seats. */
const MAX_SEATS = 1000;

/** Standard Webhooks' default replay window. */
const MAX_TIMESTAMP_SKEW_SECONDS = 5 * 60;

export function billingConfigured(): boolean {
  return Boolean(config.polarAccessToken && config.polarProductId);
}

/* ------------------------------------------------------------ Polar API */

type PolarResult<T> =
  | { ok: true; data: T }
  | {
      error: string;
      status: number;
      /** Polar's own status, 0 when unreachable. */
      upstream: number;
    };

async function polar<T>(method: string, path: string, body?: unknown): Promise<PolarResult<T>> {
  let res: Response;
  try {
    res = await fetch(`${config.polarApiBase}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${config.polarAccessToken}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    log.error("billing.polar_unreachable", { path, error: err });
    return {
      error: "the billing provider is unreachable; try again in a minute",
      status: 503,
      upstream: 0,
    };
  }
  if (!res.ok) {
    // Polar's error body can echo customer data; the status is what we need.
    log.error("billing.polar_error", { path, status: res.status });
    return {
      error: "the billing provider refused the request; try again later",
      status: 503,
      upstream: res.status,
    };
  }
  return { ok: true, data: (await res.json()) as T };
}

/** Seats to charge for: every person who may decide, and never zero. */
function wantedSeats(orgId: string): number {
  return Math.min(MAX_SEATS, Math.max(1, usage(orgId, "approvers").used));
}

function consoleUrl(query = ""): string {
  const origin = config.dashboardOrigins[0] ?? "http://localhost:3001";
  return `${origin}/${query}`;
}

/* ------------------------------------------------------------- checkout */

export async function createCheckout(
  orgId: string,
  email: string,
): Promise<{ url: string } | { error: string; status: number }> {
  // Checked before billing is, not after: whether this org is on its way out
  // is a fact about the org, true whether or not Polar is configured on this
  // instance (ADR-0025). Selling a subscription to an org set to disappear
  // would charge a card for something that will not be there; cancelling the
  // deletion in the Console is the way back to a checkout.
  const scheduled = db.query(`SELECT delete_after FROM orgs WHERE id = ?`).get(orgId) as
    | { delete_after: string }
    | undefined;
  if (scheduled?.delete_after) {
    return {
      error: "this organization is scheduled for deletion; cancel that first",
      status: 409,
    };
  }
  if (!billingConfigured()) {
    return { error: "billing is not configured on this Quirna instance", status: 503 };
  }
  const plan = getPlan(orgId);
  if (plan.effective === "team") {
    // Includes a canceled subscription still paid through: resubscribing
    // there would charge twice for the same days. The portal undoes a cancel.
    return {
      error: plan.polar_customer_id
        ? "this organization is already on Team; manage the subscription from Billing"
        : "this organization is already on Team",
      status: 409,
    };
  }
  const seats = wantedSeats(orgId);
  const checkout = {
    products: [config.polarProductId],
    // Locked: seats follow approvers, so a count picked at checkout would
    // only be corrected by the first seat sync — a charge, then a credit,
    // for nothing (seen in the sandbox, 2026-09-17).
    seats,
    min_seats: seats,
    max_seats: seats,
    external_customer_id: orgId,
    metadata: { org_id: orgId },
    success_url: consoleUrl("?billing=success"),
    return_url: consoleUrl("?billing=canceled"),
  };
  let created = await polar<{ url: string }>("POST", "/v1/checkouts/", {
    ...checkout,
    customer_email: email,
  });
  // The email is only a prefill, and Polar refuses any address whose domain
  // has no mail server. Better an empty field than no checkout at all.
  if ("error" in created && created.upstream === 422) {
    created = await polar<{ url: string }>("POST", "/v1/checkouts/", checkout);
  }
  if ("error" in created) return { error: created.error, status: created.status };
  return { url: created.data.url };
}

/* --------------------------------------------------------------- portal */

type PolarMember = { id: string; email?: string | null; role?: string };

/**
 * Who the portal session is for. A seat-based purchase makes the customer a
 * *team* customer, and Polar refuses a portal session for one without a
 * member. The admin opening it enters as themselves when Polar knows their
 * email, otherwise as the account's owner, then its billing manager — every
 * Quirna admin may manage billing, whoever typed the card.
 */
export function portalMember(members: PolarMember[], email: string): PolarMember | undefined {
  const wanted = email.trim().toLowerCase();
  return (
    members.find((m) => (m.email ?? "").toLowerCase() === wanted) ??
    members.find((m) => m.role === "owner") ??
    members.find((m) => m.role === "billing_manager") ??
    members[0]
  );
}

/** A short-lived link to Polar's customer portal: invoices, card, cancel. */
export async function createPortalSession(
  orgId: string,
  email: string,
): Promise<{ url: string } | { error: string; status: number }> {
  if (!billingConfigured()) {
    return { error: "billing is not configured on this Quirna instance", status: 503 };
  }
  const customerId = getPlan(orgId).polar_customer_id;
  if (!customerId) return { error: "this organization has no billing account yet", status: 404 };
  const members = await polar<{ items: PolarMember[] }>(
    "GET",
    `/v1/customers/${encodeURIComponent(customerId)}/members?limit=100`,
  );
  if ("error" in members) return { error: members.error, status: members.status };
  const member = portalMember(members.data.items ?? [], email);
  const session = await polar<{ customer_portal_url: string }>("POST", "/v1/customer-sessions/", {
    customer_id: customerId,
    ...(member ? { member_id: member.id } : {}),
    return_url: consoleUrl(),
  });
  if ("error" in session) return { error: session.error, status: session.status };
  return { url: session.data.customer_portal_url };
}

/* ----------------------------------------------------------- seat sync */

type BillingRow = {
  plan_status: string;
  polar_subscription_id: string;
  polar_seats: number;
};

function billingRow(orgId: string): BillingRow | undefined {
  return db
    .query(`SELECT plan_status, polar_subscription_id, polar_seats FROM orgs WHERE id = ?`)
    .get(orgId) as BillingRow | undefined;
}

/** Seat syncs in flight, per org; `again` = something changed meanwhile. */
const syncing = new Map<string, { again: boolean; done: Promise<void> }>();

/**
 * Push the approver count to the subscription when it has moved. Called with
 * `void` after anything that can add or remove a person who may decide; the
 * write that triggered it has already happened and never waits on Polar.
 *
 * One sync per org at a time: Polar sends several subscription events within
 * a second of a purchase, and each used to fire its own PATCH before the
 * first one had answered. A call during a sync makes it run once more after.
 *
 * Proration follows the Polar organization's default setting: adding an
 * approver mid-month must not need anyone to do anything by hand.
 */
export function syncSeats(orgId: string): Promise<void> {
  const running = syncing.get(orgId);
  if (running) {
    running.again = true;
    return running.done;
  }
  const entry = { again: false, done: Promise.resolve() };
  entry.done = (async () => {
    try {
      do {
        entry.again = false;
        await pushSeats(orgId);
      } while (entry.again);
    } finally {
      syncing.delete(orgId);
    }
  })();
  syncing.set(orgId, entry);
  return entry.done;
}

async function pushSeats(orgId: string): Promise<void> {
  if (!billingConfigured()) return;
  const row = billingRow(orgId);
  // A canceled subscription is ending; changing its seats would bill a
  // period nobody asked for.
  if (!row?.polar_subscription_id || !LIVE.has(row.plan_status)) return;
  const seats = wantedSeats(orgId);
  if (seats === row.polar_seats) return;
  const updated = await polar<{ seats: number | null }>(
    "PATCH",
    `/v1/subscriptions/${encodeURIComponent(row.polar_subscription_id)}`,
    { seats },
  );
  if ("error" in updated) {
    // Not the customer's problem to see. The next approver change, or the
    // next subscription event, tries again.
    log.error("billing.seat_sync_failed", { org_id: orgId, seats });
    return;
  }
  db.query(`UPDATE orgs SET polar_seats = ? WHERE id = ?`).run(updated.data.seats ?? seats, orgId);
  log.info("billing.seats_synced", { org_id: orgId, from: row.polar_seats, to: seats });
}

/* ------------------------------------------------------- cancel / resume */

/**
 * Stop the subscription renewing, without cutting service short (ADR-0025).
 * Called when an organization's deletion is confirmed: the org keeps Team
 * until the period it has already paid for runs out, and is charged nothing
 * more. Revoking outright was rejected — it bills for days nobody gets.
 *
 * Same endpoint and scope as `pushSeats`, so an access token that can move
 * seats can do this too.
 */
export async function cancelSubscriptionAtPeriodEnd(orgId: string): Promise<void> {
  await setCancelFlag(orgId, true, "billing.cancel_at_period_end_failed");
}

/** Undo of the above, for a deletion cancelled inside the grace window. */
export async function resumeSubscription(orgId: string): Promise<void> {
  await setCancelFlag(orgId, false, "billing.resume_failed");
}

async function setCancelFlag(orgId: string, cancel: boolean, failure: string): Promise<void> {
  if (!billingConfigured()) return;
  const row = billingRow(orgId);
  if (!row?.polar_subscription_id) return;
  // An already-dead subscription has nothing to cancel, and asking Polar to
  // resume one it has finished ending would be an error, not a no-op.
  if (!LIVE.has(row.plan_status)) return;

  const result = await polar<{ cancel_at_period_end: boolean }>(
    "PATCH",
    `/v1/subscriptions/${encodeURIComponent(row.polar_subscription_id)}`,
    { cancel_at_period_end: cancel },
  );
  if ("error" in result) {
    // Deliberately not fatal to the deletion. A subscription still renewing
    // after an org asked to close is a billing problem we can fix by hand;
    // refusing the deletion over it would be the worse failure. The webhook
    // reconciles `plan_status` either way.
    log.error(failure, { org_id: orgId });
    return;
  }
  log.info(cancel ? "billing.cancelled_at_period_end" : "billing.resumed", { org_id: orgId });
}

/* -------------------------------------------------------------- webhook */

function signingKeys(secret: string): Buffer[] {
  // Polar signs with Standard Webhooks, whose secret is `whsec_<base64 key>`.
  // Endpoints created before 2026-09-08 were signed with the UTF-8 bytes of
  // the whole string instead; Polar's own SDK accepts both, and so do we.
  const keys = [Buffer.from(secret, "utf8")];
  if (secret.startsWith("whsec_")) keys.unshift(Buffer.from(secret.slice(6), "base64"));
  return keys;
}

/**
 * Standard Webhooks verification (https://www.standardwebhooks.com). Same
 * shape as `verifySlackSignature`: `rawBody` must be the exact bytes sent,
 * the timestamp bounds replay, and the compare is timing-safe.
 */
export function verifyPolarSignature(
  secret: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  rawBody: string,
  nowSeconds = Date.now() / 1000,
): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return false;
  if (Math.abs(nowSeconds - seconds) > MAX_TIMESTAMP_SKEW_SECONDS) return false;

  const content = `${id}.${timestamp}.${rawBody}`;
  // The header may carry several `v1,<sig>` entries during a secret rotation.
  const offered = signature
    .split(" ")
    .filter((part) => part.startsWith("v1,"))
    .map((part) => Buffer.from(part.slice(3)));
  for (const key of signingKeys(secret)) {
    const expected = Buffer.from(createHmac("sha256", key).update(content).digest("base64"));
    for (const candidate of offered) {
      if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) return true;
    }
  }
  return false;
}

/** The fields of Polar's Subscription object this module reads. */
export type PolarSubscription = {
  id: string;
  status: string;
  product_id: string;
  customer_id: string;
  seats?: number | null;
  current_period_end?: string | null;
  cancel_at_period_end?: boolean;
  ends_at?: string | null;
  ended_at?: string | null;
  trial_end?: string | null;
  created_at?: string;
  modified_at?: string | null;
  metadata?: Record<string, unknown>;
  customer?: { external_id?: string | null } | null;
};

export type WebhookResult = { status: number; body: Record<string, unknown> };

export async function handlePolarWebhook(req: Request): Promise<WebhookResult> {
  const secret = config.polarWebhookSecret;
  if (!secret) return { status: 503, body: { error: "billing is not configured" } };
  const rawBody = await req.text();
  const webhookId = req.headers.get("webhook-id");
  const verified = verifyPolarSignature(
    secret,
    {
      id: webhookId,
      timestamp: req.headers.get("webhook-timestamp"),
      signature: req.headers.get("webhook-signature"),
    },
    rawBody,
  );
  if (!verified || !webhookId) return { status: 401, body: { error: "invalid signature" } };

  let event: { type?: unknown; data?: unknown };
  try {
    event = JSON.parse(rawBody) as typeof event;
  } catch {
    return { status: 400, body: { error: "invalid json" } };
  }
  const type = typeof event.type === "string" ? event.type : "";

  // Recording the delivery and applying it commit together, so a crash in
  // between leaves Polar's retry something to do instead of a no-op.
  const outcome = db.transaction(() => {
    const fresh = db
      .query(
        `INSERT INTO billing_webhook_events (id, type, received_at) VALUES (?, ?, ?)
         ON CONFLICT (id) DO NOTHING`,
      )
      .run(webhookId, type, nowIso());
    if (fresh.changes === 0) return { duplicate: true as const };
    if (!type.startsWith("subscription.")) return { ignored: type };
    return applySubscription(event.data as PolarSubscription);
  })();

  if ("duplicate" in outcome) return { status: 200, body: { ok: true, duplicate: true } };
  if ("ignored" in outcome) return { status: 200, body: { ok: true, ignored: outcome.ignored } };
  if (outcome.becamePastDue) void emailPastDue(outcome.orgId);
  // The count may have moved between checkout and payment, or while an
  // earlier sync failed.
  if (outcome.live) void syncSeats(outcome.orgId);
  return { status: 200, body: { ok: true, org_id: outcome.orgId, plan_status: outcome.status } };
}

type Applied =
  | { orgId: string; status: PlanStatus; live: boolean; becamePastDue: boolean }
  | { ignored: string };

function orgFor(sub: PolarSubscription): string | null {
  const candidates = [sub.metadata?.org_id, sub.customer?.external_id];
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate) continue;
    if (db.query(`SELECT 1 FROM orgs WHERE id = ?`).get(candidate)) return candidate;
  }
  const bySubscription = db
    .query(`SELECT id FROM orgs WHERE polar_subscription_id = ?`)
    .get(sub.id) as { id: string } | undefined;
  return bySubscription?.id ?? null;
}

/**
 * Polar's subscription status → the plan ladder.
 *
 * `unpaid` is Polar's last dunning step before it gives up; it is still
 * past due to us. `paused` and `incomplete_expired` end the paid period now.
 * `incomplete` means the first payment has not gone through: not ours yet.
 */
export function applySubscription(sub: PolarSubscription, now = nowIso()): Applied {
  if (!sub || typeof sub.id !== "string") return { ignored: "malformed subscription" };
  if (sub.product_id !== config.polarProductId) return { ignored: "other product" };
  if (sub.status === "incomplete") return { ignored: "incomplete" };

  const orgId = orgFor(sub);
  if (!orgId) {
    // 200 anyway: a 4xx makes Polar retry and, after ten, disable the
    // endpoint for every other org.
    log.warn("billing.unmapped_subscription", { subscription_id: sub.id });
    return { ignored: "no organization" };
  }

  const current = db
    .query(`SELECT plan_status, polar_subscription_id, polar_synced_at FROM orgs WHERE id = ?`)
    .get(orgId) as { plan_status: string; polar_subscription_id: string; polar_synced_at: string };
  const live = LIVE.has(sub.status);
  const sameSubscription = current.polar_subscription_id === sub.id;
  // A late event about an org's previous, ended subscription must not undo
  // the one it has now.
  if (current.polar_subscription_id && !sameSubscription && !live) {
    return { ignored: "superseded subscription" };
  }
  const version = sub.modified_at ?? sub.created_at ?? "";
  if (sameSubscription && version && current.polar_synced_at > version) {
    return { ignored: "stale event" };
  }

  let status: PlanStatus;
  let endsAt: string | null = sub.current_period_end ?? null;
  if (sub.status === "active" || sub.status === "trialing") {
    // Canceled at period end: still paid for until then, and `getPlan`
    // keeps Team exactly that long.
    status = sub.cancel_at_period_end ? "canceled" : sub.status;
  } else if (sub.status === "past_due" || sub.status === "unpaid") {
    status = "past_due";
  } else {
    status = "canceled";
    endsAt = sub.ended_at ?? sub.ends_at ?? now;
  }

  setOrgPlan(orgId, {
    plan: "team",
    plan_status: status,
    plan_ends_at: endsAt,
    trial_ends_at: sub.status === "trialing" ? (sub.trial_end ?? null) : null,
    polar_customer_id: sub.customer_id,
    polar_subscription_id: sub.id,
  });
  db.query(`UPDATE orgs SET polar_seats = ?, polar_synced_at = ? WHERE id = ?`).run(
    sub.seats ?? 0,
    version,
    orgId,
  );
  log.info("billing.subscription_applied", {
    org_id: orgId,
    subscription_id: sub.id,
    polar_status: sub.status,
    plan_status: status,
    seats: sub.seats ?? null,
  });
  return {
    orgId,
    status,
    live: status !== "canceled",
    becamePastDue: status === "past_due" && current.plan_status !== "past_due",
  };
}

/**
 * The first notice of a failed payment; the Console banner is the standing
 * one, and Polar sends its own dunning emails to the billing contact. Ours
 * goes to every admin, who may not be the person whose card it was.
 */
async function emailPastDue(orgId: string): Promise<void> {
  const admins = (
    db.query(`SELECT email FROM users WHERE org_id = ? AND role = 'admin'`).all(orgId) as {
      email: string;
    }[]
  ).map((u) => u.email);
  const text = [
    `The last payment for your organization's ${PLANS.team.name} plan failed.`,
    "",
    "Nothing is blocked: approvals keep flowing and every Team feature keeps working while the payment is retried.",
    "If it keeps failing, the organization moves to the Free plan's limits when the subscription ends.",
    "",
    `Update the card from Billing in the Console: ${consoleUrl()}`,
  ].join("\n");
  if (config.isDev) {
    log.info("billing.past_due", { org_id: orgId, would_email: admins });
    return;
  }
  const { sendMail } = await import("./mail");
  for (const to of admins) {
    try {
      await sendMail({ to, subject: "Quirna: a payment for Team failed", text });
    } catch (err) {
      log.error("billing.past_due_email_failed", { org_id: orgId, error: err });
    }
  }
}

/* ---------------------------------------------------------------- view */

export type BillingView = {
  /** Whether this instance can take payments at all. */
  configured: boolean;
  /** Seats the subscription charges for (0 without one). */
  seats: number;
  /** People who may decide right now — what the next seat sync will charge. */
  approvers: number;
  price_usd_per_seat_month: number;
  /** A Polar customer exists, so the portal has something to show. */
  has_portal: boolean;
};

export function billingView(orgId: string): BillingView {
  const row = db.query(`SELECT polar_seats FROM orgs WHERE id = ?`).get(orgId) as
    | { polar_seats: number }
    | undefined;
  return {
    configured: billingConfigured(),
    seats: row?.polar_seats ?? 0,
    approvers: usage(orgId, "approvers").used,
    price_usd_per_seat_month: PLANS.team.price_usd_per_approver_month,
    has_portal: Boolean(getPlan(orgId).polar_customer_id),
  };
}
