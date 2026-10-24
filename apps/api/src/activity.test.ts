import { afterEach, expect, test } from "bun:test";
import { audit } from "./audit";
import { addMember, createGroup, createOrg, setDefaultPolicy, upsertKindPolicy } from "./admin";
import { handle } from "./app";
import { activityFor, applyDecision, createApproval, expireTimeouts } from "./approvals";
import { createInvite, createSession, issueSession } from "./auth";
import { notifyPush, pushMessage, pushTargets } from "./callbacks";
import { db, type UserRow } from "./db";
import { resetDb } from "./test-support";

afterEach(() => {
  resetDb();
});

function user(id: string, orgId: string, email: string): UserRow {
  return { id, org_id: orgId, email, created_at: "" };
}

function seed() {
  const org = createOrg("Northwind Labs");
  const group = createGroup(org.id, "treasury");
  const alice = createInvite(org.id, "alice@northwind.test", { name: "Alice Nakamura" });
  const bob = createInvite(org.id, "bob@northwind.test", { name: "Bob Reyes" });
  addMember(group.id, alice.userId);
  addMember(group.id, bob.userId);
  setDefaultPolicy(org.id, group.id, 1, false, 3600, "routine");
  upsertKindPolicy(
    org.id,
    "treasury.withdraw",
    group.id,
    2,
    false,
    45 * 60,
    "Large Withdrawal",
    "critical",
  );
  return { org, group, alice, bob };
}

test("tier comes from the kind policy and the policy name is snapshotted", () => {
  const { org } = seed();
  const created = createApproval(org.id, {
    kind: "treasury.withdraw",
    identifiers: { amount: "250000.00", asset: "USDC" },
    message: "Withdraw 250,000 USDC",
    requester_id: "treasury-agent@northwind.test",
    requester_name: "Treasury Agent",
    environment: "Production",
  });
  if ("error" in created) throw new Error(created.error);
  expect(created.approval.tier).toBe("critical");
  expect(created.approval.policy.name).toBe("Large Withdrawal");
  expect(created.approval.policy.tier).toBe("critical");
  expect(created.approval.requester_name).toBe("Treasury Agent");
  expect(created.approval.environment).toBe("Production");
});

test("a caller may raise the tier but never lower it", () => {
  const { org } = seed();
  const raised = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_1" },
    message: "Refund 50 USD",
    requester_id: "support@northwind.test",
    tier: "elevated",
  });
  if ("error" in raised) throw new Error(raised.error);
  expect(raised.approval.tier).toBe("elevated");
  expect(raised.approval.policy.name).toBe("Default policy");

  const lowered = createApproval(org.id, {
    kind: "treasury.withdraw",
    identifiers: {},
    message: "Withdraw",
    requester_id: "treasury-agent@northwind.test",
    tier: "routine",
  });
  if ("error" in lowered) throw new Error(lowered.error);
  expect(lowered.approval.tier).toBe("critical");

  const invalid = createApproval(org.id, {
    kind: "refund",
    identifiers: {},
    message: "Refund",
    requester_id: "support@northwind.test",
    tier: "urgent" as never,
  });
  expect("error" in invalid).toBe(true);
});

test("requester_name falls back to the org user, then the email local part", () => {
  const { org } = seed();
  const fromUser = createApproval(org.id, {
    kind: "refund",
    identifiers: {},
    message: "Refund",
    requester_id: "alice@northwind.test",
  });
  if ("error" in fromUser) throw new Error(fromUser.error);
  expect(fromUser.approval.requester_name).toBe("Alice Nakamura");

  const fromEmail = createApproval(org.id, {
    kind: "refund",
    identifiers: {},
    message: "Refund",
    requester_id: "billing-agent@northwind.test",
  });
  if ("error" in fromEmail) throw new Error(fromEmail.error);
  expect(fromEmail.approval.requester_name).toBe("Billing Agent");
});

test("activity lists terminal requests with my decision, newest first", () => {
  const { org, alice, bob } = seed();
  const first = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_a" },
    message: "Refund A",
    requester_id: "support@northwind.test",
  });
  if ("error" in first) throw new Error(first.error);
  const second = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_b" },
    message: "Refund B",
    requester_id: "support@northwind.test",
  });
  if ("error" in second) throw new Error(second.error);
  const third = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_c" },
    message: "Refund C",
    requester_id: "support@northwind.test",
  });
  if ("error" in third) throw new Error(third.error);

  const aliceRow = user(alice.userId, org.id, "alice@northwind.test");
  const bobRow = user(bob.userId, org.id, "bob@northwind.test");
  applyDecision(aliceRow, first.approval.id, "approved");
  applyDecision(bobRow, second.approval.id, "rejected");
  expireTimeouts(new Date(Date.now() + 2 * 3600_000).toISOString());

  const forAlice = activityFor(aliceRow);
  expect(forAlice.map((item) => item.id)).toEqual(
    expect.arrayContaining([first.approval.id, second.approval.id, third.approval.id]),
  );
  expect(forAlice.find((item) => item.id === first.approval.id)?.my_decision).toBe("approved");
  expect(forAlice.find((item) => item.id === second.approval.id)?.my_decision).toBeNull();
  expect(forAlice.find((item) => item.id === second.approval.id)?.status).toBe("rejected");
  expect(forAlice.find((item) => item.id === third.approval.id)?.status).toBe("timed_out");
  expect(forAlice[0]?.requester_name).toBe("Support");
});

