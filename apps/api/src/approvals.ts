import type {
  Approval,
  ApprovalStatus,
  CreateApprovalInput,
  DecisionValue,
  Identifiers,
} from "@checkpoint/shared";
import { audit } from "./audit";
import { validateCallbackUrl } from "./allowlist";
import { config } from "./config";
import { isEligible } from "./policy";
import { db, type ApprovalRow, type UserRow } from "./db";
import { id, nowIso, sha256Hex } from "./ids";
import { resolvePolicy } from "./policy";

export function rowToApproval(row: ApprovalRow): Approval {
  const approvedCount = (
    db
      .query(
        `SELECT COUNT(*) AS n FROM decisions WHERE approval_id = ? AND decision = 'approved'`,
      )
      .get(row.id) as { n: number }
  ).n;
  return {
    id: row.id,
    org_id: row.org_id,
    kind: row.kind,
    identifiers: JSON.parse(row.identifiers) as Identifiers,
    message: row.message,
    requester_id: row.requester_id,
    status: row.status as ApprovalStatus,
    callback_url: row.callback_url || null,
    created_at: row.created_at,
    timeout_at: row.timeout_at,
    decided_at: row.decided_at,
    decided_by: row.decided_by,
    approved_count: approvedCount,
    policy: {
      group_id: row.policy_group_id,
      required_approvals: row.policy_required_approvals,
      requester_can_approve: row.policy_requester_can_approve === 1,
      timeout_seconds: Math.round(
        (Date.parse(row.timeout_at) - Date.parse(row.created_at)) / 1000,
      ),
    },
  };
}

function allowInsecure(): boolean {
  return config.allowInsecureCallbacks;
}

