import { canApprove } from "@quirna/shared";
import { audit } from "./audit";
import { config } from "./config";
import { db } from "./db";
import { nowIso } from "./ids";
import { log } from "./log";

/**
 * The plan ladder, and the one place that answers "what may this org do".
 *
 * Entitlements are server-side, always: the phone and the Console never
 * decide anything from a plan name — they only display what this module
 * reports through the dashboard API. Every enforcement point in apps/api
 * calls `checkLimit` / `requireFeature` here rather than reading the `plan`
 * column itself, so the ladder can move without hunting for predicates.
 *
 * Pricing is per approver, never per request: a customer who hesitates
 * before sending an approval approves in Slack by hand instead, which is
 * the behaviour the product exists to replace.
 */

export const PLAN_IDS = ["free", "team"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export const PLAN_STATUSES = ["active", "trialing", "past_due", "canceled"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

/** `null` = unlimited. */
export type PlanLimits = {
  approvers: number | null;
  policies: number | null;
  requests_per_month: number | null;
  signed_export: boolean;
};

export type PlanDefinition = {
  id: PlanId;
  name: string;
  /** USD 18 is a hypothesis to move with data, not a conviction. */
  price_usd_per_approver_month: number;
  limits: PlanLimits;
};

export const PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: "free",
    name: "Free",
    price_usd_per_approver_month: 0,
    limits: {
      approvers: 3,
      // Two, not one: with a single Kind Policy next to the default you can
      // never see kind policies being chosen between — the feature itself.
      policies: 2,
      requests_per_month: 100,
      signed_export: false,
    },
  },
  team: {
    id: "team",
    name: "Team",
    price_usd_per_approver_month: 18,
    limits: {
      approvers: null,
      policies: null,
      requests_per_month: null,
      signed_export: true,
    },
  },
};

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === "string" && (PLAN_IDS as readonly string[]).includes(value);
}

export function isPlanStatus(value: unknown): value is PlanStatus {
  return typeof value === "string" && (PLAN_STATUSES as readonly string[]).includes(value);
}

export type OrgPlan = {
  /** The plan the org is signed up for. */
  id: PlanId;
  name: string;
  status: PlanStatus;
  /**
   * The plan whose limits actually apply. A canceled subscription keeps the
   * paid limits until `plan_ends_at` (what the customer already paid for),
   * then drops to free; `past_due` keeps the paid limits — delinquency
   * handling (grace period, escalating notices) is the billing webhook's
   * job, and it never freezes a customer's pipeline.
   */
  effective: PlanId;
  limits: PlanLimits;
  price_usd_per_approver_month: number;
  /** End of the paid period (ISO). Empty on free. */
  plan_ends_at: string | null;
  trial_ends_at: string | null;
  polar_customer_id: string | null;
  polar_subscription_id: string | null;
};

type OrgPlanRow = {
  plan: string;
  plan_status: string;
  plan_ends_at: string;
  trial_ends_at: string;
  polar_customer_id: string;
  polar_subscription_id: string;
};

const PLAN_COLUMNS =
  "plan, plan_status, plan_ends_at, trial_ends_at, polar_customer_id, polar_subscription_id";

export function getPlan(orgId: string, now: Date = new Date()): OrgPlan {
  const row = db.query(`SELECT ${PLAN_COLUMNS} FROM orgs WHERE id = ?`).get(orgId) as
    | OrgPlanRow
    | undefined;
  // An unknown org (or a value the ladder no longer knows) gets the free
  // tier rather than an exception: entitlements fail closed.
  const id = isPlanId(row?.plan) ? row.plan : "free";
  const status = isPlanStatus(row?.plan_status) ? row.plan_status : "active";
  const endsAt = row?.plan_ends_at || null;
  // Canceling keeps what was paid for: Team until the period ends. Without
  // a known period end there is nothing paid to honour, so drop at once.
  const paidThrough = endsAt !== null && Date.parse(endsAt) > now.getTime();
  const effective: PlanId = status === "canceled" && !paidThrough ? "free" : id;
  const definition = PLANS[effective];
  return {
    id,
    name: PLANS[id].name,
    status,
    effective,
    limits: definition.limits,
    price_usd_per_approver_month: definition.price_usd_per_approver_month,
    plan_ends_at: endsAt,
    trial_ends_at: row?.trial_ends_at || null,
    polar_customer_id: row?.polar_customer_id || null,
    polar_subscription_id: row?.polar_subscription_id || null,
  };
}

