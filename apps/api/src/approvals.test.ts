import { afterEach, expect, test } from "bun:test";
import {
  applyDecision,
  cancelApproval,
  createApproval,
  expireTimeouts,
  inboxFor,
} from "./approvals";
import {
  addAllowlist,
  addMember,
  createGroup,
  createOrg,
  setDefaultPolicy,
} from "./admin";
import { createInvite, mintApiKey, requireApiKey } from "./auth";
import { db } from "./db";

afterEach(() => {
  db.exec(`
    DELETE FROM decisions;
    DELETE FROM decide_challenges;
    DELETE FROM approval_requests;
    DELETE FROM audit_events;
    DELETE FROM group_memberships;
    DELETE FROM kind_policies;
    DELETE FROM org_default_policies;
    DELETE FROM endpoint_allowlist;
    DELETE FROM groups;
    DELETE FROM sessions;
    DELETE FROM devices;
    DELETE FROM invites;
    DELETE FROM otps;
    DELETE FROM api_keys;
    DELETE FROM magic_links;
    DELETE FROM users;
    DELETE FROM orgs;
  `);
});

function seed(requesterCanApprove = false) {
  process.env.CHECKPOINT_ALLOW_INSECURE_CALLBACKS = "1";
  const org = createOrg("Test");
  const group = createGroup(org.id, "ops");
  const alice = createInvite(org.id, "alice@test.com");
  const bob = createInvite(org.id, "bob@test.com");
  addMember(group.id, alice.userId);
  addMember(group.id, bob.userId);
  setDefaultPolicy(org.id, group.id, 1, requesterCanApprove, 60);
  addAllowlist(org.id, "http://127.0.0.1:8787/");
  return { org, alice, bob };
}

test("create without callback_url does not need an allowlist", () => {
  const org = createOrg("Wait");
  const group = createGroup(org.id, "ops");
  const alice = createInvite(org.id, "alice@wait.test");
  addMember(group.id, alice.userId);
  setDefaultPolicy(org.id, group.id, 1, false, 60);
  const result = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_wait" },
    message: "Wait only",
    requester_id: "support@test.com",
  });
  if ("error" in result) throw new Error(result.error);
  expect(result.approval.callback_url).toBeNull();
});

test("create with callback_url still requires an allowlist", () => {
  const org = createOrg("Hook");
  const group = createGroup(org.id, "ops");
  const alice = createInvite(org.id, "alice@hook.test");
  addMember(group.id, alice.userId);
  setDefaultPolicy(org.id, group.id, 1, false, 60);
  const result = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_hook" },
    message: "Needs hook",
    requester_id: "support@test.com",
    callback_url: "http://127.0.0.1:8787/hooks/checkpoint",
  });
  expect("error" in result).toBe(true);
});

test("create fails without default policy", () => {
  process.env.CHECKPOINT_ALLOW_INSECURE_CALLBACKS = "1";
  const org = createOrg("Empty");
  addAllowlist(org.id, "http://127.0.0.1:8787/");
  const result = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_1" },
    message: "Refund",
    requester_id: "alice@test.com",
    callback_url: "http://127.0.0.1:8787/hooks/checkpoint",
  });
  expect("error" in result).toBe(true);
});

test("first reject vetoes", () => {
  const { org, alice, bob } = seed();
  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_1" },
    message: "Refund 50",
    requester_id: "support@test.com",
    callback_url: "http://127.0.0.1:8787/hooks/checkpoint",
  });
  if ("error" in created) throw new Error(created.error);

  const rejected = applyDecision(
    {
      id: alice.userId,
      org_id: org.id,
      email: "alice@test.com",
      created_at: "",
    },
    created.approval.id,
    "rejected",
  );
  if ("error" in rejected) throw new Error(rejected.error);
  expect(rejected.approval.status).toBe("rejected");

  const late = applyDecision(
    {
      id: bob.userId,
      org_id: org.id,
      email: "bob@test.com",
      created_at: "",
    },
    created.approval.id,
    "approved",
  );
  expect("error" in late).toBe(true);
});

test("requester cannot approve when flag is off", () => {
  const { org, alice } = seed(false);
  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_2" },
    message: "Refund",
    requester_id: "alice@test.com",
    callback_url: "http://127.0.0.1:8787/hooks/checkpoint",
  });
  if ("error" in created) throw new Error(created.error);
  const result = applyDecision(
    {
      id: alice.userId,
      org_id: org.id,
      email: "alice@test.com",
      created_at: "",
    },
    created.approval.id,
    "approved",
  );
  expect("error" in result).toBe(true);
});

test("timeout expires as rejected-equivalent timed_out", () => {
  const { org } = seed();
  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_3" },
    message: "Refund",
    requester_id: "support@test.com",
    callback_url: "http://127.0.0.1:8787/hooks/checkpoint",
  });
  if ("error" in created) throw new Error(created.error);
  const future = new Date(Date.now() + 120_000).toISOString();
  const expired = expireTimeouts(future);
  expect(expired[0]?.status).toBe("timed_out");
});

