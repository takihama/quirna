/**
 * Everything that crosses the wire is defined once, in `@quirna/sdk`, and
 * re-exported here so server code can keep importing it from `@quirna/shared`
 * as it always has. The SDK is published; if a wire shape changed in only one
 * of the two places, a customer's build would disagree with ours — so there is
 * only one place. What stays defined *in this file* is everything the API,
 * console and app share but never send to a caller.
 */

export type {
  Approval,
  ApprovalStatus,
  CreateApprovalInput,
  DecisionValue,
  ExportApproval,
  ExportApprovalLine,
  ExportAuditEventLine,
  ExportDecisionLine,
  ExportHeaderLine,
  ExportLine,
  ExportManifest,
  ExportManifestLine,
  Identifiers,
  Jwk,
  PolicyPath,
  PolicyRequirement,
  PolicySnapshot,
  Tier,
  WebhookBody,
} from "@quirna/sdk";
export {
  APPROVAL_STATUSES,
  DECISIONS,
  EXPORT_FORMAT,
  EXPORT_VERSION,
  TIERS,
  TIMESTAMP_SKEW_MS,
  WEBHOOK_HEADERS,
} from "@quirna/sdk";

import type { ApprovalStatus, DecisionValue, Identifiers, Tier } from "@quirna/sdk";
// Re-exporting does not bind these locally, and the helpers below need them.
import { TIERS } from "@quirna/sdk";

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

/** Org-wide console settings. Stored as one JSON document per Organization. */
export type OrgSettings = {
  environments: string[];
  sso_only: boolean;
  default_expiry_seconds: number;
  escalation: "nothing" | "group_owner" | "security_channel";
  remind_half: boolean;
  require_attested: boolean;
  critical_ignore_quiet: boolean;
};

export const DEFAULT_ORG_SETTINGS: OrgSettings = {
  environments: ["Production", "Staging", "Sandbox"],
  sso_only: false,
  default_expiry_seconds: 45 * 60,
  escalation: "nothing",
  remind_half: true,
  require_attested: false,
  critical_ignore_quiet: true,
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