export function createApproval(
  orgId: string,
  input: CreateApprovalInput,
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

  const policy = resolvePolicy(orgId, input.kind.trim());
  if ("error" in policy) return { error: policy.error, status: 400 };

  const requestedUrl = input.callback_url?.trim() ?? "";
  let callbackUrl = "";
  if (requestedUrl) {
    const prefixes = db
      .query(`SELECT url_prefix FROM endpoint_allowlist WHERE org_id = ?`)
      .all(orgId)
      .map((r) => (r as { url_prefix: string }).url_prefix);
    if (prefixes.length === 0) {
      return { error: "org has no allowlisted callback URLs", status: 400 };
    }
    const allowed = validateCallbackUrl(requestedUrl, prefixes, allowInsecure());
    if (!allowed.ok) return { error: allowed.error, status: 400 };
    callbackUrl = allowed.href;
  }

  const created = nowIso();
  const timeoutAt = new Date(
    Date.parse(created) + policy.timeout_seconds * 1000,
  ).toISOString();
  const approvalId = id("apr");

  db.query(
    `INSERT INTO approval_requests (
      id, org_id, kind, identifiers, message, requester_id, status, callback_url,
      policy_group_id, policy_required_approvals, policy_requester_can_approve,
      timeout_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
  ).run(
    approvalId,
    orgId,
    input.kind.trim(),
    JSON.stringify(input.identifiers),
    input.message.trim(),
    input.requester_id.trim(),
    callbackUrl,
    policy.group_id,
    policy.required_approvals,
    policy.requester_can_approve ? 1 : 0,
    timeoutAt,
    created,
  );

  audit(orgId, "created", { kind: input.kind }, approvalId);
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
        .query(
          `SELECT 1 FROM decisions WHERE approval_id = ? AND user_id = ?`,
        )
        .get(row.id, user.id);
      if (alreadyDecided) return false;
      return isEligible(
        user,
        row.requester_id,
        row.policy_group_id,
        row.policy_requester_can_approve === 1,
      );
    })
    .map(rowToApproval);
}

export type DashboardDecision = {
  user_id: string;
  email: string;
  name: string;
  decision: "approved" | "rejected";
  created_at: string;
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
  status: ApprovalStatus;
  created_at: string;
  timeout_at: string;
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
        `SELECT d.user_id, u.email, u.name, d.decision, d.created_at
         FROM decisions d
         JOIN users u ON u.id = d.user_id
         WHERE d.approval_id = ?
         ORDER BY d.created_at ASC`,
      )
      .all(row.id) as DashboardDecision[];
    const members = db
      .query(
        `SELECT u.id AS user_id, u.email, u.name
         FROM group_memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.group_id = ?
         ORDER BY u.name, u.email`,
      )
      .all(row.policy_group_id) as DashboardApprover[];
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
    const requester = db
      .query(`SELECT name, email FROM users WHERE org_id = ? AND (id = ? OR email = ?)`)
      .get(orgId, row.requester_id, row.requester_id) as
      | { name: string; email: string }
      | undefined;
    return {
      id: row.id,
      kind: row.kind,
      message: row.message,
      identifiers: JSON.parse(row.identifiers) as Identifiers,
      requester_id: row.requester_id,
      requester_name: requester?.name || requester?.email || row.requester_id,
      status: row.status as ApprovalStatus,
      created_at: row.created_at,
      timeout_at: row.timeout_at,
      required_approvals: row.policy_required_approvals,
      approved_count: decisions.filter((d) => d.decision === "approved").length,
      group_name: row.group_name,
      decisions,
      waiting: row.status === "pending" ? waiting : [],
      nominated,
    };
  });
}

export function createChallenge(user: UserRow, approvalId: string): { nonce: string; expires_at: string } | { error: string; status: number } {
  const row = db
    .query(`SELECT * FROM approval_requests WHERE id = ? AND org_id = ?`)
    .get(approvalId, user.org_id) as ApprovalRow | undefined;
  if (!row) return { error: "not found", status: 404 };
  if (row.status !== "pending") return { error: "approval is not pending", status: 409 };
  if (
    !isEligible(
      user,
      row.requester_id,
      row.policy_group_id,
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

export function consumeChallenge(
  userId: string,
  approvalId: string,
  nonce: string,
): boolean {
  const row = db
    .query(
      `SELECT id, expires_at FROM decide_challenges
       WHERE approval_id = ? AND user_id = ? AND nonce_hash = ?`,
    )
    .get(approvalId, userId, sha256Hex(nonce)) as
    | { id: string; expires_at: string }
    | undefined;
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
      row.policy_group_id,
      row.policy_requester_can_approve === 1,
    )
  ) {
    return { error: "not eligible to decide", status: 403 };
  }

  const existing = db
    .query(`SELECT 1 FROM decisions WHERE approval_id = ? AND user_id = ?`)
    .get(approvalId, user.id);
  if (existing) return { error: "already decided", status: 409 };

  const decidedAt = nowIso();
  db.query(
    `INSERT INTO decisions (id, approval_id, user_id, decision, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(id("dec"), approvalId, user.id, decision, decidedAt);
  audit(user.org_id, "decided", { decision, user_id: user.id }, approvalId);

  let becameTerminal = false;
  if (decision === "rejected") {
    db.query(
      `UPDATE approval_requests
       SET status = 'rejected', decided_at = ?, decided_by = ?, event_id = ?
       WHERE id = ? AND status = 'pending'`,
    ).run(decidedAt, user.id, id("evt"), approvalId);
    becameTerminal = true;
  } else {
    const yeses = (
      db
        .query(
          `SELECT COUNT(*) AS n FROM decisions WHERE approval_id = ? AND decision = 'approved'`,
        )
        .get(approvalId) as { n: number }
    ).n;
    if (yeses >= row.policy_required_approvals) {
      db.query(
        `UPDATE approval_requests
         SET status = 'approved', decided_at = ?, decided_by = ?, event_id = ?
         WHERE id = ? AND status = 'pending'`,
      ).run(decidedAt, user.id, id("evt"), approvalId);
      becameTerminal = true;
    }
  }

  const updated = db
    .query(`SELECT * FROM approval_requests WHERE id = ?`)
    .get(approvalId) as ApprovalRow;
  return { approval: rowToApproval(updated), becameTerminal };
}

export function expireTimeouts(now = nowIso()): Approval[] {
  const rows = db
    .query(
      `SELECT * FROM approval_requests WHERE status = 'pending' AND timeout_at <= ?`,
    )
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
