import { afterEach, expect, test } from "bun:test";
import {
  addMember,
  createGroup,
  createOrg,
  setDefaultPolicy,
} from "./admin";
import { applyDecision, createApproval } from "./approvals";
import { createInvite } from "./auth";
import { db } from "./db";
import { handle } from "./routes";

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
    DELETE FROM pending_signups;
    DELETE FROM magic_links;
    DELETE FROM users;
    DELETE FROM orgs;
  `);
});

test("unknown email can start organization signup", async () => {
  const res = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "missing@test.com" }),
    }),
  );
  expect(res.status).toBe(200);
  const data = (await res.json()) as { ok?: boolean; can_signup?: boolean; dev_otp?: string };
  expect(data.ok).toBe(true);
  expect(data.can_signup).toBe(true);
  expect(data.dev_otp).toBeUndefined();
});

test("signup email and otp creates an org admin session", async () => {
  process.env.CHECKPOINT_DEV_OTP = "1";
  const requested = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "alice@kiratenee.resend.app",
        org_name: "Acme",
      }),
    }),
  );
  const requestData = (await requested.json()) as {
    code_sent?: boolean;
    dev_otp?: string;
  };
  expect(requestData.code_sent).toBe(true);
  expect(requestData.dev_otp).toBeTruthy();

  const verified = await handle(
    new Request("http://checkpoint.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "alice@kiratenee.resend.app",
        code: requestData.dev_otp,
      }),
    }),
  );
  expect(verified.status).toBe(200);
  const session = (await verified.json()) as {
    token?: string;
    api_key?: string;
    user?: { email: string; role?: string };
  };
  expect(session.token).toBeTruthy();
  expect(session.api_key?.startsWith("ck_")).toBe(true);
  expect(session.user?.email).toBe("alice@kiratenee.resend.app");
  expect(session.user?.role).toBe("admin");

  const overview = await handle(
    new Request("http://checkpoint.test/v1/dashboard/overview", {
      headers: { authorization: `Bearer ${session.token}` },
    }),
  );
  const data = (await overview.json()) as {
    org?: { name: string };
    defaultPolicy?: { required_approvals: number };
    groups?: { name: string }[];
  };
  expect(data.org?.name).toBe("Acme");
  expect(data.defaultPolicy?.required_approvals).toBe(1);
  expect(data.groups?.some((group) => group.name === "default")).toBe(true);
});

test("an invite does not block that email from creating another org", async () => {
  process.env.CHECKPOINT_DEV_OTP = "1";
  const aliceOrg = createOrg("Alice Co");
  createInvite(aliceOrg.id, "bob@shared.test", { role: "approver" });

  const listed = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "bob@shared.test" }),
    }),
  );
  const choices = (await listed.json()) as {
    orgs?: { id: string }[];
    can_signup?: boolean;
  };
  expect(choices.can_signup).toBe(true);
  expect(choices.orgs?.some((org) => org.id === aliceOrg.id)).toBe(true);

  const requested = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "bob@shared.test",
        org_name: "Bob Co",
      }),
    }),
  );
  const { dev_otp } = (await requested.json()) as { dev_otp: string };
  const verified = await handle(
    new Request("http://checkpoint.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "bob@shared.test", code: dev_otp }),
    }),
  );
  const session = (await verified.json()) as {
    user?: { org_id: string; role?: string };
  };
  expect(session.user?.role).toBe("admin");
  expect(session.user?.org_id).not.toBe(aliceOrg.id);
});

test("otp request and verify creates a dashboard session", async () => {
  process.env.CHECKPOINT_DEV_OTP = "1";
  const org = createOrg("Dash");
  createInvite(org.id, "admin@dash.test");

  const requested = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@dash.test", org_id: org.id }),
    }),
  );
  const requestData = (await requested.json()) as {
    dev_otp?: string;
    code_sent?: boolean;
  };
  expect(requestData.code_sent).toBe(true);
  expect(requestData.dev_otp).toBeTruthy();

  const verified = await handle(
    new Request("http://checkpoint.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "admin@dash.test",
        code: requestData.dev_otp,
      }),
    }),
  );
  expect(verified.status).toBe(200);
  const session = (await verified.json()) as { token?: string };
  expect(session.token).toBeTruthy();

  const overview = await handle(
    new Request("http://checkpoint.test/v1/dashboard/overview", {
      headers: { authorization: `Bearer ${session.token}` },
    }),
  );
  expect(overview.status).toBe(200);
  const overviewData = (await overview.json()) as {
    org?: { id: string };
    users?: { email: string; verified?: boolean }[];
  };
  expect(overviewData.org?.id).toBe(org.id);
  expect(overviewData.users?.some((user) => user.email === "admin@dash.test")).toBe(
    true,
  );
  expect(
    overviewData.users?.find((user) => user.email === "admin@dash.test")?.verified,
  ).toBe(true);
});

test("dashboard requires a group and name to save a policy", async () => {
  process.env.CHECKPOINT_DEV_OTP = "1";
  const org = createOrg("Policy");
  createInvite(org.id, "admin@policy.test");
  const requested = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@policy.test", org_id: org.id }),
    }),
  );
  const { dev_otp } = (await requested.json()) as { dev_otp: string };
  const verified = await handle(
    new Request("http://checkpoint.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@policy.test", code: dev_otp }),
    }),
  );
  const { token } = (await verified.json()) as { token: string };
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };

  const missing = await handle(
    new Request("http://checkpoint.test/v1/dashboard/policies/kind", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Refunds", kind: "refund", required_approvals: 1 }),
    }),
  );
  expect(missing.status).toBe(400);

  const groupRes = await handle(
    new Request("http://checkpoint.test/v1/dashboard/groups", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "ops" }),
    }),
  );
  const group = (await groupRes.json()) as { id: string };

  const saved = await handle(
    new Request("http://checkpoint.test/v1/dashboard/policies/kind", {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: "Refunds",
        kind: "refund",
        required_approvals: 1,
        group_id: group.id,
      }),
    }),
  );
  expect(saved.status).toBe(200);
});

test("adding a dashboard user sends an enroll link", async () => {
  process.env.CHECKPOINT_DEV_OTP = "1";
  const org = createOrg("Bob");
  createInvite(org.id, "alice@bob.test");
  const requested = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@bob.test", org_id: org.id }),
    }),
  );
  const { dev_otp } = (await requested.json()) as { dev_otp: string };
  const verified = await handle(
    new Request("http://checkpoint.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@bob.test", code: dev_otp }),
    }),
  );
  const { token } = (await verified.json()) as { token: string };
  const created = await handle(
    new Request("http://checkpoint.test/v1/dashboard/invites", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: "bob@bob.test" }),
    }),
  );
  expect(created.status).toBe(200);
  const body = (await created.json()) as { userId?: string; link?: string; dev_otp?: string };
  expect(body.userId).toBeTruthy();
  expect(body.link?.startsWith("checkpoint://login?token=")).toBe(true);
  expect(body.dev_otp).toBeUndefined();
});

test("dashboard can delete a user", async () => {
  process.env.CHECKPOINT_DEV_OTP = "1";
  const org = createOrg("Delete");
  createInvite(org.id, "alice@delete.test", { role: "admin" });
  const requested = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@delete.test", org_id: org.id }),
    }),
  );
  const { dev_otp } = (await requested.json()) as { dev_otp: string };
  const verified = await handle(
    new Request("http://checkpoint.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@delete.test", code: dev_otp }),
    }),
  );
  const { token } = (await verified.json()) as { token: string };
  const created = await handle(
    new Request("http://checkpoint.test/v1/dashboard/invites", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: "bob@delete.test", role: "approver" }),
    }),
  );
  const body = (await created.json()) as { userId: string };
  const deleted = await handle(
    new Request(`http://checkpoint.test/v1/dashboard/users/${body.userId}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  expect(deleted.status).toBe(200);
});