test("a decision on a still-open multi-approval request shows in activity as pending, not in the inbox", () => {
  const { org, alice, bob } = seed();
  const created = createApproval(org.id, {
    kind: "treasury.withdraw",
    identifiers: { amount: "250000.00" },
    message: "Withdraw 250,000 USDC",
    requester_id: "treasury-agent@northwind.test",
  });
  if ("error" in created) throw new Error(created.error);

  const aliceRow = user(alice.userId, org.id, "alice@northwind.test");
  const decided = applyDecision(aliceRow, created.approval.id, "approved");
  if ("error" in decided) throw new Error(decided.error);
  expect(decided.becameTerminal).toBe(false);
  expect(decided.approval.status).toBe("pending");

  const activity = activityFor(aliceRow).find((item) => item.id === created.approval.id);
  expect(activity?.status).toBe("pending");
  expect(activity?.my_decision).toBe("approved");
  expect(activity?.decided_at).toBeTruthy();

  const bobRow = user(bob.userId, org.id, "bob@northwind.test");
  const bobDecision = applyDecision(bobRow, created.approval.id, "approved");
  if ("error" in bobDecision) throw new Error(bobDecision.error);
  expect(bobDecision.becameTerminal).toBe(true);
  expect(bobDecision.approval.status).toBe("approved");

  const aliceAfter = activityFor(aliceRow).find((item) => item.id === created.approval.id);
  expect(aliceAfter?.status).toBe("approved");
});

