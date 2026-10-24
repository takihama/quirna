import {
  type Approval,
  androidChannelForTier,
  WEBHOOK_HEADERS,
  type WebhookBody,
} from "@quirna/shared";
import { rowToApproval } from "./approvals";
import { audit } from "./audit";
import { type ApprovalRow, db } from "./db";
import { nowIso } from "./ids";
import { signWebhook } from "./keys";
import { pathGroupIds } from "./policy";

/**
 * The binary a handler branches on. Everything that is not an approval — a
 * rejection, a timeout, a cancellation — is `rejected`, so a caller that only
 * looks here fails closed. `status` on the body carries which one it was.
 */
function decisionOf(approval: Approval): "approved" | "rejected" {
  return approval.status === "approved" ? "approved" : "rejected";
}

/**
 * The body's `status`. `deliverCallback` only ever runs on a terminal
 * request (auto-approval, a decision that became terminal, a cancellation, or
 * an expiry), so `pending` cannot reach the wire — but the row is the source
 * of truth, not this function, so an unexpected one is refused loudly rather
 * than delivered as something it is not.
 */
function statusOf(approval: Approval): WebhookBody["status"] {
  if (approval.status === "pending") {
    throw new Error(`callback for a pending approval: ${approval.id}`);
  }
  return approval.status;
}

/**
 * Wait before each retry, indexed by how many attempts have already failed.
 * Attempt 1 fires as soon as the request turns terminal; attempt N+1 waits
 * `RETRY_DELAYS_MS[N-1]`. Once the list is spent the webhook is exhausted —
 * roughly 3h45m of trying in total, enough to ride out a deploy or an
 * outage on the customer's side without holding the event forever.
 */
export const RETRY_DELAYS_MS = [
  30_000,
  2 * 60_000,
  10 * 60_000,
  30 * 60_000,
  60 * 60_000,
  2 * 60 * 60_000,
];
export const MAX_CALLBACK_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

/** How long one delivery may hang before it counts as failed. */
const CALLBACK_TIMEOUT_MS = 10_000;

type CallbackState = Pick<
  ApprovalRow,
  "callback_attempts" | "callback_delivered_at" | "callback_exhausted"
>;

function callbackState(approvalId: string): CallbackState | undefined {
  return db
    .query(
      `SELECT callback_attempts, callback_delivered_at, callback_exhausted
       FROM approval_requests WHERE id = ?`,
    )
    .get(approvalId) as CallbackState | undefined;
}

/**
 * Records a failed attempt: schedules the next one per `RETRY_DELAYS_MS`, or
 * marks the webhook exhausted when there are none left. The event_id stays
 * the same across attempts so the receiver can dedupe.
 */
function scheduleRetry(
  approval: Approval,
  attempts: number,
  reason: Record<string, unknown>,
): void {
  const delay = RETRY_DELAYS_MS[attempts - 1];
  if (delay === undefined) {
    db.query(
      `UPDATE approval_requests
       SET callback_exhausted = 1, callback_next_attempt_at = NULL
       WHERE id = ?`,
    ).run(approval.id);
    audit(approval.org_id, "callback_failed", { attempt: attempts, ...reason }, approval.id);
    audit(approval.org_id, "callback_exhausted", { attempts }, approval.id);
    return;
  }
  const nextAttemptAt = new Date(Date.now() + delay).toISOString();
  db.query(`UPDATE approval_requests SET callback_next_attempt_at = ? WHERE id = ?`).run(
    nextAttemptAt,
    approval.id,
  );
  audit(
    approval.org_id,
    "callback_failed",
    { attempt: attempts, next_attempt_at: nextAttemptAt, ...reason },
    approval.id,
  );
}

/**
 * Webhooks whose next attempt is due. Each row is claimed (its schedule
 * cleared) before being returned, so an attempt still in flight when the
 * next poll tick runs is not fired a second time — a failed attempt puts a
 * fresh schedule back via `scheduleRetry`.
 */
export function dueCallbackRetries(now = nowIso()): Approval[] {
  const rows = db
    .query(
      `SELECT * FROM approval_requests
       WHERE callback_next_attempt_at IS NOT NULL
         AND callback_next_attempt_at <= ?
         AND callback_delivered_at IS NULL
         AND callback_exhausted = 0`,
    )
    .all(now) as ApprovalRow[];
  const due: Approval[] = [];
  for (const row of rows) {
    const claimed = db
      .query(
        `UPDATE approval_requests SET callback_next_attempt_at = NULL
         WHERE id = ? AND callback_next_attempt_at = ?`,
      )
      .run(row.id, row.callback_next_attempt_at);
    if (claimed.changes === 0) continue;
    due.push(rowToApproval(row));
  }
  return due;
}

