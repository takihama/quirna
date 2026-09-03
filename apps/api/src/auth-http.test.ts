import { afterEach, expect, test } from "bun:test";
import { createOrg } from "./admin";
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
    DELETE FROM magic_links;
    DELETE FROM users;
    DELETE FROM orgs;
  `);
});

test("claim invite returns a session", async () => {
  const org = createOrg("Claim");
  const invite = createInvite(org.id, "bob@claim.test");
  const res = await handle(
    new Request("http://checkpoint.test/v1/auth/invite/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "bob@claim.test",
        invite_token: invite.inviteToken,
      }),
    }),
  );
  expect(res.status).toBe(200);
  const data = (await res.json()) as {
    token?: string;
    user?: { email: string };
  };
  expect(data.token).toBeTruthy();
  expect(data.user?.email).toBe("bob@claim.test");
});

test("claim invite for another email is 401", async () => {
  const org = createOrg("Claim");
  const invite = createInvite(org.id, "alice@claim.test");
  const res = await handle(
    new Request("http://checkpoint.test/v1/auth/invite/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "bob@claim.test",
        invite_token: invite.inviteToken,
      }),
    }),
  );
  expect(res.status).toBe(401);
});
