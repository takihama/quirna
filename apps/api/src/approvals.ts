import type { PolicyPath } from "@quirna/shared";
import {
  type ActivityItem,
  type Approval,
  type ApprovalStatus,
  type CreateApprovalInput,
  type DecisionValue,
  type Identifiers,
  isTier,
  maxTier,
} from "@quirna/shared";
import { validateCallbackUrl } from "./allowlist";
import { audit } from "./audit";
import { config } from "./config";
import { type ApprovalRow, db, type UserRow } from "./db";
import {
  DECISION_RECORD_TYPE,
  DECISION_RECORD_VERSION,
  signDecisionRecord,
} from "./decision-records";
import { id, nowIso, sha256Hex } from "./ids";
import { admitRequest, recordFairUse, recordRequestOverLimit } from "./plans";
import {
  conditionRequiresApproval,
  effectiveTimeoutSeconds,
  isEligible,
  parsePaths,
  pathGroupIds,
  resolvePolicy,
  satisfiedPathIndex,
  tierOf,
} from "./policy";
import { getOrgSettings } from "./settings";

/** Quorum rule snapshotted on the request (legacy rows: one group, N approvals). */
export function pathsOf(row: ApprovalRow): PolicyPath[] {
  return parsePaths(row.policy_paths, {
    group_id: row.policy_group_id,
    required_approvals: row.policy_required_approvals,
  });
}

function nominatedGroupIds(row: ApprovalRow): string[] {
  return pathGroupIds(pathsOf(row));
}

/**
 * Display name for a requester. Prefers what the caller sent, then a User in
 * the org with that id/email, then a humanised email local part, then the raw id.
 */
export function requesterDisplayName(
  orgId: string,
  requesterId: string,
  explicit?: string | null,
): string {
  const given = explicit?.trim();
  if (given) return given;
  const user = db
    .query(`SELECT name, email FROM users WHERE org_id = ? AND (id = ? OR email = ?)`)
    .get(orgId, requesterId, requesterId) as { name: string; email: string } | undefined;
  if (user?.name?.trim()) return user.name.trim();
  const local = requesterId.split("@")[0] ?? requesterId;
  if (local && local !== requesterId) {
    return local
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (char) => char.toUpperCase())
      .trim();
  }
  return requesterId;
}

export function rowToApproval(row: ApprovalRow): Approval {
  const approvedCount = (
    db
      .query(`SELECT COUNT(*) AS n FROM decisions WHERE approval_id = ? AND decision = 'approved'`)
      .get(row.id) as { n: number }
  ).n;
  return {
    id: row.id,
    org_id: row.org_id,
    kind: row.kind,
    identifiers: JSON.parse(row.identifiers) as Identifiers,
    message: row.message,
    requester_id: row.requester_id,
    requester_name: row.requester_name || requesterDisplayName(row.org_id, row.requester_id),
    environment: row.environment || null,
    tier: tierOf(row.tier),
    status: row.status as ApprovalStatus,
    callback_url: row.callback_url || null,
    created_at: row.created_at,
    timeout_at: row.timeout_at,
    decided_at: row.decided_at,
    decided_by: row.decided_by,
    approved_count: approvedCount,
    auto_approved: row.auto_approved === 1,
    policy: {
      group_id: row.policy_group_id,
      name: row.policy_name || row.kind,
      tier: tierOf(row.tier),
      required_approvals: row.policy_required_approvals,
      requester_can_approve: row.policy_requester_can_approve === 1,
      timeout_seconds: Math.round((Date.parse(row.timeout_at) - Date.parse(row.created_at)) / 1000),
      paths: pathsOf(row),
    },
  };
}

function allowInsecure(): boolean {
  return config.allowInsecureCallbacks;
}

const MAX_LABEL = 120;

export type CreateApprovalOptions = {
  /** System (API key) that asked; recorded for the console's "Requests 30d". */
  apiKeyId?: string;
};

