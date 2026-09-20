import { expect, test } from "bun:test";
import type { Approval, WebhookBody } from "@quirna/shared";
import { addAllowlist, addMember, createGroup, createOrg, setDefaultPolicy } from "./admin";
import { applyDecision, cancelApproval, createApproval, expireTimeouts } from "./approvals";
import { createInvite } from "./auth";
import {
  deliverCallback,
  dueCallbackRetries,
  MAX_CALLBACK_ATTEMPTS,
  RETRY_DELAYS_MS,
} from "./callbacks";
import { db } from "./db";

process.env.QUIRNA_ALLOW_INSECURE_CALLBACKS = "1";

type Hook = {
  port: number;
  /** Every event_id the endpoint has received, in order. */
  received: string[];
  /** Status the endpoint answers with; flip it to simulate recovery. */
  status: number;
  stop: () => void;
};

function portOf(server: { port: number | undefined }): number {
  if (!server.port) throw new Error("test server did not bind a port");
  return server.port;
}

/** A webhook receiver that answers with whatever `status` is at the time. */
function startHook(initialStatus: number): Hook {
  const hook: Hook = { port: 0, received: [], status: initialStatus, stop() {} };
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      hook.received.push(req.headers.get("x-quirna-event-id") ?? "");
      return new Response(null, { status: hook.status });
    },
  });
  hook.port = portOf(server);
  hook.stop = () => server.stop();
  return hook;
}

/** A decided (terminal) approval pointed at the given callback URL. */
function decidedApproval(callbackUrl: string): Approval {
  const org = createOrg("Retry");
  const group = createGroup(org.id, "ops");
  const alice = createInvite(org.id, "alice@retry.test");
  addMember(group.id, alice.userId);
  setDefaultPolicy(org.id, group.id, 1, false, 60);
  addAllowlist(org.id, new URL("/", callbackUrl).href);

  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_retry" },
    message: "Refund re_retry",
    requester_id: "support@retry.test",
    callback_url: callbackUrl,
  });
  if ("error" in created) throw new Error(created.error);
  const decided = applyDecision(
    { id: alice.userId, org_id: org.id, email: "alice@retry.test", created_at: "" },
    created.approval.id,
    "approved",
  );
  if ("error" in decided) throw new Error(decided.error);
  return decided.approval;
}

function state(approvalId: string) {
  return db
    .query(
      `SELECT callback_attempts, callback_next_attempt_at, callback_delivered_at, callback_exhausted
       FROM approval_requests WHERE id = ?`,
    )
    .get(approvalId) as {
    callback_attempts: number;
    callback_next_attempt_at: string | null;
    callback_delivered_at: string | null;
    callback_exhausted: number;
  };
}

function auditTypes(approvalId: string): string[] {
  return (
    db
      .query(`SELECT type FROM audit_events WHERE approval_id = ? ORDER BY created_at, rowid`)
      .all(approvalId) as { type: string }[]
  ).map((row) => row.type);
}

