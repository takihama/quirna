import type {
  Approval,
  ApprovalStatus,
  CreateApprovalInput,
  DecisionValue,
  Identifiers,
} from "@checkpoint/shared";
import { audit } from "./audit";
import { validateCallbackUrl } from "./allowlist";
import { isEligible } from "./policy";
import { db, type ApprovalRow, type UserRow } from "./db";
import { id, nowIso, sha256Hex } from "./ids";
import { resolvePolicy } from "./policy";

export function rowToApproval(row: ApprovalRow): Approval {
  return {
    id: row.id,
    org_id: row.org_id,
    kind: row.kind,
    identifiers: JSON.parse(row.identifiers) as Identifiers,
    message: row.message,
    requester_id: row.requester_id,
    status: row.status as ApprovalStatus,
    callback_url: row.callback_url,
    created_at: row.created_at,
    timeout_at: row.timeout_at,
    decided_at: row.decided_at,
    decided_by: row.decided_by,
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
  return process.env.CHECKPOINT_ALLOW_INSECURE_CALLBACKS === "1";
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

  const prefixes = db
    .query(`SELECT url_prefix FROM endpoint_allowlist WHERE org_id = ?`)
    .all(orgId)
    .map((r) => (r as { url_prefix: string }).url_prefix);

  if (prefixes.length === 0) {
    return { error: "org has no allowlisted callback URLs", status: 400 };
  }

  const requestedUrl = input.callback_url ?? prefixes[0];
  if (!requestedUrl) {
    return { error: "callback_url is required", status: 400 };
  }
  const allowed = validateCallbackUrl(requestedUrl, prefixes, allowInsecure());
  if (!allowed.ok) return { error: allowed.error, status: 400 };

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
    allowed.href,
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
    .filter((row) =>
      isEligible(
        user,
        row.requester_id,
        row.policy_group_id,
        row.policy_requester_can_approve === 1,
      ),
    )
    .map(rowToApproval);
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
