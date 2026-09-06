import { createHmac, timingSafeEqual } from "node:crypto";
import type { Approval, CreateApprovalInput } from "@checkpoint/shared";
import { createApproval } from "./approvals";
import { notifyPush } from "./callbacks";
import { config } from "./config";
import { db } from "./db";
import { audit } from "./audit";
import { id, nowIso } from "./ids";
import { inferKind } from "./kind-inference";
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

// How long an "Add to Slack" link stays valid before its one-time state
// token expires. Long enough for an admin to hand the link to whoever owns
// the Slack workspace; short enough that a leaked link isn't useful for long.
const INSTALL_STATE_TTL_MS = 10 * 60_000;

const SLACK_OAUTH_SCOPES = "commands";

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

type SlackResponse = {
  status: number;
  body: { response_type: "ephemeral" | "in_channel"; text: string };
};

function ephemeral(text: string, status = 200): SlackResponse {
  return { status, body: { response_type: "ephemeral", text } };
}

/** Posted to the whole channel — used only for a successfully created request. */
function inChannel(text: string, status = 200): SlackResponse {
  return { status, body: { response_type: "in_channel", text } };
}

const USAGE = "Usage: /checkpoint [kind=<kind>] [tier=<tier>] [environment=<env>] <what you need approved>";

type ParsedCommandText = {
  kind?: string;
  tier?: string;
  environment?: string;
  message: string;
};

const OVERRIDE_KEYS = new Set(["kind", "tier", "environment"]);

/**
 * Parses `/checkpoint [key=value ...] <message>`. `kind`, `tier`, and
 * `environment` may be overridden as leading `key=value` tokens, in any
 * order; the first token that isn't one of those (or the value is empty)
 * ends the override run, and everything from there on is the message.
 * Values that don't validate (bad kind/tier) are left for `createApproval`
 * to reject — this function only splits the text apart.
 */
export function parseSlackCommandText(text: string): ParsedCommandText {
  const tokens = text.split(/\s+/);
  const overrides: Record<string, string> = {};
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i]!;
    const eq = token.indexOf("=");
    if (eq <= 0) break;
    const key = token.slice(0, eq).toLowerCase();
    const value = token.slice(eq + 1);
    if (!OVERRIDE_KEYS.has(key) || !value) break;
    overrides[key] = value;
    i++;
  }
  return {
    kind: overrides.kind,
    tier: overrides.tier,
    environment: overrides.environment,
    message: tokens.slice(i).join(" ").trim(),
  };
}

/**
 * Handles a Slack slash-command request end to end: verifies the signature,
 * creates the approval via the same path `POST /v1/approvals` uses, and
 * replies with a confirmation only — no approve/reject affordance. Slack is
 * strictly a door to *create* a request; the decision always happens in the
 * app (see docs/mobile-design.md and the Slack/API ADR). The confirmation is
 * posted `in_channel` (not just to the caller) with the resolved kind/tier/
 * environment/message so the team has visibility that a request exists —
 * failures stay `ephemeral` since only the caller needs to see and fix them.
 */