export type OrgPlanPatch = Partial<{
  plan: PlanId;
  plan_status: PlanStatus;
  plan_ends_at: string | null;
  trial_ends_at: string | null;
  polar_customer_id: string | null;
  polar_subscription_id: string | null;
}>;

/** Move an org along the ladder. Used by the operator API and the Polar webhook (billing.ts). */
export function setOrgPlan(
  orgId: string,
  patch: OrgPlanPatch,
): OrgPlan | { error: string; status: number } {
  const exists = db.query(`SELECT id FROM orgs WHERE id = ?`).get(orgId);
  if (!exists) return { error: "not found", status: 404 };
  if (patch.plan !== undefined && !isPlanId(patch.plan)) {
    return { error: `plan must be one of ${PLAN_IDS.join(", ")}`, status: 400 };
  }
  if (patch.plan_status !== undefined && !isPlanStatus(patch.plan_status)) {
    return { error: `plan_status must be one of ${PLAN_STATUSES.join(", ")}`, status: 400 };
  }
  const current = db
    .query(`SELECT ${PLAN_COLUMNS} FROM orgs WHERE id = ?`)
    .get(orgId) as OrgPlanRow;
  db.query(
    `UPDATE orgs SET plan = ?, plan_status = ?, plan_ends_at = ?, trial_ends_at = ?,
       polar_customer_id = ?, polar_subscription_id = ?
     WHERE id = ?`,
  ).run(
    patch.plan ?? current.plan,
    patch.plan_status ?? current.plan_status,
    patch.plan_ends_at !== undefined ? (patch.plan_ends_at ?? "") : current.plan_ends_at,
    patch.trial_ends_at !== undefined ? (patch.trial_ends_at ?? "") : current.trial_ends_at,
    patch.polar_customer_id !== undefined
      ? (patch.polar_customer_id ?? "")
      : current.polar_customer_id,
    patch.polar_subscription_id !== undefined
      ? (patch.polar_subscription_id ?? "")
      : current.polar_subscription_id,
    orgId,
  );
  return getPlan(orgId);
}

/* ------------------------------------------------------------ features */

export type Feature = "signed_export";

export function hasFeature(orgId: string, feature: Feature): boolean {
  return getPlan(orgId).limits[feature];
}

export function requireFeature(
  orgId: string,
  feature: Feature,
): { ok: true } | { error: string; status: 402 } {
  if (hasFeature(orgId, feature)) return { ok: true };
  const plan = getPlan(orgId);
  return {
    error: `${FEATURE_LABEL[feature]} is not included in the ${plan.name} plan; upgrade to Team to use it`,
    status: 402,
  };
}

const FEATURE_LABEL: Record<Feature, string> = {
  signed_export: "signed evidence export",
};

/* -------------------------------------------------------------- meters */

export type Meter = "approvers" | "policies" | "requests";

export type Usage = { used: number; limit: number | null };

/**
 * "Requests per month" is a rolling 30-day window — the same meter the
 * Console already shows per System as "Requests 30d" (dashboard.ts
 * listSystems), so the two numbers never disagree.
 */
const REQUEST_WINDOW_MS = 30 * 24 * 3600 * 1000;

export function usage(orgId: string, meter: Meter): Usage {
  const limits = getPlan(orgId).limits;
  switch (meter) {
    case "approvers": {
      // Seats are people who may decide: the same rule the phone applies.
      const roles = db.query(`SELECT role FROM users WHERE org_id = ?`).all(orgId) as {
        role: string | null;
      }[];
      return { used: roles.filter((r) => canApprove(r.role)).length, limit: limits.approvers };
    }
    case "policies": {
      // Kind Policies only. The default Policy is what makes an org work at
      // all, so it is never a seat on the ladder.
      const row = db
        .query(`SELECT COUNT(*) AS n FROM kind_policies WHERE org_id = ?`)
        .get(orgId) as { n: number };
      return { used: row.n, limit: limits.policies };
    }
    case "requests": {
      const since = new Date(Date.now() - REQUEST_WINDOW_MS).toISOString();
      const row = db
        .query(`SELECT COUNT(*) AS n FROM approval_requests WHERE org_id = ? AND created_at >= ?`)
        .get(orgId, since) as { n: number };
      return { used: row.n, limit: limits.requests_per_month };
    }
  }
}

export function usageSummary(orgId: string): Record<Meter, Usage> {
  return {
    approvers: usage(orgId, "approvers"),
    policies: usage(orgId, "policies"),
    requests: usage(orgId, "requests"),
  };
}

