import { afterEach, expect, test } from "bun:test";
import { createGroup, createOrg, upsertKindPolicy } from "./admin";
import { db } from "./db";
import { inferKind } from "./kind-inference";

afterEach(() => {
  db.exec(`
    DELETE FROM kind_policies;
    DELETE FROM groups;
    DELETE FROM orgs;
  `);
});

test("inferKind matches a policy's kind as a whole word", () => {
  const org = createOrg("Infer");
  const group = createGroup(org.id, "finance");
  upsertKindPolicy(org.id, "refund", group.id, 1, true, 3600, "Refund", "routine");

  expect(inferKind(org.id, "refund $2,500 for order #124")).toBe("refund");
});

test("inferKind matches a policy's name too", () => {
  const org = createOrg("Infer");
  const group = createGroup(org.id, "finance");
  upsertKindPolicy(
    org.id,
    "payments.refund",
    group.id,
    1,
    true,
    3600,
    "Customer Refund",
    "routine",
  );

  expect(inferKind(org.id, "please process a customer refund for #124")).toBe(
    "payments.refund",
  );
});

test("inferKind prefers the longer, more specific match", () => {
  const org = createOrg("Infer");
  const group = createGroup(org.id, "ops");
  upsertKindPolicy(org.id, "transfer", group.id, 1, true, 3600, "Transfer", "routine");
  upsertKindPolicy(
    org.id,
    "wire_transfer",
    group.id,
    1,
    true,
    3600,
    "Wire transfer",
    "critical",
  );

  expect(inferKind(org.id, "need a wire transfer to acme corp")).toBe("wire_transfer");
});

test("inferKind does not match a substring inside another word", () => {
  const org = createOrg("Infer");
  const group = createGroup(org.id, "ops");
  upsertKindPolicy(org.id, "ban", group.id, 1, true, 3600, "Ban", "routine");

  expect(inferKind(org.id, "please issue a bank transfer")).toBeUndefined();
});

test("inferKind returns undefined when nothing matches", () => {
  const org = createOrg("Infer");
  expect(inferKind(org.id, "do the thing")).toBeUndefined();
});
