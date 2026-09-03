export const APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "timed_out",
] as const;

export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const DECISIONS = ["approved", "rejected"] as const;
export type DecisionValue = (typeof DECISIONS)[number];

export type Identifiers = Record<string, string>;

export type PolicySnapshot = {
  group_id: string;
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
  status: ApprovalStatus;
  created_at: string;
  timeout_at: string;
};

export type CreateApprovalInput = {
  kind: string;
  identifiers: Identifiers;
  message: string;
  requester_id: string;
  callback_url?: string;
};

export type WebhookBody = {
  approval_id: string;
  kind: string;
  identifiers: Identifiers;
  message: string;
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
