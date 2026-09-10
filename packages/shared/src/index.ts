import type { webcrypto } from "node:crypto";

export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "timed_out",
  "cancelled",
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

/**
 * Who may sit at the console and what they may do. `admin` = Org admin.
 * `viewer` and `auditor` can never sign a Decision (see `canApprove`).
 */
export const USER_ROLES = ["admin", "policy_admin", "approver", "auditor", "viewer"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && (USER_ROLES as readonly string[]).includes(value);
}

/** Roles that may decide an Approval Request when nominated. */
export function canApprove(role: string | undefined | null): boolean {
  return role !== "viewer" && role !== "auditor";
}

/**
 * One line of a quorum path: `n` approvals from members of `group_id`.
 * A path is satisfied when every line is; a Policy is satisfied when any
 * path is ("1 of Treasury Admins and 1 of Security Leads, or 2 of Treasury
 * Admins").
 */
export type PolicyRequirement = { group_id: string; n: number };
export type PolicyPath = PolicyRequirement[];

export const CONDITION_OPS = ["always", "gt", "gte", "is", "in"] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];

export function isConditionOp(value: unknown): value is ConditionOp {
  return typeof value === "string" && (CONDITION_OPS as readonly string[]).includes(value);
}

/**
 * When a Policy requires a human. `always` ignores subject/value. Otherwise
 * `subject` names an identifier the caller sends; if it is missing or cannot
 * be compared the request still requires approval (fail closed).
 */
export type PolicyCondition = {
  subject: string;
  op: ConditionOp;
  value: string;
};

export type PolicySnapshot = {
  group_id: string;
  name: string;
  tier: Tier;
  required_approvals: number;
  requester_can_approve: boolean;
  timeout_seconds: number;
  /** Full quorum rule. Absent on rows created before the console redesign. */
  paths?: PolicyPath[];
};

/** Org-wide console settings. Stored as one JSON document per Organization. */
export type OrgSettings = {
  environments: string[];
  sso_only: boolean;
  default_expiry_seconds: number;
  escalation: "nothing" | "group_owner" | "security_channel";
  remind_half: boolean;
  require_attested: boolean;
  critical_ignore_quiet: boolean;
  audit_export: boolean;
  retention_months: number;
  export_destination: string;
};

export const DEFAULT_ORG_SETTINGS: OrgSettings = {
  environments: ["Production", "Staging", "Sandbox"],
  sso_only: false,
  default_expiry_seconds: 45 * 60,
  escalation: "nothing",
  remind_half: true,
  require_attested: false,
  critical_ignore_quiet: true,
  audit_export: false,
  retention_months: 24,
  export_destination: "",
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
  /** True when the Policy condition did not match and no human was asked. */
  auto_approved?: boolean;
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
  signature: "x-quirna-signature",
  timestamp: "x-quirna-timestamp",
  eventId: "x-quirna-event-id",
  keyId: "x-quirna-key-id",
} as const;

export const TIMESTAMP_SKEW_MS = 5 * 60 * 1000;

/**
 * A JSON Web Key, as it travels over the wire and into `crypto.subtle`.
 *
 * This is what `crypto.subtle.exportKey("jwk", ...)` hands back, plus `kid` —
 * which the spec'd type omits but a JWKS needs, so a verifier can pick the
 * right key out of the set. Derived rather than redeclared so it can't drift
 * from the runtime's own shape.
 */
export type Jwk = webcrypto.JsonWebKey & { kid?: string };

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
