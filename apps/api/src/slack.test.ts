import { afterEach, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { addMember, createGroup, createOrg, upsertKindPolicy } from "./admin";
import { handle } from "./app";
import { applyDecision, cancelApproval } from "./approvals";
import { createInvite } from "./auth";
import { db } from "./db";
import { resetRateLimits } from "./rate-limit";
import {
  buildSlackInstallUrl,
  handleSlackCommand,
  handleSlackEvents,
  handleSlackInteractive,
  handleSlackOAuthCallback,
  notifySlack,
  registerSlackIntegration,
  updateSlackMessage,
} from "./slack";
import { resetDb } from "./test-support";

afterEach(() => {
  resetRateLimits();
  delete process.env.QUIRNA_SLACK_CLIENT_ID;
  delete process.env.QUIRNA_SLACK_CLIENT_SECRET;
  resetDb();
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

function slackRequest(
  fields: Record<string, string>,
  opts?: { secret?: string; timestamp?: string },
) {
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
  expect(res.body.text).toContain("quirna://approval/");

  const row = db.query(`SELECT * FROM approval_requests WHERE org_id = ?`).get(org.id) as
    | { requester_id: string; requester_name: string; message: string }
    | undefined;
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
  expect(res.body.text).toContain(
    "*refund* request from *grace* (tier: `critical`, env: `Production`)",
  );
  expect(res.body.text).toContain("Refund $500 for order #123");

  const row = db
    .query(`SELECT kind, tier, environment, message FROM approval_requests WHERE org_id = ?`)
    .get(org.id) as
    | { kind: string; tier: string; environment: string; message: string }
    | undefined;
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
  process.env.QUIRNA_SLACK_CLIENT_ID = "client-123";
  process.env.QUIRNA_SLACK_CLIENT_SECRET = "client-secret";
  const org = createOrg("OAuth Test Org");
  const group = createGroup(org.id, "ops");
  const approver = createInvite(org.id, "approver@oauth-test.com");
  addMember(group.id, approver.userId);
  upsertKindPolicy(org.id, "slack.request", group.id, 1, true, 3600, "Slack request");

  const installUrl = buildSlackInstallUrl(org.id, "slack.request");
  expect(installUrl).toStartWith("https://slack.com/oauth/v2/authorize?");
  const state = new URL(installUrl).searchParams.get("state");
  expect(state).toBeTruthy();

  const restore = stubSlackOAuthFetch({
    ok: true,
    team: { id: "TOAUTH", name: "OAuth Workspace" },
  });
  try {
    const callbackReq = new Request(`http://local/v1/slack/oauth/callback?code=abc&state=${state}`);
    const res = await handleSlackOAuthCallback(callbackReq);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("OAuth Workspace");
  } finally {
    restore();
  }

  const row = db.query(`SELECT * FROM slack_integrations WHERE team_id = ?`).get("TOAUTH") as
    | { org_id: string; default_kind: string }
    | undefined;
  expect(row?.org_id).toBe(org.id);
  expect(row?.default_kind).toBe("slack.request");

  // The state is one-time use.
  const secondTry = await handleSlackOAuthCallback(
    new Request(`http://local/v1/slack/oauth/callback?code=abc&state=${state}`),
  );
  expect(secondTry.status).toBe(400);
});

test("OAuth callback rejects an unknown or reused state", async () => {
  process.env.QUIRNA_SLACK_CLIENT_ID = "client-123";
  process.env.QUIRNA_SLACK_CLIENT_SECRET = "client-secret";
  const res = await handleSlackOAuthCallback(
    new Request("http://local/v1/slack/oauth/callback?code=abc&state=nope"),
  );
  expect(res.status).toBe(400);
});

test("OAuth callback surfaces a Slack-side error", async () => {
  process.env.QUIRNA_SLACK_CLIENT_ID = "client-123";
  process.env.QUIRNA_SLACK_CLIENT_SECRET = "client-secret";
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

// --- Message lifecycle: one message, updated in place --------------------

type SlackApiCall = {
  method: string;
  body: Record<string, unknown>;
  /** What we actually sent. Slack's older methods reject JSON — see ZUR-35. */
  contentType: string;
};

function stubSlackWebApi(responses: Record<string, unknown> = {}) {
  const calls: SlackApiCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const match = /^https:\/\/slack\.com\/api\/([^/?]+)/.exec(url);
    if (match) {
      const method = match[1]!;
      // Decode the body the way Slack would, from the content-type actually
      // sent. This stub used to assume JSON, which is what hid ZUR-35:
      // users.lookupByEmail answers `invalid_arguments` to a JSON body, and
      // every approver DM in production was lost to it while tests passed.
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const contentType = headers["content-type"] ?? "";
      const raw = (init?.body as string | undefined) ?? "";
      const body = contentType.startsWith("application/json")
        ? (JSON.parse(raw || "{}") as Record<string, unknown>)
        : (Object.fromEntries(new URLSearchParams(raw)) as Record<string, unknown>);
      calls.push({ method, body, contentType });
      const canned = responses[method] ?? { ok: true, ts: "1700000000.000100" };
      return new Response(JSON.stringify(canned), {
        headers: { "content-type": "application/json" },
      });
    }
    // A button's `response_url`. Passed through, this was a real DNS lookup
    // of hooks.slack.test from inside a test; on a CI runner it once took
    // longer than the 5 s test timeout.
    if (url.startsWith("https://hooks.slack.test/")) {
      const raw = (init?.body as string | undefined) ?? "{}";
      calls.push({
        method: "response_url",
        body: JSON.parse(raw) as Record<string, unknown>,
        contentType: "application/json",
      });
      return new Response("ok");
    }
    return original(input, init);
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

function seedWithBot() {
  const org = createOrg("Bot Workspace Org");
  const group = createGroup(org.id, "ops");
  const approver = createInvite(org.id, "approver@bot-test.com");
  addMember(group.id, approver.userId);
  upsertKindPolicy(org.id, "refund", group.id, 1, false, 3600, "Refund");
  registerSlackIntegration(
    org.id,
    "TBOT",
    SECRET,
    "refund",
    "Bot Workspace",
    "xoxb-test-token",
    "UBOT1",
  );
  return { org, approver };
}

test("/quirna replies ephemeral (not in_channel) once the bot can post its own card", async () => {
  seedWithBot();
  const { calls, restore } = stubSlackWebApi();
  try {
    const req = slackRequest({
      team_id: "TBOT",
      user_id: "U1",
      user_name: "grace",
      channel_id: "C1",
      text: "refund $500 order #9",
    });
    const res = await handleSlackCommand(req);
    expect(res.status).toBe(200);
    expect(res.body.response_type).toBe("ephemeral");
  } finally {
    restore();
  }
  expect(calls.some((c) => c.method === "chat.postMessage")).toBe(true);
});

test("notifySlack posts one card and stores it, then DMs eligible approvers", async () => {
  const { org } = seedWithBot();
  const { calls, restore } = stubSlackWebApi({
    "users.lookupByEmail": { ok: true, user: { id: "UAPPROVER" } },
    "conversations.open": { ok: true, channel: { id: "DAPPROVER" } },
  });
  try {
    const { createApproval } = await import("./approvals");
    const created = createApproval(org.id, {
      kind: "refund",
      identifiers: { slack_team_id: "TBOT", slack_channel_id: "C1" },
      message: "Refund 500 USD",
      requester_id: "slack:TBOT:U1",
      requester_name: "grace",
    });
    if ("error" in created) throw new Error(created.error);

    await notifySlack(created.approval);

    const posted = calls.find((c) => c.method === "chat.postMessage" && c.body.channel === "C1");
    expect(posted).toBeTruthy();
    expect(JSON.stringify(posted?.body)).toContain("Refund 500 USD");

    const row = db
      .query(`SELECT * FROM slack_messages WHERE approval_id = ?`)
      .get(created.approval.id) as { channel_id: string; message_ts: string } | undefined;
    expect(row?.channel_id).toBe("C1");
    expect(row?.message_ts).toBeTruthy();

    const lookup = calls.find((c) => c.method === "users.lookupByEmail");
    expect(lookup?.body.email).toBe("approver@bot-test.com");
    // Slack's older methods, this one included, read only form-encoded
    // arguments and answer `invalid_arguments` to JSON. Asserting the
    // encoding is the whole point: a stub that accepted anything let the
    // broken version ship and every approver DM vanish (ZUR-35).
    expect(lookup?.contentType.startsWith("application/x-www-form-urlencoded")).toBe(true);
    const dm = calls.find((c) => c.method === "chat.postMessage" && c.body.channel === "DAPPROVER");
    expect(dm).toBeTruthy();
    expect(JSON.stringify(dm?.body)).not.toContain('action_id":"approve');
    expect(JSON.stringify(dm?.body)).toContain("Open Quirna");
  } finally {
    restore();
  }
});

test("updateSlackMessage rewrites the same message and posts to its thread on decision", async () => {
  const { org, approver } = seedWithBot();
  const { calls, restore } = stubSlackWebApi();
  try {
    const { createApproval } = await import("./approvals");
    const created = createApproval(org.id, {
      kind: "refund",
      identifiers: { slack_team_id: "TBOT", slack_channel_id: "C1" },
      message: "Refund 500 USD",
      requester_id: "slack:TBOT:U1",
      requester_name: "grace",
    });
    if ("error" in created) throw new Error(created.error);
    await notifySlack(created.approval);
    calls.length = 0;

    const decided = applyDecision(
      { id: approver.userId, org_id: org.id, email: "approver@bot-test.com", created_at: "" },
      created.approval.id,
      "approved",
    );
    if ("error" in decided) throw new Error(decided.error);
    await updateSlackMessage(decided.approval);

    const updated = calls.find((c) => c.method === "chat.update");
    expect(updated?.body.channel).toBe("C1");
    expect(updated?.body.ts).toBeTruthy();
    expect(JSON.stringify(updated?.body)).toContain("Approved");

    const reply = calls.find((c) => c.method === "chat.postMessage" && c.body.thread_ts);
    expect(reply).toBeTruthy();
    expect(reply?.body.text).toContain("released to");
  } finally {
    restore();
  }
});

test("updateSlackMessage reflects a cancellation in the same message", async () => {
  const { org } = seedWithBot();
  const { calls, restore } = stubSlackWebApi();
  try {
    const { createApproval } = await import("./approvals");
    const created = createApproval(org.id, {
      kind: "refund",
      identifiers: { slack_team_id: "TBOT", slack_channel_id: "C1" },
      message: "Refund 500 USD",
      requester_id: "slack:TBOT:U1",
      requester_name: "grace",
    });
    if ("error" in created) throw new Error(created.error);
    await notifySlack(created.approval);
    calls.length = 0;

    const cancelled = cancelApproval(org.id, created.approval.id, "slack:TBOT:U1");
    if ("error" in cancelled) throw new Error(cancelled.error);
    await updateSlackMessage(cancelled.approval);

    const updated = calls.find((c) => c.method === "chat.update");
    expect(JSON.stringify(updated?.body)).toContain("Cancelled");
    const reply = calls.find((c) => c.method === "chat.postMessage" && c.body.thread_ts);
    expect(reply?.body.text).toContain("Cancelled by the requester");
  } finally {
    restore();
  }
});

test("updateSlackMessage is a no-op for a request that never went through Slack", async () => {
  const { org } = seedWithBot();
  const { calls, restore } = stubSlackWebApi();
  try {
    const { createApproval } = await import("./approvals");
    const created = createApproval(org.id, {
      kind: "refund",
      identifiers: {},
      message: "Refund via API",
      requester_id: "sdk-caller",
    });
    if ("error" in created) throw new Error(created.error);
    await updateSlackMessage(created.approval);
    expect(calls.length).toBe(0);
  } finally {
    restore();
  }
});

// --- Events API + interactivity: mention, modal, shortcut, cancel --------

function signedRawRequest(
  path: string,
  rawBody: string,
  timestamp = String(Math.floor(Date.now() / 1000)),
) {
  return new Request(`http://local${path}`, {
    method: "POST",
    headers: {
      "content-type": path.endsWith("/events")
        ? "application/json"
        : "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": sign(rawBody, timestamp),
    },
    body: rawBody,
  });
}

function eventRequest(event: Record<string, unknown>, teamId = "TBOT") {
  return signedRawRequest(
    "/v1/slack/events",
    JSON.stringify({ type: "event_callback", team_id: teamId, event }),
  );
}

function interactiveRequest(payload: Record<string, unknown>) {
  return signedRawRequest(
    "/v1/slack/interactive",
    `payload=${encodeURIComponent(JSON.stringify(payload))}`,
  );
}

test("events: answers the url_verification handshake without a signature", async () => {
  const res = await handleSlackEvents(
    new Request("http://local/v1/slack/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "url_verification", challenge: "abc123" }),
    }),
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ challenge: "abc123" });
});

test("events: app_mention for a routine kind creates the request directly, no clarify step", async () => {
  const { org } = seedWithBot();
  const { calls, restore } = stubSlackWebApi();
  try {
    const res = await handleSlackEvents(
      eventRequest({
        type: "app_mention",
        text: "<@UBOT1> refund $500 for order #9",
        user: "U1",
        channel: "C1",
        ts: "1700000000.000001",
      }),
    );
    expect(res.status).toBe(200);
  } finally {
    restore();
  }
  // Routine tier (seedWithBot's refund policy) — straight to the card, no ephemeral ask.
  expect(calls.some((c) => c.method === "chat.postEphemeral")).toBe(false);
  const posted = calls.find((c) => c.method === "chat.postMessage" && c.body.channel === "C1");
  expect(posted).toBeTruthy();
  const row = db.query(`SELECT * FROM approval_requests WHERE org_id = ?`).get(org.id) as
    | { kind: string; message: string; identifiers: string }
    | undefined;
  expect(row?.kind).toBe("refund");
  expect(JSON.parse(row?.identifiers ?? "{}")).toMatchObject({ amount: "500", reference: "9" });
});

test("events: app_mention for a tier that needs a reason asks first, in a draft", async () => {
  const org = createOrg("Mention Elevated Org");
  const group = createGroup(org.id, "finance");
  const approver = createInvite(org.id, "approver@mention-test.com");
  addMember(group.id, approver.userId);
  upsertKindPolicy(org.id, "wire", group.id, 1, false, 3600, "Wire transfer", "elevated");
  registerSlackIntegration(
    org.id,
    "TELEV",
    SECRET,
    "wire",
    "Elevated Workspace",
    "xoxb-elev",
    "UBOT2",
  );

  const { calls, restore } = stubSlackWebApi();
  try {
    await handleSlackEvents(
      eventRequest(
        {
          type: "app_mention",
          text: "<@UBOT2> wire $10,000 to acme",
          user: "U1",
          channel: "C1",
          ts: "1700000000.000002",
        },
        "TELEV",
      ),
    );
  } finally {
    restore();
  }
  const ephemeral = calls.find((c) => c.method === "chat.postEphemeral");
  expect(ephemeral).toBeTruthy();
  expect(JSON.stringify(ephemeral?.body)).toContain("finish_request");
  expect(calls.some((c) => c.method === "chat.postMessage")).toBe(false);

  const draft = db.query(`SELECT * FROM slack_drafts WHERE team_id = ?`).get("TELEV") as
    | { kind: string; message: string }
    | undefined;
  expect(draft?.kind).toBe("wire");
});

test("events: a bad signature is rejected", async () => {
  seedWithBot();
  const res = await handleSlackEvents(
    signedRawRequest(
      "/v1/slack/events",
      JSON.stringify({ type: "event_callback", team_id: "TBOT", event: { type: "app_mention" } }),
      "1",
    ),
  );
  expect(res.status).toBe(401);
});

test("interactive: finish_request opens the modal prefilled from the draft", async () => {
  const org = createOrg("Finish Org");
  const group = createGroup(org.id, "ops");
  upsertKindPolicy(org.id, "wire", group.id, 1, false, 3600, "Wire transfer", "elevated");
  registerSlackIntegration(
    org.id,
    "TFIN",
    SECRET,
    "wire",
    "Finish Org Workspace",
    "xoxb-fin",
    "UBOTF",
  );
  const draftId = db
    .query(
      `INSERT INTO slack_drafts (id, team_id, channel_id, user_id, user_name, kind, tier, environment, message, identifiers, source_message_ts, created_at)
       VALUES ('skd_test', 'TFIN', 'C1', 'U1', 'grace', 'wire', '', '', 'wire $10,000 to acme', '{}', '', datetime('now'))
       RETURNING id`,
    )
    .get() as { id: string };

  const { calls, restore } = stubSlackWebApi();
  try {
    const res = await handleSlackInteractive(
      interactiveRequest({
        type: "block_actions",
        team: { id: "TFIN" },
        user: { id: "U1", name: "grace" },
        trigger_id: "trig1",
        actions: [{ action_id: "finish_request", value: draftId.id }],
      }),
    );
    expect(res.status).toBe(200);
  } finally {
    restore();
  }
  const opened = calls.find((c) => c.method === "views.open");
  expect(opened).toBeTruthy();
  expect(JSON.stringify(opened?.body)).toContain("wire $10,000 to acme");
  expect(JSON.stringify(opened?.body)).toContain("quirna_request_modal");
});

test("interactive: discard_request removes the draft", async () => {
  seedWithBot();
  db.query(
    `INSERT INTO slack_drafts (id, team_id, channel_id, user_id, user_name, kind, tier, environment, message, identifiers, source_message_ts, created_at)
     VALUES ('skd_discard', 'TBOT', 'C1', 'U1', 'grace', 'refund', '', '', 'refund $50', '{}', '', datetime('now'))`,
  ).run();

  const { calls, restore } = stubSlackWebApi();
  try {
    await handleSlackInteractive(
      interactiveRequest({
        type: "block_actions",
        team: { id: "TBOT" },
        user: { id: "U1", name: "grace" },
        trigger_id: "trig1",
        response_url: "https://hooks.slack.test/discard",
        actions: [{ action_id: "discard_request", value: "skd_discard" }],
      }),
    );
  } finally {
    restore();
  }
  expect(db.query(`SELECT id FROM slack_drafts WHERE id = 'skd_discard'`).get()).toBeFalsy();
  expect(calls.find((c) => c.method === "response_url")?.body.text).toBe("Discarded.");
});

test("interactive: view_submission creates the request and posts the card", async () => {
  const { org } = seedWithBot();
  db.query(
    `INSERT INTO slack_drafts (id, team_id, channel_id, user_id, user_name, kind, tier, environment, message, identifiers, source_message_ts, created_at)
     VALUES ('skd_submit', 'TBOT', 'C1', 'U1', 'grace', '', '', '', '', '{}', '', datetime('now'))`,
  ).run();
  const { calls, restore } = stubSlackWebApi();
  try {
    const res = await handleSlackInteractive(
      interactiveRequest({
        type: "view_submission",
        team: { id: "TBOT" },
        user: { id: "U1", name: "grace" },
        view: {
          private_metadata: "skd_submit",
          state: {
            values: {
              kind: { value: { value: "refund" } },
              message: { value: { value: "Refund 500 USD order #9" } },
              environment: { value: { value: "" } },
              reason: { value: { value: "" } },
            },
          },
        },
      }),
    );
    expect(res.status).toBe(200);
  } finally {
    restore();
  }
  const row = db.query(`SELECT * FROM approval_requests WHERE org_id = ?`).get(org.id) as
    | { kind: string; message: string }
    | undefined;
  expect(row?.kind).toBe("refund");
  expect(row?.message).toBe("Refund 500 USD order #9");
  expect(calls.some((c) => c.method === "chat.postMessage")).toBe(true);
  expect(db.query(`SELECT id FROM slack_drafts WHERE id = 'skd_submit'`).get()).toBeFalsy();
});

test("interactive: view_submission is rejected when the policy needs a reason and none was given", async () => {
  const org = createOrg("Modal Elevated Org");
  const group = createGroup(org.id, "finance");
  const approver = createInvite(org.id, "approver@modal-test.com");
  addMember(group.id, approver.userId);
  upsertKindPolicy(org.id, "wire", group.id, 1, false, 3600, "Wire transfer", "elevated");
  registerSlackIntegration(org.id, "TMODAL", SECRET, "wire", "Modal Org", "xoxb-modal", "UBOTM");

  const { restore } = stubSlackWebApi();
  try {
    const res = await handleSlackInteractive(
      interactiveRequest({
        type: "view_submission",
        team: { id: "TMODAL" },
        user: { id: "U1", name: "grace" },
        view: {
          private_metadata: "",
          state: {
            values: {
              kind: { value: { value: "wire" } },
              message: { value: { value: "Wire $10,000" } },
              environment: { value: { value: "" } },
              reason: { value: { value: "" } },
            },
          },
        },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { response_action: string; errors: Record<string, string> };
    expect(body.response_action).toBe("errors");
    expect(body.errors.reason).toBeTruthy();
  } finally {
    restore();
  }
  expect(db.query(`SELECT id FROM approval_requests`).get()).toBeFalsy();
});

test("interactive: cancel_request cancels the approval and rewrites its message", async () => {
  const { org } = seedWithBot();
  const { restore: restoreFirst } = stubSlackWebApi();
  const { createApproval } = await import("./approvals");
  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: { slack_team_id: "TBOT", slack_channel_id: "C1" },
    message: "Refund 500 USD",
    requester_id: "slack:TBOT:U1",
    requester_name: "grace",
  });
  if ("error" in created) throw new Error(created.error);
  await notifySlack(created.approval);
  restoreFirst();

  const { calls: calls2, restore } = stubSlackWebApi();
  try {
    const res = await handleSlackInteractive(
      interactiveRequest({
        type: "block_actions",
        team: { id: "TBOT" },
        user: { id: "U1", name: "grace" },
        trigger_id: "trig2",
        response_url: "https://hooks.slack.test/cancel",
        actions: [{ action_id: "cancel_request", value: created.approval.id }],
      }),
    );
    expect(res.status).toBe(200);
  } finally {
    restore();
  }
  const row = db
    .query(`SELECT status FROM approval_requests WHERE id = ?`)
    .get(created.approval.id) as { status: string } | undefined;
  expect(row?.status).toBe("cancelled");
  const updated = calls2.find((c) => c.method === "chat.update");
  expect(JSON.stringify(updated?.body)).toContain("Cancelled");
});

test("interactive: message shortcut opens a modal prefilled with the source message", async () => {
  seedWithBot();
  const { calls, restore } = stubSlackWebApi();
  try {
    const res = await handleSlackInteractive(
      interactiveRequest({
        type: "message_action",
        callback_id: "request_approval",
        team: { id: "TBOT" },
        user: { id: "U1", name: "grace" },
        channel: { id: "C1" },
        trigger_id: "trig3",
        message: { text: "customer wants a $75 refund", ts: "1700000000.000003" },
      }),
    );
    expect(res.status).toBe(200);
  } finally {
    restore();
  }
  const opened = calls.find((c) => c.method === "views.open");
  expect(opened).toBeTruthy();
  expect(JSON.stringify(opened?.body)).toContain("customer wants a $75 refund");

  const draft = db
    .query(`SELECT * FROM slack_drafts WHERE source_message_ts = ?`)
    .get("1700000000.000003") as { channel_id: string } | undefined;
  expect(draft?.channel_id).toBe("C1");
});

test("interactive: a bad signature is rejected", async () => {
  seedWithBot();
  const res = await handleSlackInteractive(
    signedRawRequest(
      "/v1/slack/interactive",
      `payload=${encodeURIComponent(JSON.stringify({ type: "block_actions", team: { id: "TBOT" }, actions: [] }))}`,
      "1",
    ),
  );
  expect(res.status).toBe(401);
});

// --- Connecting a workspace from the Console (ZUR-38, ADR-0015) ----------

/** Signs in as `email` and returns headers for the dashboard endpoints. */
async function session(orgId: string, email: string) {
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

function installLink(headers: Record<string, string>, body: Record<string, unknown> = {}) {
  return handle(
    new Request("http://quirna.test/v1/dashboard/slack/install-link", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
  );
}

test("dashboard: an admin issues an install link for their own org", async () => {
  process.env.QUIRNA_SLACK_CLIENT_ID = "client-123";
  const org = createOrg("Self Serve Org");
  createInvite(org.id, "admin@self-serve.test", { role: "admin" });
  const headers = await session(org.id, "admin@self-serve.test");

  const res = await installLink(headers);
  expect(res.status).toBe(200);
  const { url } = (await res.json()) as { url: string };
  expect(url).toStartWith("https://slack.com/oauth/v2/authorize?");

  // The org comes from the session, never from the body: that is the whole
  // difference from the operator endpoint.
  const state = new URL(url).searchParams.get("state");
  const row = db
    .query(`SELECT org_id, default_kind FROM slack_install_states WHERE id = ?`)
    .get(state) as { org_id: string; default_kind: string } | undefined;
  expect(row?.org_id).toBe(org.id);
  expect(row?.default_kind).toBe("slack.request");
});

test("dashboard: the install link ignores an org_id in the body", async () => {
  process.env.QUIRNA_SLACK_CLIENT_ID = "client-123";
  const mine = createOrg("Mine");
  const theirs = createOrg("Theirs");
  createInvite(mine.id, "admin@mine.test", { role: "admin" });
  const headers = await session(mine.id, "admin@mine.test");

  const res = await installLink(headers, { org_id: theirs.id, default_kind: "deploy" });
  const { url } = (await res.json()) as { url: string };
  const state = new URL(url).searchParams.get("state");
  const row = db
    .query(`SELECT org_id, default_kind FROM slack_install_states WHERE id = ?`)
    .get(state) as { org_id: string; default_kind: string } | undefined;
  expect(row?.org_id).toBe(mine.id);
  expect(row?.default_kind).toBe("deploy");
});

test("dashboard: only admins may connect Slack", async () => {
  process.env.QUIRNA_SLACK_CLIENT_ID = "client-123";
  const org = createOrg("Roles Org");
  createInvite(org.id, "approver@roles.test", { role: "approver" });
  const headers = await session(org.id, "approver@roles.test");

  const res = await installLink(headers);
  expect(res.status).toBe(403);

  const anonymous = await installLink({ "content-type": "application/json" });
  expect(anonymous.status).toBe(401);
});

test("dashboard: without Slack credentials the Console is told, not handed an error", async () => {
  const org = createOrg("Unconfigured Org");
  createInvite(org.id, "admin@unconfigured.test", { role: "admin" });
  const headers = await session(org.id, "admin@unconfigured.test");

  const res = await installLink(headers);
  expect(res.status).toBe(503);

  const overview = await handle(
    new Request("http://quirna.test/v1/dashboard/overview", { headers }),
  );
  const { slack } = (await overview.json()) as { slack: { configured: boolean } };
  expect(slack.configured).toBe(false);
});

test("overview: connected workspaces are listed for admins and hidden from everyone else", async () => {
  process.env.QUIRNA_SLACK_CLIENT_ID = "client-123";
  const org = createOrg("Connected Org");
  createInvite(org.id, "admin@connected.test", { role: "admin" });
  createInvite(org.id, "viewer@connected.test", { role: "viewer" });
  registerSlackIntegration(
    org.id,
    "TCONNECTED",
    "",
    "slack.request",
    "Connected WS",
    "xoxb-1",
    "U0",
  );
  // A workspace registered by hand, before OAuth existed: no bot token.
  registerSlackIntegration(org.id, "TMANUAL", "old-secret", "slack.request", "Manual WS");

  const adminHeaders = await session(org.id, "admin@connected.test");
  const res = await handle(
    new Request("http://quirna.test/v1/dashboard/overview", { headers: adminHeaders }),
  );
  const { slack } = (await res.json()) as {
    slack: { configured: boolean; workspaces: { team_id: string; can_post: boolean }[] };
  };
  expect(slack.configured).toBe(true);
  expect(slack.workspaces.map((w) => w.team_id).sort()).toEqual(["TCONNECTED", "TMANUAL"]);
  expect(slack.workspaces.find((w) => w.team_id === "TCONNECTED")?.can_post).toBe(true);
  expect(slack.workspaces.find((w) => w.team_id === "TMANUAL")?.can_post).toBe(false);

  const viewerHeaders = await session(org.id, "viewer@connected.test");
  const viewerRes = await handle(
    new Request("http://quirna.test/v1/dashboard/overview", { headers: viewerHeaders }),
  );
  const viewer = (await viewerRes.json()) as { slack: unknown };
  expect(viewer.slack).toBeNull();
});

// --- Kind inference through the slash command (ZUR-41, ADR-0006) ---------

/**
 * Production's three kind policies, whose tiers differ on purpose: the Slack
 * card never shows the `kind`, so the tier is the only witness of which
 * policy actually resolved. The installation's `default_kind` is `deploy`,
 * so three requests that all came out routine would mean inference never ran
 * — the bug ADR-0006 fixed.
 */
function seedInferenceOrg(botToken = "") {
  const org = createOrg("Inference Org");
  const group = createGroup(org.id, "ops");
  const approver = createInvite(org.id, "approver@inference.test");
  addMember(group.id, approver.userId);
  upsertKindPolicy(org.id, "deploy", group.id, 1, true, 3600, "Deploy", "routine");
  upsertKindPolicy(org.id, "rotate", group.id, 1, true, 3600, "Rotate credentials", "critical");
  upsertKindPolicy(org.id, "refund", group.id, 1, true, 3600, "Refund", "elevated");
  registerSlackIntegration(org.id, "TINFER", SECRET, "deploy", "Inference WS", botToken);
  return org;
}

/** Opens the blank modal the way `/quirna` with no text does, and hands back the draft id. */
async function openBlankModal(calls: SlackApiCall[]): Promise<Record<string, unknown>> {
  const res = await handleSlackCommand(
    slackRequest({
      team_id: "TINFER",
      user_id: "U1",
      user_name: "dani",
      channel_id: "C1",
      trigger_id: "trig-blank",
      text: "",
    }),
  );
  expect(res.status).toBe(200);
  const opened = calls.find((c) => c.method === "views.open");
  expect(opened).toBeTruthy();
  return opened?.body.view as Record<string, unknown>;
}

function submitModal(draftId: string, fields: Record<string, string>) {
  return handleSlackInteractive(
    interactiveRequest({
      type: "view_submission",
      team: { id: "TINFER" },
      user: { id: "U1", name: "dani" },
      view: {
        private_metadata: draftId,
        state: {
          values: Object.fromEntries(
            Object.entries(fields).map(([block, value]) => [block, { value: { value } }]),
          ),
        },
      },
    }),
  );
}

test("modal: a blank Kind lets the message pick the policy, and that policy asks for a reason", async () => {
  const org = seedInferenceOrg("xoxb-infer");
  const { calls, restore } = stubSlackWebApi();
  try {
    const view = await openBlankModal(calls);
    // The blank modal is the one entry point where the user has typed nothing
    // yet — a required Kind would make them guess before inference ever runs.
    const kindBlock = (view.blocks as { block_id: string; optional?: boolean }[]).find(
      (b) => b.block_id === "kind",
    );
    expect(kindBlock?.optional).toBe(true);

    const draftId = view.private_metadata as string;
    const rejected = await submitModal(draftId, {
      kind: "",
      message: "rotate the database credentials",
      environment: "",
      reason: "",
    });
    const body = (await rejected.json()) as {
      response_action: string;
      errors: Record<string, string>;
    };
    expect(body.response_action).toBe("errors");
    expect(body.errors.reason).toBeTruthy();
    expect(db.query(`SELECT id FROM approval_requests WHERE org_id = ?`).get(org.id)).toBeFalsy();

    const accepted = await submitModal(draftId, {
      kind: "",
      message: "rotate the database credentials",
      environment: "",
      reason: "quarterly rotation",
    });
    expect(accepted.status).toBe(200);
  } finally {
    restore();
  }
  const row = db.query(`SELECT kind, tier FROM approval_requests WHERE org_id = ?`).get(org.id) as
    | { kind: string; tier: string }
    | undefined;
  // `deploy` is the installation's default kind: getting it here would mean
  // the blank field fell through to the default instead of reading the message.
  expect(row?.kind).toBe("rotate");
  expect(row?.tier).toBe("critical");
});

test("modal: a Kind that matches no policy is an inline error, not a silent routine request", async () => {
  const org = seedInferenceOrg("xoxb-infer");
  const { calls, restore } = stubSlackWebApi();
  try {
    const view = await openBlankModal(calls);
    const res = await submitModal(view.private_metadata as string, {
      kind: "rotatte",
      message: "rotate the database credentials",
      environment: "",
      reason: "",
    });
    const body = (await res.json()) as {
      response_action: string;
      errors: Record<string, string>;
    };
    expect(body.response_action).toBe("errors");
    expect(body.errors.kind).toBeTruthy();
  } finally {
    restore();
  }
  expect(db.query(`SELECT id FROM approval_requests WHERE org_id = ?`).get(org.id)).toBeFalsy();
});

test("command: the message picks the policy, not the installation's default kind", async () => {
  const org = seedInferenceOrg();
  const send = (text: string) =>
    handleSlackCommand(
      slackRequest({
        team_id: "TINFER",
        user_id: "U1",
        user_name: "dani",
        channel_id: "C1",
        text,
      }),
    );

  for (const text of [
    "deploy the api to production",
    "rotate the database credentials",
    "refund order 124",
  ]) {
    const res = await send(text);
    expect(res.status).toBe(200);
  }

  const rows = db
    .query(`SELECT kind, tier, message FROM approval_requests WHERE org_id = ? ORDER BY created_at`)
    .all(org.id) as { kind: string; tier: string; message: string }[];
  expect(rows.map((r) => r.kind)).toEqual(["deploy", "rotate", "refund"]);
  expect(rows.map((r) => r.tier)).toEqual(["routine", "critical", "elevated"]);
});

test("dashboard: an admin disconnects a workspace, and it stops working", async () => {
  process.env.QUIRNA_SLACK_CLIENT_ID = "client-123";
  const org = createOrg("Disconnect Org");
  const group = createGroup(org.id, "ops");
  const approver = createInvite(org.id, "approver@disconnect.test");
  addMember(group.id, approver.userId);
  upsertKindPolicy(org.id, "slack.request", group.id, 1, true, 3600, "Slack request");
  createInvite(org.id, "admin@disconnect.test", { role: "admin" });
  registerSlackIntegration(org.id, "TGONE", SECRET, "slack.request", "Leaving WS", "xoxb-1", "U0");
  const headers = await session(org.id, "admin@disconnect.test");

  const { calls, restore } = stubSlackWebApi();
  let res: Response;
  try {
    res = await handle(
      new Request("http://quirna.test/v1/dashboard/slack/TGONE", { method: "DELETE", headers }),
    );
  } finally {
    restore();
  }
  expect(res.status).toBe(200);
  // The token is revoked with Slack, not just forgotten here.
  expect(calls.some((c) => c.method === "auth.revoke")).toBe(true);
  expect(db.query(`SELECT id FROM slack_integrations WHERE team_id = ?`).get("TGONE")).toBeNull();

  // And the workspace can no longer create anything.
  const after = await handleSlackCommand(
    slackRequest({ team_id: "TGONE", user_id: "U1", channel_id: "C1", text: "deploy the api" }),
  );
  expect(after.status).toBe(404);
});

test("dashboard: disconnecting cannot reach another org's workspace", async () => {
  process.env.QUIRNA_SLACK_CLIENT_ID = "client-123";
  const mine = createOrg("Mine D");
  const theirs = createOrg("Theirs D");
  createInvite(mine.id, "admin@mine-d.test", { role: "admin" });
  registerSlackIntegration(theirs.id, "TTHEIRS", SECRET, "slack.request", "Theirs WS", "xoxb-2");
  const headers = await session(mine.id, "admin@mine-d.test");

  const res = await handle(
    new Request("http://quirna.test/v1/dashboard/slack/TTHEIRS", { method: "DELETE", headers }),
  );
  expect(res.status).toBe(404);
  expect(
    db.query(`SELECT id FROM slack_integrations WHERE team_id = ?`).get("TTHEIRS"),
  ).toBeTruthy();
});

test("dashboard: an approver may not disconnect a workspace", async () => {
  process.env.QUIRNA_SLACK_CLIENT_ID = "client-123";
  const org = createOrg("Roles D");
  createInvite(org.id, "approver@roles-d.test", { role: "approver" });
  registerSlackIntegration(org.id, "TROLES", SECRET, "slack.request", "Roles WS", "xoxb-3");
  const headers = await session(org.id, "approver@roles-d.test");

  const res = await handle(
    new Request("http://quirna.test/v1/dashboard/slack/TROLES", { method: "DELETE", headers }),
  );
  expect(res.status).toBe(403);
  expect(
    db.query(`SELECT id FROM slack_integrations WHERE team_id = ?`).get("TROLES"),
  ).toBeTruthy();
});

test("a workspace Slack already uninstalled can still be disconnected here", async () => {
  // auth.revoke fails when the token is dead; the row must go anyway, or the
  // org is stuck with a workspace it cannot remove.
  process.env.QUIRNA_SLACK_CLIENT_ID = "client-123";
  const org = createOrg("Dead Token Org");
  createInvite(org.id, "admin@dead.test", { role: "admin" });
  registerSlackIntegration(org.id, "TDEAD", SECRET, "slack.request", "Dead WS", "xoxb-dead");
  const headers = await session(org.id, "admin@dead.test");

  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("https://slack.com/api/")) {
      return new Response(JSON.stringify({ ok: false, error: "token_revoked" }), {
        headers: { "content-type": "application/json" },
      });
    }
    return original(input, init);
  }) as typeof fetch;
  try {
    const res = await handle(
      new Request("http://quirna.test/v1/dashboard/slack/TDEAD", { method: "DELETE", headers }),
    );
    expect(res.status).toBe(200);
  } finally {
    globalThis.fetch = original;
  }
  expect(db.query(`SELECT id FROM slack_integrations WHERE team_id = ?`).get("TDEAD")).toBeNull();
});
