/**
 * Behaviour the desktop console (docs/adr/0002-desktop-console.md) added to
 * the API: quorum paths, conditions, environments, roles, systems, settings.
 */
import { afterEach, expect, test } from "bun:test";
import {
  addMember,
  createGroup,
  createOrg,
  groupsOf,
  setDefaultPolicy,
  upsertKindPolicy,
} from "./admin";
import { handle } from "./app";
import { activityFor, applyDecision, createApproval, inboxFor } from "./approvals";
import { createInvite } from "./auth";
import { pushTargets } from "./callbacks";
import { db, type UserRow } from "./db";
import { conditionRequiresApproval, resolvePolicy } from "./policy";
import { resetDb } from "./test-support";

afterEach(() => {
  resetDb();
});

function user(
  id: string,
  orgId: string,
  email: string,
  role: UserRow["role"] = "approver",
): UserRow {
  return { id, org_id: orgId, email, role, created_at: "" };
}

async function adminSession(orgId: string, email: string) {
  process.env.QUIRNA_DEV_OTP = "1";
  const requested = await handle(
    new Request("http://quirna.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, org_id: orgId }),
    }),
  );
  const { dev_otp } = (await requested.json()) as { dev_otp: string };
  const verified = await handle(
    new Request("http://quirna.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, code: dev_otp }),
    }),
  );
  const { token } = (await verified.json()) as { token: string };
  return { authorization: `Bearer ${token}`, "content-type": "application/json" };
}

test("quorum: 1 of Treasury and 1 of Security, or 2 of Treasury", () => {
  const org = createOrg("Quorum");
  const treasury = createGroup(org.id, "Treasury Admins");
  const security = createGroup(org.id, "Security Leads");
  const alice = createInvite(org.id, "alice@q.test");
  const bob = createInvite(org.id, "bob@q.test");
  const carol = createInvite(org.id, "carol@q.test");
  addMember(treasury.id, alice.userId);
  addMember(treasury.id, carol.userId);
  addMember(security.id, bob.userId);
  setDefaultPolicy(org.id, treasury.id, 1, false, 600);
  upsertKindPolicy(
    org.id,
    "treasury.withdraw",
    treasury.id,
    1,
    false,
    2700,
    "Large Withdrawal",
    "critical",
    {
      paths: [
        [
          { group_id: treasury.id, n: 1 },
          { group_id: security.id, n: 1 },
        ],
        [{ group_id: treasury.id, n: 2 }],
      ],
    },
  );

  const resolved = resolvePolicy(org.id, "treasury.withdraw");
  if ("error" in resolved) throw new Error(resolved.error);
  expect(resolved.required_approvals).toBe(2);
  expect(resolved.paths).toHaveLength(2);

  const input = {
    kind: "treasury.withdraw",
    identifiers: { amount: "250000" },
    message: "Withdraw",
    requester_id: "agent@q.test",
  };

  // Path A: treasury + security.
  const first = createApproval(org.id, input);
  if ("error" in first) throw new Error(first.error);
  expect(first.approval.policy.paths).toHaveLength(2);
  // Everyone in either group is nominated.
  expect(inboxFor(user(bob.userId, org.id, "bob@q.test")).map((a) => a.id)).toEqual([
    first.approval.id,
  ]);
  const a1 = applyDecision(
    user(alice.userId, org.id, "alice@q.test"),
    first.approval.id,
    "approved",
  );
  if ("error" in a1) throw new Error(a1.error);
  expect(a1.becameTerminal).toBe(false);
  expect(a1.approval.status).toBe("pending");
  const b1 = applyDecision(user(bob.userId, org.id, "bob@q.test"), first.approval.id, "approved");
  if ("error" in b1) throw new Error(b1.error);
  expect(b1.becameTerminal).toBe(true);
  expect(b1.approval.status).toBe("approved");

  // Path B: two treasury admins, no security lead.
  const second = createApproval(org.id, input);
  if ("error" in second) throw new Error(second.error);
  applyDecision(user(alice.userId, org.id, "alice@q.test"), second.approval.id, "approved");
  const c2 = applyDecision(
    user(carol.userId, org.id, "carol@q.test"),
    second.approval.id,
    "approved",
  );
  if ("error" in c2) throw new Error(c2.error);
  expect(c2.approval.status).toBe("approved");
});