export type LimitCheck =
  | { allowed: true; used: number; limit: number | null }
  | { allowed: false; used: number; limit: number; error: string; status: 402 };

const METER_LABEL: Record<Meter, [singular: string, plural: string]> = {
  approvers: ["approver", "approvers"],
  policies: ["policy", "policies"],
  requests: ["request per month", "requests per month"],
};

/**
 * May the org add `count` more of `meter`? Answers from current usage, so
 * call it before the insert, not after. Over the line is 402 with a message
 * the Console can show as-is.
 */
export function checkLimit(orgId: string, meter: Meter, count = 1): LimitCheck {
  const { used, limit } = usage(orgId, meter);
  if (limit === null || used + count <= limit) return { allowed: true, used, limit };
  const plan = getPlan(orgId);
  recordLimitRefused(orgId, meter, used, limit, plan.id);
  const [singular, plural] = METER_LABEL[meter];
  return {
    allowed: false,
    used,
    limit,
    error: `the ${plan.name} plan allows ${limit} ${limit === 1 ? singular : plural}; upgrade to Team for unlimited`,
    status: 402,
  };
}

/**
 * ADR-0013's third signal is *which* of the three ceilings an org hits first,
 * and until ZUR-55 only the requests meter left a trace — the other two
 * refused with a 402 and were never written down, so the question had no
 * answer in the data.
 *
 * Only the first refusal per meter is recorded. The question is which limit
 * bit, not how many times someone retried the invite, and this event shows on
 * the org's Activity feed. The requests meter keeps its own rule (once per
 * rolling window, in `recordRequestOverLimit`) because that one also drives
 * the admin email; `scripts/gtm-signals.ts` reads the earliest event per meter
 * either way.
 */
function recordLimitRefused(
  orgId: string,
  meter: Meter,
  used: number,
  limit: number,
  planId: PlanId,
): void {
  const seen = db
    .query(
      `SELECT 1 FROM audit_events
       WHERE org_id = ? AND type = 'plan_limit_reached' AND json_extract(payload, '$.meter') = ?
       LIMIT 1`,
    )
    .get(orgId, meter);
  if (seen) return;
  audit(orgId, "plan_limit_reached", { meter, used, limit, plan: planId });
}

/* ------------------------------------------------------ request soft cap */

/**
 * The requests meter is the one meter that never says no at the plan line.
 *
 * The thing waiting on the other side of an Approval Request is not a human
 * at a screen, it is a calling system with a pipeline paused behind it.
 * Refusing the 101st request freezes someone's production deploy while they
 * are evaluating us for free — they pull Quirna out that afternoon. So past
 * the plan limit the request is still created; the admins are told once per
 * window (Console banner + email) and pointed at the upgrade.
 *
 * Auto-approving past the ceiling was rejected outright and must never be
 * reconsidered: a security product that fails open when someone does not
 * pay is the headline that ends the company.
 *
 * Far above the plan limit (`HARD_CEILING_MULTIPLIER`×) sits an abuse guard
 * so a runaway loop in a customer's integration cannot fill the SQLite file.
 * That one does refuse, and says it is an abuse guard, not billing.
 *
 * An unlimited plan gets the same two-part treatment, with the numbers set
 * in absolute terms rather than as a multiple of a line it does not have
 * (ZUR-62, ADR-0009). Until now it got neither, which put the guard on the
 * tier where nothing is at stake and left it off the tier that actually has
 * integrations behind it:
 *
 *   - `config.fairUseRequests` (5k) is a **fair-use mark, not a limit**. It
 *     charges nothing, refuses nothing and is never shown to the customer —
 *     metering a paid plan would price the act of using the product, which
 *     is the one thing ADR-0009 will not do. It tells *us*, once per window,
 *     that an account is worth a conversation.
 *   - `config.unlimitedRequestCeiling` (50k) is the same abuse guard as
 *     above: unmetered is not unbounded. Refusing a paying customer is worse
 *     than refusing a free one, which is exactly why the mark sits a full 10×
 *     below it — a real account growing into that volume trips the mark weeks
 *     before the ceiling and we reprice it by hand; a runaway loop covers the
 *     same distance in minutes. If a paid org ever reaches the ceiling for a
 *     legitimate reason, that is our failure to have had the conversation.
 */
export const HARD_CEILING_MULTIPLIER = 10;

export type RequestGate =
  | {
      allowed: true;
      used: number;
      limit: number | null;
      /** Past the metered plan line. Metered plans only; the customer is told. */
      over_limit: boolean;
      /** Past the fair-use mark on an unlimited plan. We are told; the customer never is. */
      fair_use_exceeded: boolean;
    }
  | {
      allowed: false;
      used: number;
      limit: number | null;
      ceiling: number;
      error: string;
      status: 429;
    };