test("dashboard lists approvals with quorum and who already signed", async () => {
  process.env.CHECKPOINT_DEV_OTP = "1";
  process.env.CHECKPOINT_ALLOW_INSECURE_CALLBACKS = "1";
  const org = createOrg("Queue");
  const group = createGroup(org.id, "ops");
  const alice = createInvite(org.id, "alice@queue.test");
  const bob = createInvite(org.id, "bob@queue.test");
  addMember(group.id, alice.userId);
  addMember(group.id, bob.userId);
  setDefaultPolicy(org.id, group.id, 2, false, 60);

  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_q" },
    message: "Refund 20",
    requester_id: "support@queue.test",
  });
  if ("error" in created) throw new Error(created.error);
  applyDecision(
    {
      id: alice.userId,
      org_id: org.id,
      email: "alice@queue.test",
      created_at: "",
    },
    created.approval.id,
    "approved",
  );

  const requested = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@queue.test", org_id: org.id }),
    }),
  );
  const { dev_otp } = (await requested.json()) as { dev_otp: string };
  const verified = await handle(
    new Request("http://checkpoint.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@queue.test", code: dev_otp }),
    }),
  );
  const { token } = (await verified.json()) as { token: string };
  const listed = await handle(
    new Request("http://checkpoint.test/v1/dashboard/approvals", {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  expect(listed.status).toBe(200);
  const data = (await listed.json()) as {
    approvals: {
      approved_count: number;
      required_approvals: number;
      requester_id: string;
      decisions: { email: string; decision: string }[];
      waiting: { email: string }[];
      nominated: { email: string; state: string }[];
    }[];
  };
  const row = data.approvals[0];
  expect(row?.requester_id).toBe("support@queue.test");
  expect(row?.required_approvals).toBe(2);
  expect(row?.approved_count).toBe(1);
  expect(row?.decisions.some((d) => d.email === "alice@queue.test")).toBe(true);
  expect(row?.waiting.some((w) => w.email === "bob@queue.test")).toBe(true);
  expect(row?.nominated.find((n) => n.email === "alice@queue.test")?.state).toBe(
    "approved",
  );
  expect(row?.nominated.find((n) => n.email === "bob@queue.test")?.state).toBe(
    "pending",
  );
});

test("admin cannot delete their own user and can rename themselves", async () => {
  process.env.CHECKPOINT_DEV_OTP = "1";
  const org = createOrg("Self");
  createInvite(org.id, "alice@self.test", { role: "admin" });
  const requested = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@self.test", org_id: org.id }),
    }),
  );
  const { dev_otp } = (await requested.json()) as { dev_otp: string };
  const verified = await handle(
    new Request("http://checkpoint.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@self.test", code: dev_otp }),
    }),
  );
  const { token } = (await verified.json()) as { token: string };
  const overview = await handle(
    new Request("http://checkpoint.test/v1/dashboard/overview", {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  const data = (await overview.json()) as { me: { id: string } };
  const deleted = await handle(
    new Request(`http://checkpoint.test/v1/dashboard/users/${data.me.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  expect(deleted.status).toBe(409);

  const renamed = await handle(
    new Request(`http://checkpoint.test/v1/dashboard/users/${data.me.id}`, {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "Alice Ops" }),
    }),
  );
  expect(renamed.status).toBe(200);

  const selfDemoted = await handle(
    new Request(`http://checkpoint.test/v1/dashboard/users/${data.me.id}`, {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ role: "viewer" }),
    }),
  );
  expect(selfDemoted.status).toBe(409);
});