test("condition: requests below the threshold are approved without paging anyone", () => {
  const org = createOrg("Condition");
  const group = createGroup(org.id, "ops");
  const alice = createInvite(org.id, "alice@c.test");
  addMember(group.id, alice.userId);
  setDefaultPolicy(org.id, group.id, 1, false, 600);
  upsertKindPolicy(
    org.id,
    "treasury.withdraw",
    group.id,
    1,
    false,
    2700,
    "Large Withdrawal",
    "critical",
    {
      condition: { subject: "amount", op: "gt", value: "100,000 USDC" },
    },
  );

  const small = createApproval(org.id, {
    kind: "treasury.withdraw",
    identifiers: { amount: "5,000.00 USDC" },
    message: "Small",
    requester_id: "agent@c.test",
  });
  if ("error" in small) throw new Error(small.error);
  expect(small.approval.status).toBe("approved");
  expect(small.approval.auto_approved).toBe(true);
  expect(small.approval.decided_by).toBeNull();
  expect(pushTargets(small.approval)).toEqual([]);
  const me = user(alice.userId, org.id, "alice@c.test");
  expect(inboxFor(me)).toEqual([]);
  expect(activityFor(me)).toEqual([]);

  const large = createApproval(org.id, {
    kind: "treasury.withdraw",
    identifiers: { amount: "250,000.00 USDC" },
    message: "Large",
    requester_id: "agent@c.test",
  });
  if ("error" in large) throw new Error(large.error);
  expect(large.approval.status).toBe("pending");
  expect(large.approval.auto_approved).toBe(false);

  // Missing subject fails closed.
  const unknown = createApproval(org.id, {
    kind: "treasury.withdraw",
    identifiers: { to: "0xabc" },
    message: "No amount",
    requester_id: "agent@c.test",
  });
  if ("error" in unknown) throw new Error(unknown.error);
  expect(unknown.approval.status).toBe("pending");
});

test("condition operators", () => {
  const ids = { amount: "1,500", scope: "customers.profile · pii", env: "Production" };
  expect(conditionRequiresApproval({ subject: "", op: "always", value: "" }, ids)).toBe(true);
  expect(conditionRequiresApproval({ subject: "amount", op: "gte", value: "1500" }, ids)).toBe(
    true,
  );
  expect(conditionRequiresApproval({ subject: "amount", op: "gt", value: "1500" }, ids)).toBe(
    false,
  );
  expect(conditionRequiresApproval({ subject: "env", op: "is", value: "production" }, ids)).toBe(
    true,
  );
  expect(conditionRequiresApproval({ subject: "env", op: "is", value: "staging" }, ids)).toBe(
    false,
  );
  expect(
    conditionRequiresApproval({ subject: "scope", op: "in", value: "pii, secrets" }, ids),
  ).toBe(true);
  expect(conditionRequiresApproval({ subject: "scope", op: "in", value: "billing" }, ids)).toBe(
    false,
  );
  expect(conditionRequiresApproval({ subject: "amount", op: "gt", value: "abc" }, ids)).toBe(true);
});

test("`in` matches whole tokens, not substrings", () => {
  const ids = { from: "jordan@quirna.com", scope: "customers.profile · pii" };
  // The trap: `dan` used to catch `jordan@quirna.com`.
  expect(conditionRequiresApproval({ subject: "from", op: "in", value: "dan, bob" }, ids)).toBe(
    false,
  );
  expect(
    conditionRequiresApproval({ subject: "from", op: "in", value: "jordan@quirna.com" }, ids),
  ).toBe(true);
  // An identifier that carries several things at once still matches each.
  expect(conditionRequiresApproval({ subject: "scope", op: "in", value: "pii" }, ids)).toBe(true);
  expect(
    conditionRequiresApproval({ subject: "scope", op: "in", value: "customers.profile" }, ids),
  ).toBe(true);
  expect(conditionRequiresApproval({ subject: "scope", op: "in", value: "profile" }, ids)).toBe(
    false,
  );
});