export async function handleSlackCommand(req: Request): Promise<SlackResponse> {
  const rawBody = await req.text();
  const params = new URLSearchParams(rawBody);
  const teamId = params.get("team_id") ?? "";
  const integration = teamId ? getSlackIntegrationByTeam(teamId) : undefined;
  if (!integration) return ephemeral("This Slack workspace isn't connected to Checkpoint.", 404);

  // A manually-registered integration may carry its own secret; an
  // OAuth-installed one relies on the app's single global signing secret,
  // since Slack signs every request with the App's secret, not a per-team one.
  const secret = integration.signing_secret || config.slackSigningSecret;
  if (!secret) return ephemeral("Checkpoint's Slack app isn't configured.", 500);

  const valid = verifySlackSignature(
    secret,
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
  if (!text) return ephemeral(USAGE);
  const parsed = parseSlackCommandText(text);
  if (!parsed.message) return ephemeral(USAGE);

  const userId = params.get("user_id") ?? "";
  const userName = params.get("user_name") ?? "";
  const channelId = params.get("channel_id") ?? "";

  // Never fall back straight to the integration's fixed default: a message
  // that names one of the org's own kinds ("refund $2,500 order #124") should
  // create that kind, not whatever the workspace happened to be set up with.
  // See docs/adr/0005-slack-full-flow.md — this was the "everything shows up
  // as refund" bug.
  const kind = parsed.kind || inferKind(integration.org_id, parsed.message) || integration.default_kind;

  const result = createApproval(integration.org_id, {
    kind,
    message: parsed.message,
    requester_id: `slack:${integration.team_id}:${userId}`,
    requester_name: userName || undefined,
    identifiers: { slack_user_id: userId, slack_channel_id: channelId },
    tier: parsed.tier as CreateApprovalInput["tier"],
    environment: parsed.environment,
  });

  if ("error" in result) {
    return ephemeral(`Couldn't create the request: ${result.error}`, 200);
  }

  void notifyPush(result.approval);
  audit(integration.org_id, "slack_command", { team_id: integration.team_id }, result.approval.id);

  return inChannel(formatSlackConfirmation(result.approval));
}

/**
 * The `in_channel` confirmation for a created request — spells out the
 * resolved kind/tier/environment/message so the channel has real visibility
 * into what was requested, not just a checkmark and a mobile-only deep link.
 */
function formatSlackConfirmation(approval: Approval): string {
  const details = [`tier: \`${approval.tier}\``];
  if (approval.environment) details.push(`env: \`${approval.environment}\``);
  const link = `${config.appScheme}://approval/${approval.id}`;
  return [
    `✅ *${approval.kind}* request from *${approval.requester_name}* (${details.join(", ")})`,
    `> ${approval.message}`,
    `Approvers were notified in the Checkpoint app. ${link}`,
  ].join("\n");
}

// --- OAuth install flow --------------------------------------------------
//
// An org admin generates an "Add to Slack" link (POST
// /v1/admin/slack-install-link); whoever owns the target Slack workspace
// clicks it and approves the install; Slack redirects back to
// GET /v1/slack/oauth/callback with a `code` we exchange for the team's id.
// We never see or need a per-team signing secret this way — every request
// Slack sends is signed with the one App's secret (config.slackSigningSecret).

function html(body: string, status = 200): Response {
  return new Response(
    `<!doctype html><html><body style="font-family: system-ui; padding: 2rem; max-width: 32rem; margin: 0 auto;">${body}</body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

function createInstallState(orgId: string, defaultKind: string): string {
  const stateId = id("sis");
  db.query(
    `INSERT INTO slack_install_states (id, org_id, default_kind, created_at) VALUES (?, ?, ?, ?)`,
  ).run(stateId, orgId, defaultKind, nowIso());
  return stateId;
}

function consumeInstallState(stateId: string): { org_id: string; default_kind: string } | null {
  const row = db
    .query(`SELECT org_id, default_kind, created_at FROM slack_install_states WHERE id = ?`)
    .get(stateId) as { org_id: string; default_kind: string; created_at: string } | undefined;
  if (!row) return null;
  db.query(`DELETE FROM slack_install_states WHERE id = ?`).run(stateId);
  const age = Date.now() - Date.parse(row.created_at);
  if (age > INSTALL_STATE_TTL_MS) return null;
  return { org_id: row.org_id, default_kind: row.default_kind };
}

/**
 * Builds the "Add to Slack" URL for an org. `defaultKind` is the Kind every
 * request created via this workspace's `/checkpoint` command will use —
 * the org must already have a policy for it (`createApproval` fails closed
 * otherwise).
 */
export function buildSlackInstallUrl(orgId: string, defaultKind: string): string {
  if (!config.slackClientId) throw new Error("CHECKPOINT_SLACK_CLIENT_ID is not configured");
  const state = createInstallState(orgId, defaultKind);
  const redirectUri = `${config.publicBaseUrl}/v1/slack/oauth/callback`;
  const params = new URLSearchParams({
    client_id: config.slackClientId,
    scope: SLACK_OAUTH_SCOPES,
    redirect_uri: redirectUri,
    state,
  });
  return `https://slack.com/oauth/v2/authorize?${params.toString()}`;
}

type SlackOAuthAccessResponse =
  | { ok: true; team: { id: string; name: string } }
  | { ok: false; error: string };

/** Handles Slack's redirect back after the workspace owner approves the install. */
export async function handleSlackOAuthCallback(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const err = url.searchParams.get("error");
  if (err) return html(`<h1>Installation cancelled</h1><p>${err}</p>`, 200);

  const code = url.searchParams.get("code");
  const stateId = url.searchParams.get("state");
  if (!code || !stateId) return html("<h1>Missing code or state.</h1>", 400);

  const state = consumeInstallState(stateId);
  if (!state) return html("<h1>This install link expired or was already used.</h1>", 400);

  if (!config.slackClientId || !config.slackClientSecret) {
    return html("<h1>Checkpoint's Slack app isn't configured.</h1>", 500);
  }

  const redirectUri = `${config.publicBaseUrl}/v1/slack/oauth/callback`;
  const tokenRes = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.slackClientId,
      client_secret: config.slackClientSecret,
      code,
      redirect_uri: redirectUri,
    }),
  });
  const payload = (await tokenRes.json()) as SlackOAuthAccessResponse;

  if (!payload.ok) {
    return html(`<h1>Couldn't connect Slack</h1><p>${payload.error}</p>`, 400);
  }

  const integration = registerSlackIntegration(
    state.org_id,
    payload.team.id,
    "",
    state.default_kind,
    payload.team.name,
  );
  audit(integration.org_id, "slack_installed", { team_id: integration.team_id });

  return html(
    `<h1>Checkpoint is connected to ${payload.team.name}</h1>` +
      `<p>Try <code>/checkpoint &lt;what you need approved&gt;</code> in any channel.</p>`,
  );
}