test("reenroll sends an app deeplink and magic claim creates a session", async () => {
  process.env.CHECKPOINT_DEV_OTP = "1";
  const org = createOrg("Link");
  const alice = createInvite(org.id, "alice@link.test", { role: "admin" });
  const requested = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@link.test", org_id: org.id }),
    }),
  );
  const { dev_otp } = (await requested.json()) as { dev_otp: string };
  const verified = await handle(
    new Request("http://checkpoint.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@link.test", code: dev_otp }),
    }),
  );
  const { token } = (await verified.json()) as { token: string };
  const reenroll = await handle(
    new Request(`http://checkpoint.test/v1/dashboard/users/${alice.userId}/reenroll`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  expect(reenroll.status).toBe(200);
  const body = (await reenroll.json()) as { link?: string };
  expect(body.link?.startsWith("checkpoint://login?token=")).toBe(true);
  const magicToken = new URL(body.link ?? "").searchParams.get("token");
  const claimed = await handle(
    new Request("http://checkpoint.test/v1/auth/magic", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: magicToken }),
    }),
  );
  expect(claimed.status).toBe(200);
  const session = (await claimed.json()) as { token?: string };
  expect(session.token).toBeTruthy();
});

test("groups can be renamed and deleted", async () => {
  process.env.CHECKPOINT_DEV_OTP = "1";
  const org = createOrg("Groups");
  createInvite(org.id, "alice@groups.test", { role: "admin" });
  const requested = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@groups.test", org_id: org.id }),
    }),
  );
  const { dev_otp } = (await requested.json()) as { dev_otp: string };
  const verified = await handle(
    new Request("http://checkpoint.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@groups.test", code: dev_otp }),
    }),
  );
  const { token } = (await verified.json()) as { token: string };
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
  await handle(
    new Request("http://checkpoint.test/v1/dashboard/groups", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "ops" }),
    }),
  );
  const extra = await handle(
    new Request("http://checkpoint.test/v1/dashboard/groups", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "temp" }),
    }),
  );
  const group = (await extra.json()) as { id: string };
  const renamed = await handle(
    new Request(`http://checkpoint.test/v1/dashboard/groups/${group.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ name: "payments" }),
    }),
  );
  expect(renamed.status).toBe(200);
  const deleted = await handle(
    new Request(`http://checkpoint.test/v1/dashboard/groups/${group.id}`, {
      method: "DELETE",
      headers,
    }),
  );
  expect(deleted.status).toBe(200);
});