test("environment picks the matching policy, then the catch-all, then the default", () => {
  const org = createOrg("Env");
  const group = createGroup(org.id, "ops");
  const alice = createInvite(org.id, "alice@e.test");
  addMember(group.id, alice.userId);
  setDefaultPolicy(org.id, group.id, 1, false, 600);
  upsertKindPolicy(org.id, "keys.rotate", group.id, 1, false, 3600, "Rotation anywhere", "routine");
  upsertKindPolicy(
    org.id,
    "keys.rotate",
    group.id,
    2,
    false,
    1800,
    "Rotation in prod",
    "critical",
    {
      environment: "Production",
    },
  );

  const prod = resolvePolicy(org.id, "keys.rotate", "production");
  if ("error" in prod) throw new Error(prod.error);
  expect(prod.name).toBe("Rotation in prod");
  const staging = resolvePolicy(org.id, "keys.rotate", "Staging");
  if ("error" in staging) throw new Error(staging.error);
  expect(staging.name).toBe("Rotation anywhere");
  const other = resolvePolicy(org.id, "unknown.kind", "Production");
  if ("error" in other) throw new Error(other.error);
  expect(other.name).toBe("Default policy");
});

test("viewers and auditors are never nominated", () => {
  const org = createOrg("Roles");
  const group = createGroup(org.id, "ops");
  const alice = createInvite(org.id, "alice@r.test", { role: "approver" });
  const leo = createInvite(org.id, "leo@r.test", { role: "viewer" });
  addMember(group.id, alice.userId);
  addMember(group.id, leo.userId);
  setDefaultPolicy(org.id, group.id, 1, false, 600);
  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: {},
    message: "Refund",
    requester_id: "agent@r.test",
  });
  if ("error" in created) throw new Error(created.error);
  expect(inboxFor(user(leo.userId, org.id, "leo@r.test", "viewer"))).toEqual([]);
  const denied = applyDecision(
    user(leo.userId, org.id, "leo@r.test", "viewer"),
    created.approval.id,
    "approved",
  );
  expect("error" in denied && denied.status).toBe(403);
  expect(inboxFor(user(alice.userId, org.id, "alice@r.test"))).toHaveLength(1);
});

