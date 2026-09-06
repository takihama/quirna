import {
  WEBHOOK_HEADERS,
  androidChannelForTier,
  type Approval,
  type WebhookBody,
} from "@checkpoint/shared";
import { audit } from "./audit";
import { db } from "./db";
import { nowIso } from "./ids";
import { signWebhook } from "./keys";
import { pathGroupIds } from "./policy";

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
    requester_id: approval.requester_id,
    environment: approval.environment,
    tier: approval.tier,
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

/** Expo push tokens of devices that should hear about this request right now. */
export function pushTargets(approval: Approval): string[] {
  const groupIds = approval.policy.paths?.length
    ? pathGroupIds(approval.policy.paths)
    : [approval.policy.group_id];
  return db
    .query(
      `SELECT DISTINCT d.push_token FROM devices d
       JOIN group_memberships m ON m.user_id = d.user_id
       JOIN users u ON u.id = d.user_id
       WHERE m.group_id IN (${groupIds.map(() => "?").join(",")})
         AND u.role NOT IN ('viewer', 'auditor')
         AND d.push_token IS NOT NULL
         AND d.push_enabled = 1
         AND EXISTS (SELECT 1 FROM sessions s WHERE s.device_id = d.id AND s.expires_at > ?)
         AND NOT EXISTS (
           SELECT 1 FROM decisions x WHERE x.approval_id = ? AND x.user_id = u.id
         )
         AND (? = 1 OR (u.id != ? AND u.email != ?))`,
    )
    .all(
      ...groupIds,
      nowIso(),
      approval.id,
      approval.policy.requester_can_approve ? 1 : 0,
      approval.requester_id,
      approval.requester_id,
    )
    .map((r) => (r as { push_token: string }).push_token)
    .filter(Boolean);
}

function minutesLeft(approval: Approval): string {
  const ms = Date.parse(approval.timeout_at) - Date.now();
  if (ms <= 0) return "expired";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${Math.max(minutes, 1)}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${String(rest).padStart(2, "0")}m` : `${hours}h`;
}

/**
 * Push body mirrors the phone's lock-screen card:
 *   Approval needed: Withdraw 250,000 USDC
 *   Treasury Agent · Production · 1 of 2 approvals collected
 * Actions are never performed from the notification; tapping opens the request.
 */
export function pushMessage(approval: Approval): {
  title: string;
  body: string;
  subtitle: string;
} {
  const parts = [approval.requester_name];
  if (approval.environment) parts.push(approval.environment);
  parts.push(
    `${approval.approved_count} of ${approval.policy.required_approvals} approvals collected`,
  );
  return {
    title: `Approval needed: ${approval.message}`,
    body: parts.join(" · "),
    subtitle: `Expires in ${minutesLeft(approval)}`,
  };
}

/**
 * Fire-and-forget. Called on create and again after each non-terminal approve
 * so the remaining approvers see "1 of 2 approvals collected".
 */
export async function notifyPush(approval: Approval): Promise<void> {
  if (approval.status !== "pending") return;
  const tokens = pushTargets(approval);
  if (tokens.length === 0) return;

  const message = pushMessage(approval);
  try {
    await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        tokens.map((to) => ({
          to,
          title: message.title,
          subtitle: message.subtitle,
          body: message.body,
          data: { approvalId: approval.id, tier: approval.tier },
          sound: "default",
          priority: approval.tier === "critical" ? "high" : "default",
          // One Android channel per tier so a critical request rings/vibrates
          // differently from a routine one — see androidChannelForTier's doc.
          channelId: androidChannelForTier(approval.tier),
          categoryId: "approval",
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
