import { createHmac, timingSafeEqual } from "node:crypto";
import { createApproval } from "./approvals";
import { notifyPush } from "./callbacks";
import { config } from "./config";
import { db } from "./db";
import { audit } from "./audit";
import { id, nowIso } from "./ids";
import { checkRateLimit } from "./rate-limit";

export type SlackIntegration = {
  id: string;
  org_id: string;
  team_id: string;
  team_name: string;
  signing_secret: string;
  default_kind: string;
  created_at: string;
};

// Slack replays requests older than this suspiciously; reject them the way
// Slack's own docs recommend. https://api.slack.com/authentication/verifying-requests-from-slack
const MAX_TIMESTAMP_SKEW_SECONDS = 60 * 5;

export function registerSlackIntegration(
  orgId: string,
  teamId: string,
  signingSecret: string,
  defaultKind: string,
  teamName = "",
): SlackIntegration {
  const existing = getSlackIntegrationByTeam(teamId);
  const row: SlackIntegration = {
    id: existing?.id ?? id("slk"),
    org_id: orgId,
    team_id: teamId,
    team_name: teamName,
    signing_secret: signingSecret,
    default_kind: defaultKind,
    created_at: existing?.created_at ?? nowIso(),
  };
  db.query(
    `INSERT INTO slack_integrations (id, org_id, team_id, team_name, signing_secret, default_kind, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(team_id) DO UPDATE SET
       org_id = excluded.org_id,
       team_name = excluded.team_name,
       signing_secret = excluded.signing_secret,
       default_kind = excluded.default_kind`,
  ).run(row.id, row.org_id, row.team_id, row.team_name, row.signing_secret, row.default_kind, row.created_at);
  return row;
}

export function getSlackIntegrationByTeam(teamId: string): SlackIntegration | undefined {
  return db
    .query(`SELECT * FROM slack_integrations WHERE team_id = ?`)
    .get(teamId) as SlackIntegration | undefined;
}

/**
 * Verifies Slack's request signature (v0 scheme). `rawBody` must be the
 * exact bytes Slack sent — re-serializing parsed form fields would not
 * reproduce the signature.
 */
export function verifySlackSignature(
  signingSecret: string,
  timestampHeader: string | null,
  signatureHeader: string | null,
  rawBody: string,
): boolean {
  if (!timestampHeader || !signatureHeader) return false;
  const timestamp = Number(timestampHeader);
  if (!Number.isFinite(timestamp)) return false;
  if (Math.abs(Date.now() / 1000 - timestamp) > MAX_TIMESTAMP_SKEW_SECONDS) return false;

  const base = `v0:${timestampHeader}:${rawBody}`;
  const expected = `v0=${createHmac("sha256", signingSecret).update(base).digest("hex")}`;

  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

type SlackResponse = { status: number; body: { response_type: "ephemeral"; text: string } };

function ephemeral(text: string, status = 200): SlackResponse {
  return { status, body: { response_type: "ephemeral", text } };
}

/**
 * Handles a Slack slash-command request end to end: verifies the signature,
 * creates the approval via the same path `POST /v1/approvals` uses, and
 * replies with a confirmation only — no approve/reject affordance. Slack is
 * strictly a door to *create* a request; the decision always happens in the
 * app (see docs/mobile-design.md and the Slack/API ADR).
 */
export async function handleSlackCommand(req: Request): Promise<SlackResponse> {
  const rawBody = await req.text();
  const params = new URLSearchParams(rawBody);
  const teamId = params.get("team_id") ?? "";
  const integration = teamId ? getSlackIntegrationByTeam(teamId) : undefined;
  if (!integration) return ephemeral("This Slack workspace isn't connected to Checkpoint.", 404);

  const valid = verifySlackSignature(
    integration.signing_secret,
    req.headers.get("x-slack-request-timestamp"),
    req.headers.get("x-slack-signature"),
    rawBody,
  );
  if (!valid) return ephemeral("Request signature invalid.", 401);

  const limited = checkRateLimit(
    "slack:command",
    integration.team_id,
    config.slackRateLimit,
    config.slackRateWindowMs,
  );
  if (!limited.allowed) {
    return ephemeral("Too many requests from this workspace — try again shortly.", 429);
  }

  const text = (params.get("text") ?? "").trim();
  if (!text) {
    return ephemeral("Usage: /checkpoint <what you need approved>");
  }
  const userId = params.get("user_id") ?? "";
  const userName = params.get("user_name") ?? "";
  const channelId = params.get("channel_id") ?? "";

  const result = createApproval(integration.org_id, {
    kind: integration.default_kind,
    message: text,
    requester_id: `slack:${integration.team_id}:${userId}`,
    requester_name: userName || undefined,
    identifiers: { slack_user_id: userId, slack_channel_id: channelId },
  });

  if ("error" in result) {
    return ephemeral(`Couldn't create the request: ${result.error}`, 200);
  }

  void notifyPush(result.approval);
  audit(integration.org_id, "slack_command", { team_id: integration.team_id }, result.approval.id);

  const link = `${config.appScheme}://approval/${result.approval.id}`;
  return ephemeral(
    `✅ Request sent for approval. Approvers were notified in the Checkpoint app.\n${link}`,
  );
}