test("inbox only returns pending approvals for the signed-in org", () => {
  const first = seed();
  const second = seed();
  const created = createApproval(second.org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_other" },
    message: "Refund",
    requester_id: "support@test.com",
    callback_url: "http://127.0.0.1:8787/hooks/checkpoint",
  });
  if ("error" in created) throw new Error(created.error);

  expect(
    inboxFor({
      id: first.alice.userId,
      org_id: first.org.id,
      email: "alice@test.com",
      created_at: "",
    }).map((row) => row.id),
  ).not.toContain(created.approval.id);

  expect(
    inboxFor({
      id: second.alice.userId,
      org_id: second.org.id,
      email: "alice@test.com",
      created_at: "",
    }).map((row) => row.id),
  ).toContain(created.approval.id);
});

test("orphan api key for a deleted org is unauthorized", () => {
  const org = createOrg("Gone");
  const token = mintApiKey(org.id, "payments");
  db.query(`DELETE FROM orgs WHERE id = ?`).run(org.id);
  const req = new Request("http://checkpoint.test/v1/approvals", {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(requireApiKey(req)).toBeNull();
});

test("2-of-2 stays pending until the second approve", () => {
  process.env.CHECKPOINT_ALLOW_INSECURE_CALLBACKS = "1";
  const org = createOrg("Two");
  const group = createGroup(org.id, "ops");
  const alice = createInvite(org.id, "alice@two.test");
  const bob = createInvite(org.id, "bob@two.test");
  addMember(group.id, alice.userId);
  addMember(group.id, bob.userId);
  setDefaultPolicy(org.id, group.id, 2, false, 60);
  addAllowlist(org.id, "http://127.0.0.1:8787/");

  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_2of2" },
    message: "Needs both",
    requester_id: "support@test.com",
    callback_url: "http://127.0.0.1:8787/hooks/checkpoint",
  });
  if ("error" in created) throw new Error(created.error);

  const first = applyDecision(
    {
      id: alice.userId,
      org_id: org.id,
      email: "alice@two.test",
      created_at: "",
    },
    created.approval.id,
    "approved",
  );
  if ("error" in first) throw new Error(first.error);
  expect(first.becameTerminal).toBe(false);
  expect(first.approval.status).toBe("pending");
  expect(first.approval.approved_count).toBe(1);
  expect(first.approval.policy.required_approvals).toBe(2);

  const second = applyDecision(
    {
      id: bob.userId,
      org_id: org.id,
      email: "bob@two.test",
      created_at: "",
    },
    created.approval.id,
    "approved",
  );
  if ("error" in second) throw new Error(second.error);
  expect(second.becameTerminal).toBe(true);
  expect(second.approval.status).toBe("approved");
  expect(second.approval.approved_count).toBe(2);
});

test("inbox hides a request after this user already decided", () => {
  process.env.CHECKPOINT_ALLOW_INSECURE_CALLBACKS = "1";
  const org = createOrg("Hide");
  const group = createGroup(org.id, "ops");
  const alice = createInvite(org.id, "alice@hide.test");
  const bob = createInvite(org.id, "bob@hide.test");
  addMember(group.id, alice.userId);
  addMember(group.id, bob.userId);
  setDefaultPolicy(org.id, group.id, 2, false, 60);
  addAllowlist(org.id, "http://127.0.0.1:8787/");

  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_hide" },
    message: "Needs both",
    requester_id: "support@test.com",
    callback_url: "http://127.0.0.1:8787/hooks/checkpoint",
  });
  if ("error" in created) throw new Error(created.error);

  applyDecision(
    {
      id: alice.userId,
      org_id: org.id,
      email: "alice@hide.test",
      created_at: "",
    },
    created.approval.id,
    "approved",
  );

  expect(
    inboxFor({
      id: alice.userId,
      org_id: org.id,
      email: "alice@hide.test",
      created_at: "",
    }).map((row) => row.id),
  ).not.toContain(created.approval.id);

  expect(
    inboxFor({
      id: bob.userId,
      org_id: org.id,
      email: "bob@hide.test",
      created_at: "",
    }).map((row) => row.id),
  ).toContain(created.approval.id);
});

test("cancelApproval: the requester can withdraw a pending request", () => {
  const { org } = seed();
  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: {},
    message: "Refund",
    requester_id: "support@test.com",
  });
  if ("error" in created) throw new Error(created.error);

  const result = cancelApproval(org.id, created.approval.id, "support@test.com");
  if ("error" in result) throw new Error(result.error);
  expect(result.approval.status).toBe("cancelled");
  expect(result.approval.decided_by).toBe("support@test.com");
});

test("cancelApproval: nobody else can cancel someone else's request", () => {
  const { org } = seed();
  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: {},
    message: "Refund",
    requester_id: "support@test.com",
  });
  if ("error" in created) throw new Error(created.error);

  const result = cancelApproval(org.id, created.approval.id, "alice@test.com");
  expect("error" in result && result.status).toBe(403);
});

test("cancelApproval: a decided request can no longer be cancelled", () => {
  const { org, alice } = seed();
  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: {},
    message: "Refund",
    requester_id: "support@test.com",
  });
  if ("error" in created) throw new Error(created.error);

  applyDecision(
    { id: alice.userId, org_id: org.id, email: "alice@test.com", created_at: "" },
    created.approval.id,
    "approved",
  );

  const result = cancelApproval(org.id, created.approval.id, "support@test.com");
  expect("error" in result && result.status).toBe(409);
});

test("invites use a random token", () => {
  const org = createOrg("Mail");
  const bob = createInvite(org.id, "bob@amigo.com");
  expect(bob.inviteToken.length).toBeGreaterThan(8);
});