test("systems: allowed kinds are enforced, requests are counted, rotation overlaps until deprecated", async () => {
  const org = createOrg("Systems");
  const group = createGroup(org.id, "ops");
  const admin = createInvite(org.id, "admin@s.test", { role: "admin" });
  addMember(group.id, admin.userId);
  setDefaultPolicy(org.id, group.id, 1, true, 600);
  const headers = await adminSession(org.id, "admin@s.test");

  const created = await handle(
    new Request("http://quirna.test/v1/dashboard/systems", {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "Treasury Agent",
        identifier: "treasury-agent@northwind",
        environment: "Production",
        kinds: ["treasury.withdraw"],
      }),
    }),
  );
  expect(created.status).toBe(200);
  const system = (await created.json()) as { id: string; token: string };
  expect(system.token.startsWith("ck_")).toBe(true);

  const keyHeaders = {
    authorization: `Bearer ${system.token}`,
    "content-type": "application/json",
  };
  const denied = await handle(
    new Request("http://quirna.test/v1/approvals", {
      method: "POST",
      headers: keyHeaders,
      body: JSON.stringify({
        kind: "refund",
        identifiers: {},
        message: "x",
        requester_id: "a@s.test",
      }),
    }),
  );
  expect(denied.status).toBe(403);
  const allowed = await handle(
    new Request("http://quirna.test/v1/approvals", {
      method: "POST",
      headers: keyHeaders,
      body: JSON.stringify({
        kind: "treasury.withdraw",
        identifiers: {},
        message: "Withdraw",
        requester_id: "a@s.test",
      }),
    }),
  );
  expect(allowed.status).toBe(201);

  type SystemsListing = {
    systems: {
      id: string;
      requests_30d: number;
      kinds: string[];
      can_rotate: boolean;
      keys: { id: string; status: string; rotate_soon: boolean }[];
    }[];
  };
  const listed = await handle(new Request("http://quirna.test/v1/dashboard/systems", { headers }));
  const { systems } = (await listed.json()) as SystemsListing;
  expect(systems[0]?.requests_30d).toBe(1);
  expect(systems[0]?.kinds).toEqual(["treasury.withdraw"]);
  expect(systems[0]?.keys).toHaveLength(1);
  expect(systems[0]?.keys[0]?.rotate_soon).toBe(false);
  expect(systems[0]?.can_rotate).toBe(true);
  const originalKeyId = systems[0]?.keys[0]?.id;

  const rotated = await handle(
    new Request(`http://quirna.test/v1/dashboard/systems/${system.id}/rotate`, {
      method: "POST",
      headers,
    }),
  );
  const { token: fresh } = (await rotated.json()) as { token: string };
  expect(fresh).not.toBe(system.token);

  // Overlap: the old key keeps working right after rotating, so a service
  // that hasn't picked up the new secret yet isn't cut off mid-flight.
  const stillLive = await handle(
    new Request("http://quirna.test/v1/approvals", {
      method: "POST",
      headers: keyHeaders,
      body: JSON.stringify({
        kind: "treasury.withdraw",
        identifiers: {},
        message: "x",
        requester_id: "a@s.test",
      }),
    }),
  );
  expect(stillLive.status).toBe(201);

  // A system can hold at most two active keys — rotating again before
  // deprecating one is rejected.
  const overRotate = await handle(
    new Request(`http://quirna.test/v1/dashboard/systems/${system.id}/rotate`, {
      method: "POST",
      headers,
    }),
  );
  expect(overRotate.status).toBe(409);

  const afterRotate = await handle(
    new Request("http://quirna.test/v1/dashboard/systems", { headers }),
  );
  const { systems: afterSystems } = (await afterRotate.json()) as SystemsListing;
  expect(afterSystems[0]?.keys).toHaveLength(2);
  expect(afterSystems[0]?.can_rotate).toBe(false);

  // Deprecating the old key is what actually revokes it.
  const deprecated = await handle(
    new Request(
      `http://quirna.test/v1/dashboard/systems/${system.id}/keys/${originalKeyId}/deprecate`,
      { method: "POST", headers },
    ),
  );
  expect(deprecated.status).toBe(200);
  const stale = await handle(
    new Request("http://quirna.test/v1/approvals", {
      method: "POST",
      headers: keyHeaders,
      body: JSON.stringify({
        kind: "treasury.withdraw",
        identifiers: {},
        message: "x",
        requester_id: "a@s.test",
      }),
    }),
  );
  expect(stale.status).toBe(401);

  // The remaining key is still active — deleting it outright is refused.
  const midSystems = await handle(
    new Request("http://quirna.test/v1/dashboard/systems", { headers }),
  );
  const { systems: midList } = (await midSystems.json()) as SystemsListing;
  const activeKeyId = midList[0]?.keys.find((k) => k.status === "active")?.id;
  const deprecatedKeyId = midList[0]?.keys.find((k) => k.status === "deprecated")?.id;
  const refusedActiveDelete = await handle(
    new Request(`http://quirna.test/v1/dashboard/systems/${system.id}/keys/${activeKeyId}`, {
      method: "DELETE",
      headers,
    }),
  );
  expect(refusedActiveDelete.status).toBe(409);

  // The deprecated key can be deleted outright, to clear it from the list.
  const keyDeleted = await handle(
    new Request(`http://quirna.test/v1/dashboard/systems/${system.id}/keys/${deprecatedKeyId}`, {
      method: "DELETE",
      headers,
    }),
  );
  expect(keyDeleted.status).toBe(200);
  const finalSystems = await handle(
    new Request("http://quirna.test/v1/dashboard/systems", { headers }),
  );
  const { systems: finalList } = (await finalSystems.json()) as SystemsListing;
  expect(finalList[0]?.keys).toHaveLength(1);

  const overview = await handle(
    new Request("http://quirna.test/v1/dashboard/overview", { headers }),
  );
  const data = (await overview.json()) as {
    systems: unknown[];
    settings: { environments: string[] };
  };
  expect(data.systems).toHaveLength(1);
  expect(data.settings.environments).toEqual(["Production", "Staging", "Sandbox"]);
});