/** Call before inserting an Approval Request. `over_limit` means this one lands past the plan line. */
export function admitRequest(orgId: string): RequestGate {
  const { used, limit } = usage(orgId, "requests");
  if (limit === null) return admitUnmetered(orgId, used);
  const ceiling = limit * HARD_CEILING_MULTIPLIER;
  if (used >= ceiling) {
    const plan = getPlan(orgId);
    return {
      allowed: false,
      used,
      limit,
      ceiling,
      error:
        `abuse guard: ${used} requests in the last 30 days is ${HARD_CEILING_MULTIPLIER}x the ${plan.name} plan's ${limit}; ` +
        `this is not a billing limit — check the caller for a runaway loop, or upgrade to Team for unlimited`,
      status: 429,
    };
  }
  return { allowed: true, used, limit, over_limit: used >= limit, fair_use_exceeded: false };
}

function admitUnmetered(orgId: string, used: number): RequestGate {
  const ceiling = config.unlimitedRequestCeiling;
  if (used >= ceiling) {
    const plan = getPlan(orgId);
    return {
      allowed: false,
      used,
      limit: null,
      ceiling,
      error:
        `abuse guard: ${used} requests in the last 30 days is past this deployment's ceiling of ${ceiling}; ` +
        `this is not a billing limit — the ${plan.name} plan is unmetered, and unmetered is not unbounded. ` +
        `Check the caller for a runaway loop, or contact support to have the ceiling raised`,
      status: 429,
    };
  }
  return {
    allowed: true,
    used,
    limit: null,
    over_limit: false,
    fair_use_exceeded: used >= config.fairUseRequests,
  };
}

export type PlanNotice =
  | {
      kind: "requests";
      meter: "requests";
      used: number;
      limit: number;
      message: string;
    }
  | {
      /** A payment failed. Polar is retrying; nothing is limited meanwhile. */
      kind: "past_due";
      message: string;
    };

/**
 * What the Console shows at the top of every page while an org is past a
 * soft cap or behind on payment; `null` when there is nothing to say. Both
 * point at the Billing area. Display only — the Console never decides
 * anything from it.
 */
export function planNotice(orgId: string): PlanNotice | null {
  const plan = getPlan(orgId);
  if (plan.status === "past_due") {
    // Delinquency never limits anyone (same reasoning as the soft cap): the
    // grace period is Polar's own payment retries, and only the webhook that
    // ends the subscription drops the org to free.
    return {
      kind: "past_due",
      message:
        "The last payment for Team failed. Nothing is blocked while it is retried; update the card in Billing to keep Team.",
    };
  }
  const { used, limit } = usage(orgId, "requests");
  if (limit === null || used <= limit) return null;
  return {
    kind: "requests",
    meter: "requests",
    used,
    limit,
    message: `${used} of the ${plan.name} plan's ${limit} requests per month used in the last 30 days. Requests keep flowing; upgrade to Team for unlimited.`,
  };
}

/**
 * Call after inserting a request that `admitRequest` flagged `over_limit`.
 * Tells the org's admins once per rolling window: an audit event, and an
 * email (logged instead under QUIRNA_DEV). Returns whether this call was
 * the one that told them.
 */
export function recordRequestOverLimit(orgId: string, now = nowIso()): boolean {
  const row = db.query(`SELECT requests_notice_at FROM orgs WHERE id = ?`).get(orgId) as
    | { requests_notice_at: string }
    | undefined;
  if (!row) return false;
  const last = row.requests_notice_at ? Date.parse(row.requests_notice_at) : 0;
  if (Date.parse(now) - last < REQUEST_WINDOW_MS) return false;
  db.query(`UPDATE orgs SET requests_notice_at = ? WHERE id = ?`).run(now, orgId);

  const { used, limit } = usage(orgId, "requests");
  const plan = getPlan(orgId);
  audit(orgId, "plan_limit_reached", { meter: "requests", used, limit, plan: plan.id });
  void emailRequestLimit(orgId, used, limit ?? 0, plan.name);
  return true;
}

