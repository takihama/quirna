import { afterEach, expect, test } from "bun:test";
import type { Jwk } from "@quirna/shared";
import { addMember, createGroup, createOrg, setDefaultPolicy } from "./admin";
import { handle } from "./app";
import { applyDecision, createApproval } from "./approvals";
import { createInvite } from "./auth";
import { db, type UserRow } from "./db";
import { canonicalJson } from "./decision-records";
import { resetDb } from "./test-support";

afterEach(() => {
  resetDb();
});

type StoredDecision = {
  id: string;
  user_id: string;
  decision: string;
  signed_payload: string;
  signature: string;
  kid: string;
};

function user(id: string, orgId: string, email: string): UserRow {
  return { id, org_id: orgId, email, role: "approver", created_at: "" };
}

/**
 * What an auditor does, and nothing more: fetch the public JWKS over HTTP,
 * pick the key by `kid`, Ed25519-verify the payload bytes. No Quirna code
 * is involved in the check — that is the property being sold.
 */
async function verifyAsThirdParty(record: {
  signed_payload: string;
  signature: string;
  kid: string;
}): Promise<boolean> {
  const res = await handle(new Request("http://quirna.test/v1/.well-known/jwks.json"));
  const { keys } = (await res.json()) as { keys: (Jwk & { kid: string })[] };
  const jwk = keys.find((k) => k.kid === record.kid);
  if (!jwk) return false;
  const key = await crypto.subtle.importKey("jwk", jwk, "Ed25519", false, ["verify"]);
  return crypto.subtle.verify(
    "Ed25519",
    key,
    Buffer.from(record.signature, "base64url"),
    new TextEncoder().encode(record.signed_payload),
  );
}

function decisionsOf(approvalId: string): StoredDecision[] {
  return db
    .query(
      `SELECT id, user_id, decision, signed_payload, signature, kid
       FROM decisions WHERE approval_id = ? ORDER BY created_at, rowid`,
    )
    .all(approvalId) as StoredDecision[];
}

function setup(required: number) {
  const org = createOrg("Evidence");
  const group = createGroup(org.id, "treasury");
  const alice = createInvite(org.id, "alice@evidence.test");
  const bob = createInvite(org.id, "bob@evidence.test");
  addMember(group.id, alice.userId);
  addMember(group.id, bob.userId);
  setDefaultPolicy(org.id, group.id, required, false, 60);
  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_signed", amount: "900.00" },
    message: "Refund re_signed",
    requester_id: "support@evidence.test",
  });
  if ("error" in created) throw new Error(created.error);
  return { org, group, alice, bob, approval: created.approval };
}

test("every decision is signed and verifies against the public JWKS alone", async () => {
  const { org, group, alice, bob, approval } = setup(2);

  applyDecision(user(alice.userId, org.id, "alice@evidence.test"), approval.id, "approved");
  const final = applyDecision(
    user(bob.userId, org.id, "bob@evidence.test"),
    approval.id,
    "approved",
  );
  if ("error" in final) throw new Error(final.error);
  expect(final.approval.status).toBe("approved");

  const [first, second] = decisionsOf(approval.id);
  if (!first || !second) throw new Error("expected two decisions");

  for (const record of [first, second]) {
    expect(record.kid.length).toBeGreaterThan(0);
    expect(await verifyAsThirdParty(record)).toBe(true);
  }

  const payload = JSON.parse(second.signed_payload);
  expect(payload).toMatchObject({
    type: "quirna.decision",
    v: 1,
    decision_id: second.id,
    org_id: org.id,
    approval_id: approval.id,
    decision: "approved",
    decided_by: { user_id: bob.userId, email: "bob@evidence.test" },
    request: {
      kind: "refund",
      identifiers: { refund_id: "re_signed", amount: "900.00" },
      requester_id: "support@evidence.test",
    },
    policy: { paths: [[{ group_id: group.id, n: 2 }]] },
    outcome: "approved",
    satisfied_path: 0,
  });
  expect(JSON.parse(first.signed_payload)).toMatchObject({
    outcome: "pending",
    satisfied_path: null,
  });
  // Stored verbatim in canonical form, so re-serialising reproduces the signed bytes.
  expect(canonicalJson(payload)).toBe(second.signed_payload);
});

test("an edited record no longer verifies", async () => {
  const { org, alice, approval } = setup(1);
  applyDecision(user(alice.userId, org.id, "alice@evidence.test"), approval.id, "rejected");
  const [record] = decisionsOf(approval.id);
  if (!record) throw new Error("expected a decision");

  expect(JSON.parse(record.signed_payload)).toMatchObject({
    decision: "rejected",
    outcome: "rejected",
  });
  expect(await verifyAsThirdParty(record)).toBe(true);

  const forged = record.signed_payload.replace('"decision":"rejected"', '"decision":"approved"');
  expect(forged).not.toBe(record.signed_payload);
  expect(await verifyAsThirdParty({ ...record, signed_payload: forged })).toBe(false);
  expect(await verifyAsThirdParty({ ...record, kid: "k_unknown" })).toBe(false);
});

test("JWKS keeps publishing retired keys so old records stay verifiable", async () => {
  const retired = (await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicJwk = await crypto.subtle.exportKey("jwk", retired.publicKey);
  const data = new TextEncoder().encode('{"old":"record"}');
  const signature = Buffer.from(
    await crypto.subtle.sign("Ed25519", retired.privateKey, data),
  ).toString("base64url");

  db.query(
    `INSERT INTO platform_keys (kid, public_jwk, private_jwk, created_at) VALUES (?, ?, '', ?)`,
  ).run("k_retired", JSON.stringify(publicJwk), "2020-01-01T00:00:00.000Z");
  try {
    expect(
      await verifyAsThirdParty({ signed_payload: '{"old":"record"}', signature, kid: "k_retired" }),
    ).toBe(true);
  } finally {
    // platform_keys survives resetDb(); leave it as other tests expect.
    db.query(`DELETE FROM platform_keys WHERE kid = 'k_retired'`).run();
  }
});

test("canonical JSON sorts keys at every level and refuses non-integers", () => {
  expect(canonicalJson({ b: 1, a: { d: [2, { z: true, y: null }], c: "x" } })).toBe(
    '{"a":{"c":"x","d":[2,{"y":null,"z":true}]},"b":1}',
  );
  expect(() => canonicalJson({ amount: 1.5 })).toThrow();
});
