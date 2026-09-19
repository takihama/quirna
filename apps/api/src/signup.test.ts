import { afterEach, expect, test } from "bun:test";
import { upsertKindPolicy } from "./admin";
import { createApproval } from "./approvals";
import { resolvePolicy } from "./policy";
import { completeSignup } from "./signup";
import { resetDb } from "./test-support";

afterEach(() => {
  resetDb();
});

test("signup leaves the org with a default policy of one approval from its admin", () => {
  const { user } = completeSignup("admin@acme.test", "Acme");
  const policy = resolvePolicy(user.org_id, "anything.at.all");
  if ("error" in policy) throw new Error(policy.error);
  expect(policy.name).toBe("Default policy");
  expect(policy.required_approvals).toBe(1);
  expect(policy.requester_can_approve).toBe(false);
  expect(policy.condition.op).toBe("always");
});

test("a kind no policy names still waits for a human in a fresh org", () => {
  const { user } = completeSignup("admin@acme.test", "Acme");
  const groupId = (resolvePolicy(user.org_id, "refund") as { group_id: string }).group_id;
  upsertKindPolicy(user.org_id, "refund", groupId, 1, false, 3600, "Large refunds", "routine", {
    condition: { subject: "amount", op: "gt", value: "1000" },
  });

  const small = createApproval(user.org_id, {
    kind: "refund",
    identifiers: { amount: "5" },
    message: "Small refund",
    requester_id: "support@acme.test",
  });
  if ("error" in small) throw new Error(small.error);
  expect(small.approval.status).toBe("approved");

  const unknown = createApproval(user.org_id, {
    kind: "payout",
    identifiers: { amount: "5" },
    message: "Payout",
    requester_id: "support@acme.test",
  });
  if ("error" in unknown) throw new Error(unknown.error);
  expect(unknown.approval.status).toBe("pending");
  expect(unknown.approval.policy.name).toBe("Default policy");
});