test("dashboard: policies with paths and conditions can be created, edited and deleted", async () => {
  const org = createOrg("Console");
  const treasury = createGroup(org.id, "Treasury Admins");
  const security = createGroup(org.id, "Security Leads");
  const admin = createInvite(org.id, "admin@p.test", { role: "policy_admin" });
  addMember(treasury.id, admin.userId);
  setDefaultPolicy(org.id, treasury.id, 1, false, 600);
  const headers = await adminSession(org.id, "admin@p.test");

  const created = await handle(
    new Request("http://quirna.test/v1/dashboard/policies/kind", {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "Large Withdrawal",
        kind: "treasury.withdraw",
        tier: "critical",
        environment: "Production",
        timeout_seconds: 2700,
        condition: { subject: "amount", op: "gt", value: "100000" },
        paths: [
          [
            { group_id: treasury.id, n: 1 },
            { group_id: security.id, n: 1 },
          ],
          [{ group_id: treasury.id, n: 2 }],
        ],
      }),
    }),
  );
  expect(created.status).toBe(200);
  const { id } = (await created.json()) as { id: string };

  const overview = await handle(
    new Request("http://quirna.test/v1/dashboard/overview", { headers }),
  );
  const data = (await overview.json()) as {
    permissions: { admin: boolean; policyAdmin: boolean; owner: boolean };
    kindPolicies: {
      id: string;
      environment: string;
      condition: { op: string };
      paths: { group_name: string; n: number }[][];
    }[];
    groups: { id: string; policy_count: number }[];
  };
  expect(data.permissions).toEqual({ admin: false, policyAdmin: true, owner: false });
  const policy = data.kindPolicies.find((p) => p.id === id)!;
  expect(policy.environment).toBe("Production");
  expect(policy.condition.op).toBe("gt");
  expect(policy.paths[0]?.[1]?.group_name).toBe("Security Leads");
  expect(data.groups.find((g) => g.id === security.id)?.policy_count).toBe(1);

  const edited = await handle(
    new Request(`http://quirna.test/v1/dashboard/policies/${id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ name: "Big Withdrawal", paths: [[{ group_id: security.id, n: 1 }]] }),
    }),
  );
  expect(edited.status).toBe(200);
  const editedBody = (await edited.json()) as { policy: { name: string; group_id: string } };
  expect(editedBody.policy.name).toBe("Big Withdrawal");
  expect(editedBody.policy.group_id).toBe(security.id);

  // A group that a policy references cannot be deleted.
  const blocked = await handle(
    new Request(`http://quirna.test/v1/dashboard/groups/${security.id}`, {
      method: "DELETE",
      headers,
    }),
  );
  expect(blocked.status).toBe(409);

  // Policy admins cannot mint systems.
  const forbidden = await handle(
    new Request("http://quirna.test/v1/dashboard/systems", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "x" }),
    }),
  );
  expect(forbidden.status).toBe(403);

  const deleted = await handle(
    new Request(`http://quirna.test/v1/dashboard/policies/${id}`, { method: "DELETE", headers }),
  );
  expect(deleted.status).toBe(200);
});

