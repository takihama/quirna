import { canApprove } from "@quirna/shared";
import { db } from "./db";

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
  sso: boolean;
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
      sso: false,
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
      sso: true,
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
  const row = db
    .query(`SELECT ${PLAN_COLUMNS} FROM orgs WHERE id = ?`)
    .get(orgId) as OrgPlanRow | undefined;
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

/** Move an org along the ladder. Used by the operator API and, later, the billing webhook. */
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

export type Feature = "signed_export" | "sso";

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
  sso: "single sign-on only",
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
      const roles = db
        .query(`SELECT role FROM users WHERE org_id = ?`)
        .all(orgId) as { role: string | null }[];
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
        .query(
          `SELECT COUNT(*) AS n FROM approval_requests WHERE org_id = ? AND created_at >= ?`,
        )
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
  const [singular, plural] = METER_LABEL[meter];
  return {
    allowed: false,
    used,
    limit,
    error: `the ${plan.name} plan allows ${limit} ${limit === 1 ? singular : plural}; upgrade to Team for unlimited`,
    status: 402,
  };
}