function isoAfter(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

test("a failed delivery schedules a retry and succeeds once the endpoint recovers", async () => {
  const hook = startHook(500);
  const approval = decidedApproval(`http://127.0.0.1:${hook.port}/hooks/quirna`);

  await deliverCallback(approval);

  let s = state(approval.id);
  expect(s.callback_attempts).toBe(1);
  expect(s.callback_delivered_at).toBeNull();
  expect(s.callback_exhausted).toBe(0);
  expect(s.callback_next_attempt_at).not.toBeNull();
  const firstDelay = Date.parse(s.callback_next_attempt_at!) - Date.now();
  expect(firstDelay).toBeGreaterThan(RETRY_DELAYS_MS[0]! - 2_000);
  expect(firstDelay).toBeLessThanOrEqual(RETRY_DELAYS_MS[0]!);

  // Not due yet, then due.
  expect(dueCallbackRetries().map((a) => a.id)).not.toContain(approval.id);
  hook.status = 200;
  const due = dueCallbackRetries(isoAfter(RETRY_DELAYS_MS[0]! + 1_000));
  expect(due.map((a) => a.id)).toContain(approval.id);

  await deliverCallback(due.find((a) => a.id === approval.id)!);

  s = state(approval.id);
  expect(s.callback_attempts).toBe(2);
  expect(s.callback_delivered_at).not.toBeNull();
  expect(s.callback_next_attempt_at).toBeNull();
  expect(hook.received).toHaveLength(2);
  // Same event_id on every attempt so the receiver can dedupe.
  expect(hook.received[0]).toBe(hook.received[1]!);
  expect(auditTypes(approval.id)).toEqual(
    expect.arrayContaining([
      "callback_attempted",
      "callback_failed",
      "callback_attempted",
      "callback_succeeded",
    ]),
  );
  hook.stop();
});

test("a network error (nothing listening) is retried like a bad status", async () => {
  // Grab a free port, then release it so the connection is refused.
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = portOf(probe);
  probe.stop(true);
  const approval = decidedApproval(`http://127.0.0.1:${port}/hooks/quirna`);

  await deliverCallback(approval);

  const s = state(approval.id);
  expect(s.callback_attempts).toBe(1);
  expect(s.callback_next_attempt_at).not.toBeNull();
  expect(s.callback_delivered_at).toBeNull();
  expect(auditTypes(approval.id)).toContain("callback_failed");
});

test("gives up after MAX_CALLBACK_ATTEMPTS and stops scheduling", async () => {
  const hook = startHook(503);
  const approval = decidedApproval(`http://127.0.0.1:${hook.port}/hooks/quirna`);

  for (let i = 0; i < MAX_CALLBACK_ATTEMPTS; i++) {
    await deliverCallback(approval);
  }

  const s = state(approval.id);
  expect(s.callback_attempts).toBe(MAX_CALLBACK_ATTEMPTS);
  expect(s.callback_exhausted).toBe(1);
  expect(s.callback_next_attempt_at).toBeNull();
  expect(s.callback_delivered_at).toBeNull();
  expect(auditTypes(approval.id)).toContain("callback_exhausted");
  expect(dueCallbackRetries(isoAfter(365 * 24 * 60 * 60_000)).map((a) => a.id)).not.toContain(
    approval.id,
  );

  // Exhausted: further calls are a no-op, no extra POST.
  const before = hook.received.length;
  await deliverCallback(approval);
  expect(hook.received.length).toBe(before);
  expect(state(approval.id).callback_attempts).toBe(MAX_CALLBACK_ATTEMPTS);
  hook.stop();
});

test("delivered webhooks are never re-sent", async () => {
  const hook = startHook(200);
  const approval = decidedApproval(`http://127.0.0.1:${hook.port}/hooks/quirna`);

  await deliverCallback(approval);
  await deliverCallback(approval);

  expect(hook.received).toHaveLength(1);
  expect(state(approval.id).callback_attempts).toBe(1);
  hook.stop();
});

test("a due retry is claimed once, so overlapping poll ticks do not double-fire", async () => {
  const hook = startHook(500);
  const approval = decidedApproval(`http://127.0.0.1:${hook.port}/hooks/quirna`);
  await deliverCallback(approval);

  const later = isoAfter(RETRY_DELAYS_MS[0]! + 1_000);
  const first = dueCallbackRetries(later).map((a) => a.id);
  const second = dueCallbackRetries(later).map((a) => a.id);

  expect(first).toContain(approval.id);
  expect(second).not.toContain(approval.id);
  expect(state(approval.id).callback_next_attempt_at).toBeNull();
  hook.stop();
});

test("retry delays grow with each failed attempt", async () => {
  const hook = startHook(500);
  const approval = decidedApproval(`http://127.0.0.1:${hook.port}/hooks/quirna`);

  for (let attempt = 1; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    await deliverCallback(approval);
    const s = state(approval.id);
    const delay = Date.parse(s.callback_next_attempt_at!) - Date.now();
    const expected = RETRY_DELAYS_MS[attempt - 1]!;
    expect(delay).toBeGreaterThan(expected - 2_000);
    expect(delay).toBeLessThanOrEqual(expected);
  }
  hook.stop();
});

/* `decision` alone cannot tell "an approver said no" from "nobody answered"
   or "the requester took it back": all three fail closed to `rejected`. The
   body's `status` is what tells them apart, in the same words the polled
   Approval uses. */

type BodyHook = { port: number; bodies: WebhookBody[]; stop: () => void };

/** A webhook receiver that keeps the parsed bodies it was sent. */
function startBodyHook(): BodyHook {
  const hook: BodyHook = { port: 0, bodies: [], stop() {} };
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      hook.bodies.push((await req.json()) as WebhookBody);
      return new Response(null, { status: 200 });
    },
  });
  hook.port = portOf(server);
  hook.stop = () => server.stop();
  return hook;
}