test("dashboard: invites carry a name, role and several groups; settings persist", async () => {
  const org = createOrg("People");
  const treasury = createGroup(org.id, "Treasury Admins", "Signs treasury movements");
  const security = createGroup(org.id, "Security Leads");
  createInvite(org.id, "admin@u.test", { role: "admin" });
  const headers = await adminSession(org.id, "admin@u.test");

  const invited = await handle(
    new Request("http://quirna.test/v1/dashboard/invites", {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "Marcus Vogel",
        email: "marcus@u.test",
        role: "approver",
        group_ids: [treasury.id, security.id],
      }),
    }),
  );
  expect(invited.status).toBe(200);
  const { userId } = (await invited.json()) as { userId: string };

  const demoted = await handle(
    new Request(`http://quirna.test/v1/dashboard/users/${userId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ role: "viewer", group_ids: [security.id] }),
    }),
  );
  expect(demoted.status).toBe(200);

  const overview = await handle(
    new Request("http://quirna.test/v1/dashboard/overview", { headers }),
  );
  const data = (await overview.json()) as {
    users: {
      id: string;
      name: string;
      role: string;
      groups: { name: string }[];
      device: { state: string };
    }[];
    groups: { id: string; purpose: string; member_count: number }[];
  };
  const marcus = data.users.find((u) => u.id === userId)!;
  expect(marcus.name).toBe("Marcus Vogel");
  expect(marcus.role).toBe("viewer");
  expect(marcus.groups.map((g) => g.name)).toEqual(["Security Leads"]);
  expect(marcus.device.state).toBe("cannot_approve");
  expect(data.groups.find((g) => g.id === treasury.id)?.purpose).toBe("Signs treasury movements");
  expect(data.groups.find((g) => g.id === security.id)?.member_count).toBe(1);

  const saved = await handle(
    new Request("http://quirna.test/v1/dashboard/settings", {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        remind_half: false,
        retention_months: 84,
        escalation: "group_owner",
        sso_only: true,
        require_attested: true,
        nope: 1,
      }),
    }),
  );
  const { settings } = (await saved.json()) as {
    settings: Record<string, unknown>;
  };
  expect(settings.remind_half).toBe(false);
  // Retention is unlimited by design (ZUR-23); the old key is dropped, not stored.
  expect(settings.retention_months).toBeUndefined();
  // Settings that promised an IdP, attestation or an escalation channel we
  // never had are gone (ZUR-54). An old client that still sends them is not
  // an error — the keys are simply dropped, as `nope` always was.
  expect(settings.escalation).toBeUndefined();
  expect(settings.sso_only).toBeUndefined();
  expect(settings.require_attested).toBeUndefined();
  expect(settings.nope).toBeUndefined();

  // Settings says every change is written to the record; only what moved is.
  const events = db
    .query(`SELECT payload FROM audit_events WHERE type = 'settings.updated'`)
    .all() as { payload: string }[];
  expect(events.map((e) => JSON.parse(e.payload).changed)).toEqual([{ remind_half: false }]);
});

test("approval device: a console login is not a phone; the phone says it is", async () => {
  const org = createOrg("Devices");
  createInvite(org.id, "admin@d.test", { role: "admin" });
  const headers = await adminSession(org.id, "admin@d.test");
  const device = async () => {
    const res = await handle(new Request("http://quirna.test/v1/dashboard/overview", { headers }));
    const data = (await res.json()) as { users: { device: { label: string; state: string } }[] };
    return data.users[0]!.device;
  };
  const register = async (body: Record<string, unknown>) => {
    const res = await handle(
      new Request("http://quirna.test/v1/devices", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
    );
    expect(res.status).toBe(200);
  };

  expect(await device()).toEqual({ label: "No device enrolled", state: "missing" });

  // A phone the OS never gave a push token is enrolled, and says push is off.
  await register({ platform: "mobile" });
  expect(await device()).toEqual({ label: "Enrolled · push off", state: "push_off" });

  await register({ platform: "mobile", push_token: "ExponentPushToken[d]", push_enabled: true });
  expect(await device()).toEqual({ label: "Enrolled", state: "enrolled" });

  await register({ name: "iPhone 16 Pro" });
  expect(await device()).toEqual({ label: "iPhone 16 Pro", state: "enrolled" });
});

test("approval device: a row from before platforms counts as a phone if it has a token", async () => {
  const org = createOrg("Legacy devices");
  createInvite(org.id, "admin@l.test", { role: "admin" });
  const headers = await adminSession(org.id, "admin@l.test");

  // What migration 023 backfills, and what a pre-023 client still writes: a
  // push token with no platform.
  db.query(`UPDATE devices SET push_token = 'ExponentPushToken[old]', platform = ''`).run();

  const res = await handle(new Request("http://quirna.test/v1/dashboard/overview", { headers }));
  const data = (await res.json()) as { users: { device: { label: string; state: string } }[] };
  expect(data.users[0]!.device).toEqual({ label: "Enrolled", state: "enrolled" });
});

/**
 * Nomination is by Group alone, and the org default Policy names a Group like
 * any other. So the console must never produce a decider who belongs to no
 * Group: nothing would ever page them, not even the default Policy.
 */
test("people: inviting without picking a group lands the decider in the default policy's group", async () => {
  const org = createOrg("Seeded");
  const fallback = createGroup(org.id, "Default");
  setDefaultPolicy(org.id, fallback.id, 1, false, 600);
  createInvite(org.id, "admin@s.test", { role: "admin" });
  const headers = await adminSession(org.id, "admin@s.test");

  const invited = await handle(
    new Request("http://quirna.test/v1/dashboard/invites", {
      method: "POST",
      headers,
      body: JSON.stringify({ email: "nina@s.test", role: "admin" }),
    }),
  );
  expect(invited.status).toBe(200);
  const { userId } = (await invited.json()) as { userId: string };

  const created = createApproval(org.id, {
    kind: "deploy",
    identifiers: {},
    message: "Ship it",
    requester_id: "agent@s.test",
  });
  if ("error" in created) throw new Error(created.error);
  const nina = user(userId, org.id, "nina@s.test", "admin");
  expect(inboxFor(nina).map((a) => a.id)).toEqual([created.approval.id]);
});

test("people: a viewer invited without a group stays out of every group", async () => {
  const org = createOrg("Seeded viewers");
  const fallback = createGroup(org.id, "Default");
  setDefaultPolicy(org.id, fallback.id, 1, false, 600);
  createInvite(org.id, "admin@v.test", { role: "admin" });
  const headers = await adminSession(org.id, "admin@v.test");

  const invited = await handle(
    new Request("http://quirna.test/v1/dashboard/invites", {
      method: "POST",
      headers,
      body: JSON.stringify({ email: "vera@v.test", role: "viewer" }),
    }),
  );
  const { userId } = (await invited.json()) as { userId: string };
  expect(groupsOf(org.id, userId)).toEqual([]);

  // Promoting them into a deciding role puts them where the default Policy pages.
  const promoted = await handle(
    new Request(`http://quirna.test/v1/dashboard/users/${userId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ role: "approver" }),
    }),
  );
  expect(promoted.status).toBe(200);
  expect(groupsOf(org.id, userId)).toEqual([fallback.id]);
});