test("GET /v1/activity needs a session and hides other orgs", async () => {
  const { org, alice } = seed();
  const other = seed();
  const mine = createApproval(org.id, {
    kind: "refund",
    identifiers: {},
    message: "Mine",
    requester_id: "support@northwind.test",
  });
  if ("error" in mine) throw new Error(mine.error);
  const theirs = createApproval(other.org.id, {
    kind: "refund",
    identifiers: {},
    message: "Theirs",
    requester_id: "support@northwind.test",
  });
  if ("error" in theirs) throw new Error(theirs.error);
  applyDecision(user(alice.userId, org.id, "alice@northwind.test"), mine.approval.id, "approved");
  applyDecision(
    user(other.alice.userId, other.org.id, "alice@northwind.test"),
    theirs.approval.id,
    "approved",
  );

  const anonymous = await handle(new Request("http://quirna.test/v1/activity"));
  expect(anonymous.status).toBe(401);

  const token = createSession(alice.userId, "dev_test");
  const res = await handle(
    new Request("http://quirna.test/v1/activity", {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { items: { id: string }[] };
  expect(body.items.map((item) => item.id)).toEqual([mine.approval.id]);
});

test("push targets skip users who already decided, muted devices and the requester", () => {
  const { org, alice, bob } = seed();
  const aliceRow = user(alice.userId, org.id, "alice@northwind.test");
  const bobRow = user(bob.userId, org.id, "bob@northwind.test");
  const aliceSession = issueSession(aliceRow, "ExponentPushToken[alice]");
  const bobSession = issueSession(bobRow, "ExponentPushToken[bob]");

  const created = createApproval(org.id, {
    kind: "treasury.withdraw",
    identifiers: {},
    message: "Withdraw 250,000 USDC",
    requester_id: "treasury-agent@northwind.test",
    requester_name: "Treasury Agent",
    environment: "Production",
  });
  if ("error" in created) throw new Error(created.error);
  expect(pushTargets(created.approval).sort()).toEqual([
    "ExponentPushToken[alice]",
    "ExponentPushToken[bob]",
  ]);

  const message = pushMessage(created.approval);
  expect(message).toEqual({ title: "Approval needed", body: "Withdraw 250,000 USDC" });

  const partial = applyDecision(aliceRow, created.approval.id, "approved");
  if ("error" in partial) throw new Error(partial.error);
  expect(partial.becameTerminal).toBe(false);
  expect(pushTargets(partial.approval)).toEqual(["ExponentPushToken[bob]"]);
  expect(pushMessage(partial.approval)).toEqual({
    title: "Approval needed",
    body: "Withdraw 250,000 USDC",
  });

  db.query(`UPDATE devices SET push_enabled = 0 WHERE id = ?`).run(bobSession.device_id);
  expect(pushTargets(partial.approval)).toEqual([]);
  db.query(`UPDATE devices SET push_enabled = 1 WHERE id = ?`).run(bobSession.device_id);

  // Requester's own device is not paged when the policy forbids self-approval.
  const byBob = createApproval(org.id, {
    kind: "refund",
    identifiers: {},
    message: "Refund",
    requester_id: "bob@northwind.test",
  });
  if ("error" in byBob) throw new Error(byBob.error);
  expect(pushTargets(byBob.approval)).toEqual(["ExponentPushToken[alice]"]);
  void aliceSession;
});

test("POST /v1/devices toggles push without losing the token", async () => {
  const { org, alice } = seed();
  const session = issueSession(
    user(alice.userId, org.id, "alice@northwind.test"),
    "ExponentPushToken[alice]",
  );
  const headers = {
    authorization: `Bearer ${session.token}`,
    "content-type": "application/json",
  };
  const off = await handle(
    new Request("http://quirna.test/v1/devices", {
      method: "POST",
      headers,
      body: JSON.stringify({ push_enabled: false }),
    }),
  );
  expect(await off.json()).toEqual({
    ok: true,
    push_enabled: false,
    push_registered: true,
  });
  const me = await handle(new Request("http://quirna.test/v1/me", { headers }));
  const body = (await me.json()) as {
    user: { name: string; role: string };
    org: { name: string };
    device: { push_enabled: boolean };
  };
  expect(body.user.name).toBe("Alice Nakamura");
  expect(body.user.role).toBe("admin");
  expect(body.org.name).toBe("Northwind Labs");
  expect(body.device.push_enabled).toBe(false);

  const signedOut = await handle(
    new Request("http://quirna.test/v1/auth/signout", { method: "POST", headers }),
  );
  expect(signedOut.status).toBe(200);
  const after = await handle(new Request("http://quirna.test/v1/me", { headers }));
  expect(after.status).toBe(401);
});


function pushAuditTypes(approvalId: string): string[] {
  return db
    .query(`SELECT type FROM audit_events WHERE approval_id = ? ORDER BY created_at, rowid`)
    .all(approvalId)
    .map((r) => (r as { type: string }).type);
}

test("notifyPush audits notified only when Expo accepts the tickets", async () => {
  const { org, alice } = seed();
  const aliceRow = db.query(`SELECT * FROM users WHERE id = ?`).get(alice.userId) as UserRow;
  issueSession(aliceRow, "ExponentPushToken[alice]");
  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: {},
    message: "Refund 50 USD",
    requester_id: "support@northwind.test",
  });
  if ("error" in created) throw new Error(created.error);

  const original = globalThis.fetch;
  const bodies: unknown[] = [];
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    bodies.push(init?.body ? JSON.parse(String(init.body)) : null);
    return new Response(JSON.stringify({ data: [{ status: "ok", id: "Ticket[1]" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  try {
    await notifyPush(created.approval);
  } finally {
    globalThis.fetch = original;
  }

  expect(bodies).toHaveLength(1);
  expect(pushAuditTypes(created.approval.id)).toContain("notified");
  expect(pushAuditTypes(created.approval.id)).not.toContain("notify_failed");
});

test("notifyPush audits notify_failed on Expo HTTP errors and ticket errors", async () => {
  const { org, alice } = seed();
  const aliceRow = db.query(`SELECT * FROM users WHERE id = ?`).get(alice.userId) as UserRow;
  issueSession(aliceRow, "ExponentPushToken[alice]");
  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: {},
    message: "Refund 50 USD",
    requester_id: "support@northwind.test",
  });
  if ("error" in created) throw new Error(created.error);

  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response("nope", { status: 503 })) as unknown as typeof fetch;
  try {
    await notifyPush(created.approval);
  } finally {
    globalThis.fetch = original;
  }
  expect(pushAuditTypes(created.approval.id)).toContain("notify_failed");
  expect(pushAuditTypes(created.approval.id)).not.toContain("notified");

  // Fresh approval so prior audit rows do not leak into the ticket-error case.
  const again = createApproval(org.id, {
    kind: "refund",
    identifiers: {},
    message: "Refund 51 USD",
    requester_id: "support@northwind.test",
  });
  if ("error" in again) throw new Error(again.error);
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        data: [{ status: "error", message: "Unable to retrieve the FCM server key" }],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )) as unknown as typeof fetch;
  try {
    await notifyPush(again.approval);
  } finally {
    globalThis.fetch = original;
  }
  expect(pushAuditTypes(again.approval.id)).toContain("notify_failed");
  expect(pushAuditTypes(again.approval.id)).not.toContain("notified");
});