export function createApproval(
  orgId: string,
  input: CreateApprovalInput,
  options: CreateApprovalOptions = {},
): { approval: Approval } | { error: string; status: number } {
  if (!input.kind?.trim()) return { error: "kind is required", status: 400 };
  if (!input.message?.trim()) return { error: "message is required", status: 400 };
  if (!input.requester_id?.trim()) {
    return { error: "requester_id is required", status: 400 };
  }
  if (!input.identifiers || typeof input.identifiers !== "object") {
    return { error: "identifiers must be a string map", status: 400 };
  }
  for (const [k, v] of Object.entries(input.identifiers)) {
    if (typeof v !== "string") {
      return { error: `identifiers.${k} must be a string`, status: 400 };
    }
  }
  if (input.tier !== undefined && !isTier(input.tier)) {
    return { error: "tier must be routine, elevated or critical", status: 400 };
  }
  if (input.environment !== undefined && typeof input.environment !== "string") {
    return { error: "environment must be a string", status: 400 };
  }
  if (input.requester_name !== undefined && typeof input.requester_name !== "string") {
    return { error: "requester_name must be a string", status: 400 };
  }

  const environment = (input.environment ?? "").trim().slice(0, MAX_LABEL);
  const policy = resolvePolicy(orgId, input.kind.trim(), environment);
  if ("error" in policy) return { error: policy.error, status: 400 };

  // The Policy sets the floor; a caller may flag a request as riskier, never safer.
  const tier = input.tier ? maxTier(policy.tier, input.tier) : policy.tier;
  const requesterName = requesterDisplayName(
    orgId,
    input.requester_id.trim(),
    input.requester_name,
  ).slice(0, MAX_LABEL);

  const requestedUrl = input.callback_url?.trim() ?? "";
  let callbackUrl = "";
  if (requestedUrl) {
    const prefixes = db
      .query(`SELECT url_prefix FROM endpoint_allowlist WHERE org_id = ?`)
      .all(orgId)
      .map((r) => (r as { url_prefix: string }).url_prefix);
    if (prefixes.length === 0) {
      return {
        error:
          "org has no allowlisted callback URLs: an Org admin adds one in the Console under Webhooks",
        status: 400,
      };
    }
    const allowed = validateCallbackUrl(requestedUrl, prefixes, allowInsecure());
    if (!allowed.ok) return { error: allowed.error, status: 400 };
    callbackUrl = allowed.href;
  }

  // Soft cap: past the plan line the request is still created (a paused
  // pipeline is waiting on it); only the abuse guard far above refuses.
  const gate = admitRequest(orgId);
  if (!gate.allowed) return { error: gate.error, status: gate.status };

  const created = nowIso();
  const timeoutAt = new Date(
    Date.parse(created) + effectiveTimeoutSeconds(policy.timeout_seconds) * 1000,
  ).toISOString();
  const approvalId = id("apr");

  // A Policy whose condition does not match this request needs no human:
  // record it as approved by nobody so the caller (and the audit log) still
  // see it, but no phone is paged and Activity never lists it.
  const needsHuman = conditionRequiresApproval(policy.condition, input.identifiers);

  db.query(
    `INSERT INTO approval_requests (
      id, org_id, kind, identifiers, message, requester_id, requester_name, environment, tier,
      status, callback_url,
      policy_group_id, policy_name, policy_required_approvals, policy_requester_can_approve,
      policy_paths, api_key_id, auto_approved, event_id, decided_at,
      timeout_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    approvalId,
    orgId,
    input.kind.trim(),
    JSON.stringify(input.identifiers),
    input.message.trim(),
    input.requester_id.trim(),
    requesterName,
    environment,
    tier,
    needsHuman ? "pending" : "approved",
    callbackUrl,
    policy.group_id,
    policy.name,
    policy.required_approvals,
    policy.requester_can_approve ? 1 : 0,
    JSON.stringify(policy.paths),
    options.apiKeyId ?? "",
    needsHuman ? 0 : 1,
    needsHuman ? null : id("evt"),
    needsHuman ? null : created,
    timeoutAt,
    created,
  );

  audit(orgId, "created", { kind: input.kind, tier, environment }, approvalId);
  if (!needsHuman) {
    audit(orgId, "auto_approved", { condition: policy.condition }, approvalId);
  }
  // Metered plans tell the customer they are past the line; unmetered ones
  // tell only us, and never them (plans.ts, "fair use").
  if (gate.over_limit) recordRequestOverLimit(orgId, created);
  if (gate.fair_use_exceeded) recordFairUse(orgId, created);
  const row = db
    .query(`SELECT * FROM approval_requests WHERE id = ?`)
    .get(approvalId) as ApprovalRow;
  return { approval: rowToApproval(row) };
}

export function getApproval(orgId: string, approvalId: string): Approval | null {
  const row = db
    .query(`SELECT * FROM approval_requests WHERE id = ? AND org_id = ?`)
    .get(approvalId, orgId) as ApprovalRow | undefined;
  return row ? rowToApproval(row) : null;
}

export function inboxFor(user: UserRow): Approval[] {
  const rows = db
    .query(
      `SELECT a.* FROM approval_requests a
       WHERE a.org_id = ? AND a.status = 'pending'`,
    )
    .all(user.org_id) as ApprovalRow[];

  return rows
    .filter((row) => {
      const alreadyDecided = db
        .query(`SELECT 1 FROM decisions WHERE approval_id = ? AND user_id = ?`)
        .get(row.id, user.id);
      if (alreadyDecided) return false;
      return isEligible(
        user,
        row.requester_id,
        nominatedGroupIds(row),
        row.policy_requester_can_approve === 1,
      );
    })
    .map(rowToApproval);
}

/**
 * Terminal requests this user was nominated for (group member at decision
 * time) or decided on, plus requests still pending overall where this user
 * already cast their own decision (`status: "pending"`, awaiting other
 * approvers — see `ActivityItem`). Newest first. Powers the phone's Activity
 * screen.
 */
export function activityFor(user: UserRow, limit = 100): ActivityItem[] {
  const myGroups = new Set(
    (
      db.query(`SELECT group_id FROM group_memberships WHERE user_id = ?`).all(user.id) as {
        group_id: string;
      }[]
    ).map((m) => m.group_id),
  );
  const candidates = db
    .query(
      `SELECT a.*, d.decision AS my_decision, d.created_at AS my_decided_at
       FROM approval_requests a
       LEFT JOIN decisions d ON d.approval_id = a.id AND d.user_id = ?
       WHERE a.org_id = ?
         AND a.auto_approved = 0
         AND (a.status != 'pending' OR d.id IS NOT NULL)
       ORDER BY COALESCE(a.decided_at, d.created_at) DESC
       LIMIT ?`,
    )
    .all(user.id, user.org_id, limit * 4) as (ApprovalRow & {
    my_decision: string | null;
    my_decided_at: string | null;
  })[];

  const rows = candidates
    .filter(
      (row) =>
        row.my_decision !== null || nominatedGroupIds(row).some((groupId) => myGroups.has(groupId)),
    )
    .slice(0, limit);

  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    message: row.message,
    requester_name: row.requester_name || requesterDisplayName(row.org_id, row.requester_id),
    environment: row.environment || null,
    tier: tierOf(row.tier),
    status: row.status as ActivityItem["status"],
    decided_at: row.decided_at ?? row.my_decided_at ?? row.timeout_at,
    my_decision:
      row.my_decision === "approved" || row.my_decision === "rejected" ? row.my_decision : null,
  }));
}

export type DashboardDecision = {
  user_id: string;
  email: string;
  name: string;
  decision: "approved" | "rejected";
  created_at: string;
  /** The platform key that signed it (ADR-0016); null only for rows from before signing. */
  kid: string | null;
};

export type DashboardApprover = {
  user_id: string;
  email: string;
  name: string;
};

export type NominatedApprover = {
  user_id: string;
  email: string;
  name: string;
  state: "approved" | "rejected" | "pending";
};

export type DashboardApproval = {
  id: string;
  kind: string;
  message: string;
  identifiers: Identifiers;
  requester_id: string;
  requester_name: string;
  environment: string | null;
  tier: string;
  policy_name: string;
  status: ApprovalStatus;
  /** The Policy Condition did not match: approved with no Decision, nobody asked. */
  auto_approved: boolean;
  created_at: string;
  timeout_at: string;
  decided_at: string | null;
  required_approvals: number;
  approved_count: number;
  group_name: string | null;
  decisions: DashboardDecision[];
  waiting: DashboardApprover[];
  nominated: NominatedApprover[];
};

export function listForOrg(orgId: string): DashboardApproval[] {
  const rows = db
    .query(
      `SELECT a.*, g.name AS group_name
       FROM approval_requests a
       LEFT JOIN groups g ON g.id = a.policy_group_id
       WHERE a.org_id = ?
       ORDER BY a.created_at DESC
       LIMIT 100`,
    )
    .all(orgId) as (ApprovalRow & { group_name: string | null })[];

  return rows.map((row) => {
    const decisions = db
      .query(
        `SELECT d.user_id, u.email, u.name, d.decision, d.created_at, d.kid
         FROM decisions d
         JOIN users u ON u.id = d.user_id
         WHERE d.approval_id = ?
         ORDER BY d.created_at ASC`,
      )
      .all(row.id) as DashboardDecision[];
    const groupIds = nominatedGroupIds(row);
    const members = db
      .query(
        `SELECT DISTINCT u.id AS user_id, u.email, u.name
         FROM group_memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.group_id IN (${groupIds.map(() => "?").join(",")})
           AND u.role NOT IN ('viewer', 'auditor')
         ORDER BY u.name, u.email`,
      )
      .all(...groupIds) as DashboardApprover[];
    const decided = new Map(decisions.map((d) => [d.user_id, d]));
    const requesterCanApprove = row.policy_requester_can_approve === 1;
    const waiting = members.filter((member) => {
      if (decided.has(member.user_id)) return false;
      if (
        !requesterCanApprove &&
        (member.user_id === row.requester_id || member.email === row.requester_id)
      ) {
        return false;
      }
      return true;
    });
    const nominated: NominatedApprover[] = members.map((member) => {
      const decision = decided.get(member.user_id);
      return {
        user_id: member.user_id,
        email: member.email,
        name: member.name || member.email,
        state: decision?.decision ?? "pending",
      };
    });
    return {
      id: row.id,
      kind: row.kind,
      message: row.message,
      identifiers: JSON.parse(row.identifiers) as Identifiers,
      requester_id: row.requester_id,
      requester_name: row.requester_name || requesterDisplayName(orgId, row.requester_id),
      environment: row.environment || null,
      tier: tierOf(row.tier),
      policy_name: row.policy_name || row.kind,
      status: row.status as ApprovalStatus,
      auto_approved: row.auto_approved === 1,
      created_at: row.created_at,
      timeout_at: row.timeout_at,
      decided_at: row.decided_at ?? null,
      required_approvals: row.policy_required_approvals,
      approved_count: decisions.filter((d) => d.decision === "approved").length,
      group_name: row.group_name,
      decisions,
      waiting: row.status === "pending" ? waiting : [],
      nominated,
    };
  });
}

export function createChallenge(
  user: UserRow,
  approvalId: string,
): { nonce: string; expires_at: string } | { error: string; status: number } {
  const row = db
    .query(`SELECT * FROM approval_requests WHERE id = ? AND org_id = ?`)
    .get(approvalId, user.org_id) as ApprovalRow | undefined;
  if (!row) return { error: "not found", status: 404 };
  if (row.status !== "pending") return { error: "approval is not pending", status: 409 };
  if (
    !isEligible(
      user,
      row.requester_id,
      nominatedGroupIds(row),
      row.policy_requester_can_approve === 1,
    )
  ) {
    return { error: "not eligible to decide", status: 403 };
  }

  const nonce = crypto.randomUUID();
  const expires_at = new Date(Date.now() + 2 * 60 * 1000).toISOString();
  db.query(
    `INSERT INTO decide_challenges (id, approval_id, user_id, nonce_hash, expires_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(id("chn"), approvalId, user.id, sha256Hex(nonce), expires_at);
  return { nonce, expires_at };
}

export function consumeChallenge(userId: string, approvalId: string, nonce: string): boolean {
  const row = db
    .query(
      `SELECT id, expires_at FROM decide_challenges
       WHERE approval_id = ? AND user_id = ? AND nonce_hash = ?`,
    )
    .get(approvalId, userId, sha256Hex(nonce)) as { id: string; expires_at: string } | undefined;
  if (!row || row.expires_at < nowIso()) return false;
  db.query(`DELETE FROM decide_challenges WHERE id = ?`).run(row.id);
  return true;
}

export function applyDecision(
  user: UserRow,
  approvalId: string,
  decision: DecisionValue,
): { approval: Approval; becameTerminal: boolean } | { error: string; status: number } {
  const row = db
    .query(`SELECT * FROM approval_requests WHERE id = ? AND org_id = ?`)
    .get(approvalId, user.org_id) as ApprovalRow | undefined;
  if (!row) return { error: "not found", status: 404 };
  if (row.status !== "pending") return { error: "approval is not pending", status: 409 };
  if (
    !isEligible(
      user,
      row.requester_id,
      nominatedGroupIds(row),
      row.policy_requester_can_approve === 1,
    )
  ) {
    return { error: "not eligible to decide", status: 403 };
  }

  const existing = db
    .query(`SELECT 1 FROM decisions WHERE approval_id = ? AND user_id = ?`)
    .get(approvalId, user.id);
  if (existing) return { error: "already decided", status: 409 };

  // One transaction: the decision row, its signature, the audit event and the
  // status change land together or not at all. A decision is never stored
  // unsigned — if signing throws, nothing is written.
  const becameTerminal = db.transaction((): boolean => {
    const decisionId = id("dec");
    const decidedAt = nowIso();
    const paths = pathsOf(row);

    let outcome = "pending";
    let satisfiedPath = -1;
    if (decision === "rejected") {
      outcome = "rejected";
    } else {
      const yeses = (
        db
          .query(`SELECT user_id FROM decisions WHERE approval_id = ? AND decision = 'approved'`)
          .all(approvalId) as { user_id: string }[]
      ).map((d) => d.user_id);
      satisfiedPath = satisfiedPathIndex(paths, [...yeses, user.id]);
      if (satisfiedPath !== -1) outcome = "approved";
    }

    const signed = signDecisionRecord({
      type: DECISION_RECORD_TYPE,
      v: DECISION_RECORD_VERSION,
      decision_id: decisionId,
      org_id: row.org_id,
      approval_id: approvalId,
      decision,
      decided_at: decidedAt,
      decided_by: { user_id: user.id, email: user.email },
      request: {
        kind: row.kind,
        identifiers: JSON.parse(row.identifiers) as Identifiers,
        message: row.message,
        requester_id: row.requester_id,
        environment: row.environment,
        tier: row.tier,
        created_at: row.created_at,
      },
      policy: { name: row.policy_name, paths },
      outcome,
      satisfied_path: satisfiedPath === -1 ? null : satisfiedPath,
    });

    db.query(
      `INSERT INTO decisions (id, approval_id, user_id, decision, created_at, signed_payload, signature, kid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      decisionId,
      approvalId,
      user.id,
      decision,
      decidedAt,
      signed.signed_payload,
      signed.signature,
      signed.kid,
    );
    audit(user.org_id, "decided", { decision, user_id: user.id }, approvalId);

    if (outcome === "pending") return false;
    db.query(
      `UPDATE approval_requests
       SET status = ?, decided_at = ?, decided_by = ?, event_id = ?
       WHERE id = ? AND status = 'pending'`,
    ).run(outcome, decidedAt, user.id, id("evt"), approvalId);
    return true;
  })();

  const updated = db
    .query(`SELECT * FROM approval_requests WHERE id = ?`)
    .get(approvalId) as ApprovalRow;
  return { approval: rowToApproval(updated), becameTerminal };
}

/**
 * Withdraws a request before anyone decided. Only the requester may cancel,
 * and only while it's still pending — this is not a decision (no row in
 * `decisions`, no approver eligibility check), just the requester taking the
 * ask back. `decided_by` records the requester so callers can tell "cancelled
 * by requester" apart from "rejected by an approver".
 */
export function cancelApproval(
  orgId: string,
  approvalId: string,
  userId: string,
): { approval: Approval } | { error: string; status: number } {
  const row = db
    .query(`SELECT * FROM approval_requests WHERE id = ? AND org_id = ?`)
    .get(approvalId, orgId) as ApprovalRow | undefined;
  if (!row) return { error: "not found", status: 404 };
  if (row.status !== "pending") return { error: "approval is not pending", status: 409 };
  if (row.requester_id !== userId) {
    return { error: "only the requester can cancel", status: 403 };
  }

  const decidedAt = nowIso();
  db.query(
    `UPDATE approval_requests
     SET status = 'cancelled', decided_at = ?, decided_by = ?, event_id = ?
     WHERE id = ? AND status = 'pending'`,
  ).run(decidedAt, userId, id("evt"), approvalId);
  audit(orgId, "cancelled", { user_id: userId }, approvalId);

  const updated = db
    .query(`SELECT * FROM approval_requests WHERE id = ?`)
    .get(approvalId) as ApprovalRow;
  return { approval: rowToApproval(updated) };
}

export function expireTimeouts(now = nowIso()): Approval[] {
  const rows = db
    .query(`SELECT * FROM approval_requests WHERE status = 'pending' AND timeout_at <= ?`)
    .all(now) as ApprovalRow[];

  const expired: Approval[] = [];
  for (const row of rows) {
    db.query(
      `UPDATE approval_requests
       SET status = 'timed_out', decided_at = ?, event_id = ?
       WHERE id = ? AND status = 'pending'`,
    ).run(now, id("evt"), row.id);
    audit(row.org_id, "timed_out", {}, row.id);
    const updated = db
      .query(`SELECT * FROM approval_requests WHERE id = ?`)
      .get(row.id) as ApprovalRow;
    expired.push(rowToApproval(updated));
  }
  return expired;
}

/**
 * Pending requests past half of their window that have not been reminded
 * yet, for Organizations with "Remind outstanding approvers" on. Marks them
 * reminded so each request nags at most once.
 */
export function dueReminders(now = nowIso()): Approval[] {
  const rows = db
    .query(
      `SELECT * FROM approval_requests
       WHERE status = 'pending' AND reminded_at IS NULL AND auto_approved = 0`,
    )
    .all() as ApprovalRow[];
  const due: Approval[] = [];
  const nowMs = Date.parse(now);
  for (const row of rows) {
    const half = (Date.parse(row.created_at) + Date.parse(row.timeout_at)) / 2;
    if (nowMs < half) continue;
    db.query(`UPDATE approval_requests SET reminded_at = ? WHERE id = ?`).run(now, row.id);
    if (!getOrgSettings(row.org_id).remind_half) continue;
    audit(row.org_id, "reminded", {}, row.id);
    due.push(rowToApproval(row));
  }
  return due;
}
