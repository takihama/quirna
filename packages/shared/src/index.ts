export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "timed_out",
] as const;

export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const DECISIONS = ["approved", "rejected"] as const;
export type DecisionValue = (typeof DECISIONS)[number];

/**
 * Risk tier shown on the phone. Set by the Policy for a Kind; a caller may
 * raise it per request (never lower it).
 */
export const TIERS = ["routine", "elevated", "critical"] as const;
export type Tier = (typeof TIERS)[number];

export type Identifiers = Record<string, string>;

export type PolicySnapshot = {
  group_id: string;
  name: string;
  tier: Tier;
  required_approvals: number;
  requester_can_approve: boolean;
  timeout_seconds: number;
};

export type Approval = {
  id: string;
  org_id: string;
  kind: string;
  identifiers: Identifiers;
  message: string;
  requester_id: string;
  /** Display name of who or what asked (for example "Treasury Agent"). */
  requester_name: string;
  /** Free-form deployment label (for example "Production"), or null. */
  environment: string | null;
  tier: Tier;
  status: ApprovalStatus;
  callback_url: string | null;
  created_at: string;
  timeout_at: string;
  decided_at: string | null;
  decided_by: string | null;
  approved_count: number;
  policy: PolicySnapshot;
};

export type ApprovalSummary = {
  id: string;
  kind: string;
  identifiers: Identifiers;
  message: string;
  requester_id: string;
  requester_name: string;
  environment: string | null;
  tier: Tier;
  status: ApprovalStatus;
  created_at: string;
  timeout_at: string;
};

export type CreateApprovalInput = {
  kind: string;
  identifiers: Identifiers;
  /** Short imperative title, shown as the request headline: "Withdraw 250,000 USDC". */
  message: string;
  requester_id: string;
  requester_name?: string;
  environment?: string;
  tier?: Tier;
  callback_url?: string;
};

/**
 * One decision (or the lack of one) as seen from a phone's Activity screen.
 * `status: "pending"` is not a terminal outcome — it means the caller already
 * decided (`my_decision` is set) but the approval is still open, awaiting
 * other approvers. Deliberate deviation from the design canvas; see
 * docs/mobile-design.md.
 */
export type ActivityItem = {
  id: string;
  kind: string;
  message: string;
  requester_name: string;
  environment: string | null;
  tier: Tier;
  status: ApprovalStatus;
  decided_at: string;
  my_decision: DecisionValue | null;
};

export type WebhookBody = {
  approval_id: string;
  kind: string;
  identifiers: Identifiers;
  message: string;
  requester_id: string;
  environment: string | null;
  tier: Tier;
  decision: "approved" | "rejected";
  decided_by: string | null;
  decided_at: string;
  event_id: string;
  timestamp: string;
};

export const WEBHOOK_HEADERS = {
  signature: "x-checkpoint-signature",
  timestamp: "x-checkpoint-timestamp",
  eventId: "x-checkpoint-event-id",
  keyId: "x-checkpoint-key-id",
} as const;

export const TIMESTAMP_SKEW_MS = 5 * 60 * 1000;

export function isTier(value: unknown): value is Tier {
  return typeof value === "string" && (TIERS as readonly string[]).includes(value);
}

/** Highest of two tiers. Callers may raise a Policy's tier, never lower it. */
export function maxTier(a: Tier, b: Tier): Tier {
  return TIERS.indexOf(a) >= TIERS.indexOf(b) ? a : b;
}

/**
 * Android notification channel id for a tier — one per tier so a critical
 * request can ring/vibrate differently from a routine one (the canvas's
 * tier colors have no OS-level equivalent, but urgency does). The API sets
 * this as `channelId` on the Expo push payload; the mobile app must create
 * a matching channel (`configureNotifications` in `utils/push.ts`) with
 * that exact id, or Android silently falls back to its default channel.
 */
export function androidChannelForTier(tier: Tier): string {
  return `approvals-${tier}`;
}
