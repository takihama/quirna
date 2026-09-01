import { afterEach, expect, test } from "bun:test";
import {
  applyDecision,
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