/** A pending approval pointed at `callbackUrl`, plus who may decide it.
    `selfRequested` makes that same user the requester, which is what
    `cancelApproval` requires — only the requester may take an ask back. */
function pendingApproval(callbackUrl: string, name: string, selfRequested = false) {
  const org = createOrg(name);
  const group = createGroup(org.id, "ops");
  const alice = createInvite(org.id, `alice@${name}.test`);
  addMember(group.id, alice.userId);
  setDefaultPolicy(org.id, group.id, 1, false, 60);
  addAllowlist(org.id, new URL("/", callbackUrl).href);

  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: `re_${name}` },
    message: `Refund re_${name}`,
    requester_id: selfRequested ? alice.userId : `support@${name}.test`,
    callback_url: callbackUrl,
  });
  if ("error" in created) throw new Error(created.error);
  return {
    orgId: org.id,
    approval: created.approval,
    user: { id: alice.userId, org_id: org.id, email: `alice@${name}.test`, created_at: "" },
  };
}

test("the callback body says which not-approved it was, while decision stays closed", async () => {
  const hook = startBodyHook();
  const url = `http://127.0.0.1:${hook.port}/hooks/quirna`;

  const no = pendingApproval(url, "rejects");
  const decided = applyDecision(no.user, no.approval.id, "rejected");
  if ("error" in decided) throw new Error(decided.error);
  await deliverCallback(decided.approval);

  const gone = pendingApproval(url, "expires");
  // The policy above gives 60 s; ask for everything already due an hour on.
  const expired = expireTimeouts(isoAfter(60 * 60_000));
  const mine = expired.find((a) => a.id === gone.approval.id);
  expect(mine).toBeDefined();
  await deliverCallback(mine!);

  const taken = pendingApproval(url, "cancels", true);
  const cancelled = cancelApproval(taken.orgId, taken.approval.id, taken.user.id);
  if ("error" in cancelled) throw new Error(cancelled.error);
  await deliverCallback(cancelled.approval);

  const byId = new Map(hook.bodies.map((b) => [b.approval_id, b]));
  expect(byId.get(no.approval.id)?.status).toBe("rejected");
  expect(byId.get(gone.approval.id)?.status).toBe("timed_out");
  expect(byId.get(taken.approval.id)?.status).toBe("cancelled");

  // All three still read as "do not act" for a handler that only sees decision.
  for (const id of [no.approval.id, gone.approval.id, taken.approval.id]) {
    expect(byId.get(id)?.decision).toBe("rejected");
  }

  hook.stop();
});

test("an approved callback carries both the decision and the status", async () => {
  const hook = startBodyHook();
  const yes = pendingApproval(`http://127.0.0.1:${hook.port}/hooks/quirna`, "approves");
  const decided = applyDecision(yes.user, yes.approval.id, "approved");
  if ("error" in decided) throw new Error(decided.error);

  await deliverCallback(decided.approval);

  expect(hook.bodies[0]?.decision).toBe("approved");
  expect(hook.bodies[0]?.status).toBe("approved");
  hook.stop();
});
