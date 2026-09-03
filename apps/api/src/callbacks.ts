import {
  WEBHOOK_HEADERS,
  type Approval,
  type WebhookBody,
} from "@checkpoint/shared";
import { audit } from "./audit";
import { db } from "./db";
import { nowIso } from "./ids";
import { signWebhook } from "./keys";

function decisionOf(approval: Approval): "approved" | "rejected" {
  return approval.status === "approved" ? "approved" : "rejected";
}

export async function deliverCallback(approval: Approval): Promise<void> {
  if (!approval.callback_url) return;

  const eventId = approval.id + ":" + (approval.decided_at ?? nowIso());
  const timestamp = nowIso();
  const body: WebhookBody = {
    approval_id: approval.id,
    kind: approval.kind,
    identifiers: approval.identifiers,
    message: approval.message,
    decision: decisionOf(approval),
    decided_by: approval.decided_by,
    decided_at: approval.decided_at ?? timestamp,
    event_id: eventId,
    timestamp,
  };
  const raw = JSON.stringify(body);
  const { kid, signature } = await signWebhook(timestamp, eventId, raw);

  db.query(
    `UPDATE approval_requests SET callback_attempts = callback_attempts + 1 WHERE id = ?`,
  ).run(approval.id);
  audit(approval.org_id, "callback_attempted", { event_id: eventId }, approval.id);

  try {
    const res = await fetch(approval.callback_url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [WEBHOOK_HEADERS.signature]: signature,
        [WEBHOOK_HEADERS.timestamp]: timestamp,
        [WEBHOOK_HEADERS.eventId]: eventId,
        [WEBHOOK_HEADERS.keyId]: kid,
      },
      body: raw,
    });
    if (!res.ok) {
      audit(
        approval.org_id,
        "callback_failed",
        { status: res.status },
        approval.id,
      );
      return;
    }
    audit(approval.org_id, "callback_succeeded", { event_id: eventId }, approval.id);
  } catch (error) {
    audit(
      approval.org_id,
      "callback_failed",
      { error: error instanceof Error ? error.message : "unknown" },
      approval.id,
    );
  }
}

export async function notifyPush(approval: Approval): Promise<void> {
  const tokens = db
    .query(
      `SELECT d.push_token FROM devices d
       JOIN group_memberships m ON m.user_id = d.user_id
       JOIN users u ON u.id = d.user_id
       WHERE m.group_id = ? AND d.push_token IS NOT NULL`,
    )
    .all(approval.policy.group_id)
    .map((r) => (r as { push_token: string }).push_token)
    .filter(Boolean);

  if (tokens.length === 0) return;

  try {
    await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        tokens.map((to) => ({
          to,
          title: "Approval needed",
          body: approval.message,
          data: { approvalId: approval.id },
          sound: "default",
        })),
      ),
    });
    audit(approval.org_id, "notified", { devices: tokens.length }, approval.id);
  } catch (error) {
    audit(
      approval.org_id,
      "notify_failed",
      { error: error instanceof Error ? error.message : "unknown" },
      approval.id,
    );
  }
}
