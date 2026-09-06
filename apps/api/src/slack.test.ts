import { createHmac } from "node:crypto";
import { afterEach, expect, test } from "bun:test";
import { addMember, createGroup, createOrg, upsertKindPolicy } from "./admin";
import { createInvite } from "./auth";
import { db } from "./db";
import { resetRateLimits } from "./rate-limit";
import {
  buildSlackInstallUrl,
  handleSlackCommand,
  handleSlackOAuthCallback,
  registerSlackIntegration,
} from "./slack";

afterEach(() => {
  resetRateLimits();
  delete process.env.CHECKPOINT_SLACK_CLIENT_ID;
  delete process.env.CHECKPOINT_SLACK_CLIENT_SECRET;
  db.exec(`
    DELETE FROM decisions;
    DELETE FROM approval_requests;
    DELETE FROM audit_events;
    DELETE FROM group_memberships;
    DELETE FROM kind_policies;
    DELETE FROM org_default_policies;
    DELETE FROM slack_integrations;
    DELETE FROM slack_install_states;
    DELETE FROM groups;
    DELETE FROM users;
    DELETE FROM orgs;
  `);
});

const SECRET = "shhh-slack-signing-secret";

function seed() {
  const org = createOrg("Slack Test Org");
  const group = createGroup(org.id, "ops");
  const approver = createInvite(org.id, "approver@slack-test.com");
  addMember(group.id, approver.userId);
  upsertKindPolicy(org.id, "slack.request", group.id, 1, true, 3600, "Slack request");
  registerSlackIntegration(org.id, "T123", SECRET, "slack.request", "Test Workspace");
  return org;
}

function sign(body: string, timestamp: string, secret = SECRET): string {
  return `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`;
}

function slackRequest(fields: Record<string, string>, opts?: { secret?: string; timestamp?: string }) {
  const body = new URLSearchParams(fields).toString();
  const timestamp = opts?.timestamp ?? String(Math.floor(Date.now() / 1000));
  const signature = sign(body, timestamp, opts?.secret);
  return new Request("http://local/v1/slack/command", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": signature,
    },
    body,
  });
}

test("creates an approval from a valid slash command", async () => {
  const org = seed();
  const req = slackRequest({
    team_id: "T123",
    user_id: "U1",
    user_name: "grace",
    channel_id: "C1",
    text: "Deploy hotfix to prod",
  });

  const res = await handleSlackCommand(req);

  expect(res.status).toBe(200);
  expect(res.body.response_type).toBe("in_channel");
  expect(res.body.text).toContain("*slack.request* request from *grace*");
  expect(res.body.text).toContain("Deploy hotfix to prod");
  expect(res.body.text).toContain("checkpoint://approval/");

  const row = db
    .query(`SELECT * FROM approval_requests WHERE org_id = ?`)
    .get(org.id) as { requester_id: string; requester_name: string; message: string } | undefined;
  expect(row?.requester_id).toBe("slack:T123:U1");
  expect(row?.requester_name).toBe("grace");
  expect(row?.message).toBe("Deploy hotfix to prod");
});

test("overrides kind, tier, and environment via leading key=value flags", async () => {
  const org = seed();
  const refundGroup = createGroup(org.id, "finance");
  const approver = createInvite(org.id, "finance-approver@slack-test.com");
  addMember(refundGroup.id, approver.userId);
  upsertKindPolicy(org.id, "refund", refundGroup.id, 1, true, 3600, "Refund", "routine");

  const req = slackRequest({
    team_id: "T123",
    user_id: "U1",
    user_name: "grace",
    channel_id: "C1",
    text: "kind=refund tier=critical environment=Production Refund $500 for order #123",
  });

  const res = await handleSlackCommand(req);

  expect(res.status).toBe(200);
  expect(res.body.text).toContain("*refund* request from *grace* (tier: `critical`, env: `Production`)");
  expect(res.body.text).toContain("Refund $500 for order #123");

  const row = db
    .query(`SELECT kind, tier, environment, message FROM approval_requests WHERE org_id = ?`)
    .get(org.id) as { kind: string; tier: string; environment: string; message: string } | undefined;
  expect(row?.kind).toBe("refund");
  expect(row?.tier).toBe("critical");
  expect(row?.environment).toBe("Production");
  expect(row?.message).toBe("Refund $500 for order #123");
});

test("rejects a bad override without touching the request", async () => {
  seed();
  const req = slackRequest({
    team_id: "T123",
    user_id: "U1",
    text: "tier=extreme Deploy hotfix to prod",
  });
  const res = await handleSlackCommand(req);
  expect(res.status).toBe(200);
  expect(res.body.response_type).toBe("ephemeral");
  expect(res.body.text).toContain("Couldn't create the request");
});

test("treats a lone key=value token with no message as usage error", async () => {
  seed();
  const req = slackRequest({ team_id: "T123", user_id: "U1", text: "kind=refund" });
  const res = await handleSlackCommand(req);
  expect(res.status).toBe(200);
  expect(res.body.response_type).toBe("ephemeral");
  expect(res.body.text).toContain("Usage:");
});