test("only admins can list and mint dashboard API keys", async () => {
  process.env.CHECKPOINT_DEV_OTP = "1";
  const org = createOrg("Keys");
  createInvite(org.id, "alice@keys.test", { role: "admin" });
  const requested = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@keys.test", org_id: org.id }),
    }),
  );
  const { dev_otp } = (await requested.json()) as { dev_otp: string };
  const verified = await handle(
    new Request("http://checkpoint.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "alice@keys.test", code: dev_otp }),
    }),
  );
  const { token } = (await verified.json()) as { token: string };
  const minted = await handle(
    new Request("http://checkpoint.test/v1/dashboard/api-keys", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "sdk" }),
    }),
  );
  expect(minted.status).toBe(200);
  const key = (await minted.json()) as { token: string; org_id: string };
  expect(key.token.startsWith("ck_")).toBe(true);
  expect(key.org_id).toBe(org.id);

  const listed = await handle(
    new Request("http://checkpoint.test/v1/dashboard/api-keys", {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  expect(listed.status).toBe(200);
  const data = (await listed.json()) as {
    keys: { token_prefix: string }[];
  };
  expect(data.keys[0]?.token_prefix).toBe(key.token.slice(0, 12));

  const invited = await handle(
    new Request("http://checkpoint.test/v1/dashboard/invites", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: "bob@keys.test", role: "approver" }),
    }),
  );
  expect(invited.status).toBe(200);
  const bobOtp = await handle(
    new Request("http://checkpoint.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "bob@keys.test", org_id: org.id }),
    }),
  );
  const { dev_otp: bobCode } = (await bobOtp.json()) as { dev_otp: string };
  const bobSession = await handle(
    new Request("http://checkpoint.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "bob@keys.test", code: bobCode }),
    }),
  );
  const { token: bobToken } = (await bobSession.json()) as { token: string };
  const forbidden = await handle(
    new Request("http://checkpoint.test/v1/dashboard/api-keys", {
      headers: { authorization: `Bearer ${bobToken}` },
    }),
  );
  expect(forbidden.status).toBe(403);
});