async function emailRequestLimit(
  orgId: string,
  used: number,
  limit: number,
  planName: string,
): Promise<void> {
  const admins = (
    db.query(`SELECT email FROM users WHERE org_id = ? AND role = 'admin'`).all(orgId) as {
      email: string;
    }[]
  ).map((u) => u.email);
  const consoleUrl = config.dashboardOrigins[0] ?? "";
  const text = [
    `Your organization has used ${used} of the ${planName} plan's ${limit} approval requests per month (rolling 30 days).`,
    "",
    "Nothing is blocked: requests keep being created and routed to your approvers.",
    "Upgrade to Team for unlimited requests, unlimited approvers and Kind Policies, and signed evidence export.",
    "",
    consoleUrl ? `Open the Console: ${consoleUrl}` : "",
  ]
    .filter((line, i, all) => line !== "" || i !== all.length - 1)
    .join("\n");
  if (config.isDev) {
    log.info("plans.limit_reached", { org_id: orgId, used, limit, would_email: admins });
    return;
  }
  const { sendMail } = await import("./mail");
  for (const to of admins) {
    try {
      await sendMail({
        to,
        subject: `Quirna: your ${planName} plan's request limit is reached`,
        text,
      });
    } catch (err) {
      // Best effort: the request is already created; a mail failure is ours to
      // log, never the caller's to see.
      log.error("plans.limit_email_failed", { org_id: orgId, error: err });
    }
  }
}

/* --------------------------------------------------------- fair use (ours) */

/**
 * Call after inserting a request that `admitRequest` flagged
 * `fair_use_exceeded`. Tells *us* once per rolling window that an org on an
 * unmetered plan is running at a volume worth a conversation.
 *
 * Deliberately not an `audit` event, unlike the metered soft cap: org-level
 * audit rows land in the customer's signed evidence export
 * (`evidence-export.ts`), and our commercial signals have no business inside
 * a compliance artefact they hand to an auditor. A log line (ADR-0018, no
 * vendor) and an operator email are the whole mechanism.
 *
 * Returns whether this call was the one that told us.
 */
export function recordFairUse(orgId: string, now = nowIso()): boolean {
  const row = db.query(`SELECT fair_use_notice_at FROM orgs WHERE id = ?`).get(orgId) as
    | { fair_use_notice_at: string }
    | undefined;
  if (!row) return false;
  const last = row.fair_use_notice_at ? Date.parse(row.fair_use_notice_at) : 0;
  if (Date.parse(now) - last < REQUEST_WINDOW_MS) return false;
  db.query(`UPDATE orgs SET fair_use_notice_at = ? WHERE id = ?`).run(now, orgId);

  const { used } = usage(orgId, "requests");
  const approvers = usage(orgId, "approvers").used;
  const plan = getPlan(orgId);
  // Requests per approver is the ratio the pricing question turns on: seats
  // are what we charge for, requests are what we deliver, and ADR-0009 has no
  // data on how the two move together.
  log.warn("plans.fair_use_exceeded", {
    org_id: orgId,
    plan: plan.id,
    used,
    mark: config.fairUseRequests,
    ceiling: config.unlimitedRequestCeiling,
    approvers,
    requests_per_approver: approvers > 0 ? Math.round(used / approvers) : null,
  });
  void emailFairUse(orgId, used, approvers, plan.name);
  return true;
}

async function emailFairUse(
  orgId: string,
  used: number,
  approvers: number,
  planName: string,
): Promise<void> {
  const org = db.query(`SELECT name FROM orgs WHERE id = ?`).get(orgId) as
    | { name: string }
    | undefined;
  const perApprover = approvers > 0 ? Math.round(used / approvers) : null;
  const text = [
    `${org?.name ?? orgId} (${orgId}) has created ${used} approval requests in the last 30 days on the ${planName} plan.`,
    `Approvers: ${approvers}. Requests per approver: ${perApprover ?? "—"}.`,
    "",
    `That is past the fair-use mark of ${config.fairUseRequests}. Nothing was limited, charged or shown to them.`,
    `The abuse guard refuses at ${config.unlimitedRequestCeiling}.`,
    "",
    "This is the conversation trigger from ADR-0009: check whether the volume is real usage worth repricing, or a runaway integration worth telling them about.",
  ].join("\n");
  const to = config.operatorNotifyTo;
  if (config.isDev || !to) {
    log.info("plans.fair_use_email", { org_id: orgId, used, approvers, would_email: to || null });
    return;
  }
  const { sendMail } = await import("./mail");
  try {
    await sendMail({
      to,
      subject: `Quirna: ${org?.name ?? orgId} past fair use (${used}/30d)`,
      text,
    });
  } catch (err) {
    log.error("plans.fair_use_email_failed", { org_id: orgId, error: err });
  }
}
