import { db } from "./db";
import { id, nowIso } from "./ids";

export function audit(
  orgId: string,
  type: string,
  payload: Record<string, unknown>,
  approvalId?: string,
): void {
  db.query(
    `INSERT INTO audit_events (id, org_id, approval_id, type, payload, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    id("aud"),
    orgId,
    approvalId ?? null,
    type,
    JSON.stringify(payload),
    nowIso(),
  );
}