/**
 * One delivery attempt. Called when a request turns terminal and again by
 * the poll loop for every due retry. A non-2xx response, a network error or
 * a timeout all count as a failure and schedule the next attempt; a webhook
 * that already landed or was given up on is left alone.
 */
export async function deliverCallback(approval: Approval): Promise<void> {
  if (!approval.callback_url) return;
  const state = callbackState(approval.id);
  if (!state || state.callback_delivered_at || state.callback_exhausted) return;

  const eventId = `${approval.id}:${approval.decided_at ?? nowIso()}`;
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
    status: statusOf(approval),
    decided_by: approval.decided_by,
    decided_at: approval.decided_at ?? timestamp,
    event_id: eventId,
    timestamp,
  };
  const raw = JSON.stringify(body);
  const { kid, signature } = await signWebhook(timestamp, eventId, raw);

  const attempts = state.callback_attempts + 1;
  db.query(`UPDATE approval_requests SET callback_attempts = ? WHERE id = ?`).run(
    attempts,
    approval.id,
  );
  audit(
    approval.org_id,
    "callback_attempted",
    { event_id: eventId, attempt: attempts },
    approval.id,
  );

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
      // Cast: @types/bun and the ESNext lib each declare their own
      // AbortSignal and disagree on `onabort`; the runtime object is the same.
      signal: AbortSignal.timeout(CALLBACK_TIMEOUT_MS) as unknown as RequestInit["signal"],
    });
    if (!res.ok) {
      scheduleRetry(approval, attempts, { status: res.status });
      return;
    }
    db.query(
      `UPDATE approval_requests
       SET callback_delivered_at = ?, callback_next_attempt_at = NULL
       WHERE id = ?`,
    ).run(nowIso(), approval.id);
    audit(
      approval.org_id,
      "callback_succeeded",
      { event_id: eventId, attempt: attempts },
      approval.id,
    );
  } catch (error) {
    scheduleRetry(approval, attempts, {
      error: error instanceof Error ? error.message : "unknown",
    });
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

/**
 * One line each, on purpose: the notification only has to say what is being
 * asked. Who asked, the environment, the expiry and how many signatures are in
 * are on the detail screen, which is where every decision happens anyway —
 * nothing is decided from the notification.
 *
 *   Approval needed
 *   Withdraw 250,000 USDC
 */
export function pushMessage(approval: Approval): { title: string; body: string } {
  return { title: "Approval needed", body: approval.message };
}

/**
 * Expo's push/send returns HTTP 200 with per-token tickets even when FCM
 * rejected every device. Treat non-OK HTTP and ticket `status: "error"` as
 * notify_failed so a demo push that never arrives is visible in the audit
 * trail instead of a false `notified`.
 */
type ExpoPushTicket = { status?: string; message?: string };

function expoPushTicketErrors(body: unknown): { ok: number; failed: ExpoPushTicket[] } {
  const data = body && typeof body === "object" && "data" in body ? (body as { data: unknown }).data : null;
  const tickets = Array.isArray(data) ? data : [];
  const failed = tickets.filter(
    (t): t is ExpoPushTicket =>
      Boolean(t) && typeof t === "object" && (t as ExpoPushTicket).status === "error",
  );
  const ok = tickets.filter(
    (t) => Boolean(t) && typeof t === "object" && (t as ExpoPushTicket).status === "ok",
  ).length;
  return { ok, failed };
}

/**
 * Fire-and-forget. Called on create and again after each non-terminal approve
 * so the remaining approvers are reminded.
 */
export async function notifyPush(approval: Approval): Promise<void> {
  if (approval.status !== "pending") return;
  const tokens = pushTargets(approval);
  if (tokens.length === 0) return;

  const message = pushMessage(approval);
  try {
    const response = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(
        tokens.map((to) => ({
          to,
          title: message.title,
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
    if (!response.ok) {
      audit(
        approval.org_id,
        "notify_failed",
        { error: `expo_http_${response.status}`, devices: tokens.length },
        approval.id,
      );
      return;
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      audit(
        approval.org_id,
        "notify_failed",
        { error: "expo_response_unreadable", devices: tokens.length },
        approval.id,
      );
      return;
    }
    const { ok, failed } = expoPushTicketErrors(body);
    if (failed.length > 0) {
      audit(
        approval.org_id,
        "notify_failed",
        {
          error: failed[0]?.message ?? "expo_ticket_error",
          devices: tokens.length,
          failed: failed.length,
          ok,
        },
        approval.id,
      );
    }
    if (ok > 0 || failed.length === 0) {
      // No ticket array (unexpected shape) → keep prior behaviour: count tokens.
      audit(
        approval.org_id,
        "notified",
        { devices: ok > 0 ? ok : tokens.length },
        approval.id,
      );
    }
  } catch (error) {
    audit(
      approval.org_id,
      "notify_failed",
      { error: error instanceof Error ? error.message : "unknown" },
      approval.id,
    );
  }
}