test("rejects a request for an unregistered team", async () => {
  seed();
  const req = slackRequest({ team_id: "TUNKNOWN", user_id: "U1", text: "x" });
  const res = await handleSlackCommand(req);
  expect(res.status).toBe(404);
});

test("rejects a bad signature", async () => {
  seed();
  const req = slackRequest(
    { team_id: "T123", user_id: "U1", text: "x" },
    { secret: "wrong-secret" },
  );
  const res = await handleSlackCommand(req);
  expect(res.status).toBe(401);
});

test("rejects a stale timestamp (replay protection)", async () => {
  seed();
  const staleTimestamp = String(Math.floor(Date.now() / 1000) - 600);
  const req = slackRequest(
    { team_id: "T123", user_id: "U1", text: "x" },
    { timestamp: staleTimestamp },
  );
  const res = await handleSlackCommand(req);
  expect(res.status).toBe(401);
});

test("rejects empty command text", async () => {
  seed();
  const req = slackRequest({ team_id: "T123", user_id: "U1", text: "" });
  const res = await handleSlackCommand(req);
  expect(res.status).toBe(200);
  expect(res.body.text).toContain("Usage:");
});

test("rate limits repeated commands from the same workspace", async () => {
  seed();
  const { config } = await import("./config");
  const originalLimit = config.slackRateLimit;
  // Exercise the real handler path with a tiny limit rather than mocking config.
  for (let i = 0; i < originalLimit; i++) {
    const req = slackRequest({ team_id: "T123", user_id: "U1", text: `req ${i}` });
    const res = await handleSlackCommand(req);
    expect(res.status).toBe(200);
  }
  const overLimit = slackRequest({ team_id: "T123", user_id: "U1", text: "one too many" });
  const res = await handleSlackCommand(overLimit);
  expect(res.status).toBe(429);
});

function stubSlackOAuthFetch(response: unknown) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("https://slack.com/api/oauth.v2.access")) {
      return new Response(JSON.stringify(response), {
        headers: { "content-type": "application/json" },
      });
    }
    return original(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

test("OAuth install: builds an authorize URL and completes the callback", async () => {
  process.env.CHECKPOINT_SLACK_CLIENT_ID = "client-123";
  process.env.CHECKPOINT_SLACK_CLIENT_SECRET = "client-secret";
  const org = createOrg("OAuth Test Org");
  const group = createGroup(org.id, "ops");
  const approver = createInvite(org.id, "approver@oauth-test.com");
  addMember(group.id, approver.userId);
  upsertKindPolicy(org.id, "slack.request", group.id, 1, true, 3600, "Slack request");

  const installUrl = buildSlackInstallUrl(org.id, "slack.request");
  expect(installUrl).toStartWith("https://slack.com/oauth/v2/authorize?");
  const state = new URL(installUrl).searchParams.get("state");
  expect(state).toBeTruthy();

  const restore = stubSlackOAuthFetch({ ok: true, team: { id: "TOAUTH", name: "OAuth Workspace" } });
  try {
    const callbackReq = new Request(
      `http://local/v1/slack/oauth/callback?code=abc&state=${state}`,
    );
    const res = await handleSlackOAuthCallback(callbackReq);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("OAuth Workspace");
  } finally {
    restore();
  }

  const row = db
    .query(`SELECT * FROM slack_integrations WHERE team_id = ?`)
    .get("TOAUTH") as { org_id: string; default_kind: string } | undefined;
  expect(row?.org_id).toBe(org.id);
  expect(row?.default_kind).toBe("slack.request");

  // The state is one-time use.
  const secondTry = await handleSlackOAuthCallback(
    new Request(`http://local/v1/slack/oauth/callback?code=abc&state=${state}`),
  );
  expect(secondTry.status).toBe(400);
});

test("OAuth callback rejects an unknown or reused state", async () => {
  process.env.CHECKPOINT_SLACK_CLIENT_ID = "client-123";
  process.env.CHECKPOINT_SLACK_CLIENT_SECRET = "client-secret";
  const res = await handleSlackOAuthCallback(
    new Request("http://local/v1/slack/oauth/callback?code=abc&state=nope"),
  );
  expect(res.status).toBe(400);
});

test("OAuth callback surfaces a Slack-side error", async () => {
  process.env.CHECKPOINT_SLACK_CLIENT_ID = "client-123";
  process.env.CHECKPOINT_SLACK_CLIENT_SECRET = "client-secret";
  const org = createOrg("OAuth Error Org");
  const state = new URL(buildSlackInstallUrl(org.id, "slack.request")).searchParams.get("state");

  const restore = stubSlackOAuthFetch({ ok: false, error: "invalid_code" });
  try {
    const res = await handleSlackOAuthCallback(
      new Request(`http://local/v1/slack/oauth/callback?code=bad&state=${state}`),
    );
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain("invalid_code");
  } finally {
    restore();
  }
});