test("people: a decider cannot be left in no group", async () => {
  const org = createOrg("No orphans");
  const fallback = createGroup(org.id, "Default");
  setDefaultPolicy(org.id, fallback.id, 1, false, 600);
  createInvite(org.id, "admin@o.test", { role: "admin" });
  const headers = await adminSession(org.id, "admin@o.test");

  const invited = await handle(
    new Request("http://quirna.test/v1/dashboard/invites", {
      method: "POST",
      headers,
      body: JSON.stringify({ email: "omar@o.test", role: "approver" }),
    }),
  );
  const { userId } = (await invited.json()) as { userId: string };

  const emptied = await handle(
    new Request(`http://quirna.test/v1/dashboard/users/${userId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ group_ids: [] }),
    }),
  );
  expect(emptied.status).toBe(409);
  expect(groupsOf(org.id, userId)).toEqual([fallback.id]);

  // The legacy single-group field clears the same way, and is refused too.
  const cleared = await handle(
    new Request(`http://quirna.test/v1/dashboard/users/${userId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ group_id: "" }),
    }),
  );
  expect(cleared.status).toBe(409);

  // Someone who can no longer decide may be: role first, then the groups.
  const demoted = await handle(
    new Request(`http://quirna.test/v1/dashboard/users/${userId}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ role: "viewer", group_ids: [] }),
    }),
  );
  expect(demoted.status).toBe(200);
  expect(groupsOf(org.id, userId)).toEqual([]);
});
