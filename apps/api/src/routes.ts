import type { CreateApprovalInput, DecisionValue } from "@quirna/shared";
import { handleAdmin } from "./admin";
import {
  activityFor,
  applyDecision,
  cancelApproval,
  consumeChallenge,
  createApproval,
  createChallenge,
  getApproval,
  inboxFor,
} from "./approvals";
import {
  claimMagicLink,
  findUsersByEmail,
  issueSession,
  requestOtpLogin,
  requireApiKey,
  requireSession,
  systemForKey,
  touchApiKey,
} from "./auth";
import { deliverCallback, notifyPush } from "./callbacks";
import { config } from "./config";
import { handleDashboard } from "./dashboard";
import { db, type UserRow } from "./db";
import { verifyGoogleIdToken } from "./google";
import { clientIp, error, json, readJson, withCors } from "./http";
import { nowIso, sha256Hex } from "./ids";
import { jwks } from "./keys";
import { rateLimitOrError } from "./rate-limit";
import { completeSignup, requestSignup, SIGNUP_OTP_ORG, takeSignup } from "./signup";
import {
  handleSlackCommand,
  handleSlackEvents,
  handleSlackInteractive,
  handleSlackOAuthCallback,
  notifySlack,
  updateSlackMessage,
} from "./slack";
import { joinWaitlist, notifyWaitlist } from "./waitlist";

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return withCors(new Response(null, { status: 204 }), req);
  }

  const url = new URL(req.url);

  if (req.method === "GET" && url.pathname === "/health") {
    return withCors(json({ ok: true }), req);
  }

  if (req.method === "GET" && url.pathname === "/v1/.well-known/jwks.json") {
    return withCors(json(await jwks()), req);
  }

  const admin = handleAdmin(req, url);
  if (admin) return withCors(await admin, req);

  const dashboard = handleDashboard(req, url);
  if (dashboard) return withCors(await dashboard, req);

  if (req.method === "POST" && url.pathname === "/v1/auth/invite/claim") {
    return withCors(await claimInvite(req), req);
  }
  if (req.method === "POST" && url.pathname === "/v1/auth/otp/request") {
    return withCors(await requestOtp(req), req);
  }
  if (req.method === "POST" && url.pathname === "/v1/auth/otp") {
    return withCors(await verifyOtp(req), req);
  }
  if (req.method === "POST" && url.pathname === "/v1/auth/magic") {
    return withCors(await verifyMagic(req), req);
  }
  if (req.method === "POST" && url.pathname === "/v1/auth/google") {
    return withCors(await verifyGoogle(req), req);
  }
  if (req.method === "POST" && url.pathname === "/v1/devices") {
    return withCors(await registerDevice(req), req);
  }

  if (req.method === "POST" && url.pathname === "/v1/waitlist") {
    return withCors(await waitlist(req), req);
  }

  if (req.method === "POST" && url.pathname === "/v1/approvals") {
    return withCors(await create(req), req);
  }
  if (req.method === "POST" && url.pathname === "/v1/slack/command") {
    const result = await handleSlackCommand(req);
    return withCors(json(result.body, result.status), req);
  }
  if (req.method === "GET" && url.pathname === "/v1/slack/oauth/callback") {
    return withCors(await handleSlackOAuthCallback(req), req);
  }
  if (req.method === "POST" && url.pathname === "/v1/slack/events") {
    return withCors(await handleSlackEvents(req), req);
  }
  if (req.method === "POST" && url.pathname === "/v1/slack/interactive") {
    return withCors(await handleSlackInteractive(req), req);
  }
  if (req.method === "GET" && url.pathname === "/v1/me") {
    return withCors(await me(req), req);
  }
  if (req.method === "GET" && url.pathname === "/v1/approvals") {
    return withCors(await inbox(req), req);
  }
  if (req.method === "GET" && url.pathname === "/v1/activity") {
    return withCors(await activity(req), req);
  }
  if (req.method === "POST" && url.pathname === "/v1/auth/signout") {
    return withCors(await signOut(req), req);
  }

  const decide = url.pathname.match(/^\/v1\/approvals\/([^/]+)\/decide$/);
  if (decide && req.method === "POST") {
    return withCors(await decideApproval(req, decide[1]!), req);
  }
  const challenge = url.pathname.match(/^\/v1\/approvals\/([^/]+)\/challenge$/);
  if (challenge && req.method === "POST") {
    return withCors(await challengeApproval(req, challenge[1]!), req);
  }
  const cancel = url.pathname.match(/^\/v1\/approvals\/([^/]+)\/cancel$/);
  if (cancel && req.method === "POST") {
    return withCors(await cancelApprovalRoute(req, cancel[1]!), req);
  }
  const one = url.pathname.match(/^\/v1\/approvals\/([^/]+)$/);
  if (one && req.method === "GET") {
    return withCors(await readOne(req, one[1]!), req);
  }

  return withCors(error("not found", 404), req);
}

async function create(req: Request): Promise<Response> {
  const auth = requireApiKey(req);
  if (!auth) return error("unauthorized", 401);
  const limited = rateLimitOrError(
    "approvals:create",
    auth.apiKeyId,
    config.apiKeyRateLimit,
    config.apiKeyRateWindowMs,
  );
  if (limited) return limited;
  const body = (await readJson(req)) as CreateApprovalInput | null;
  if (!body) return error("invalid json", 400);
  // A System registered with an explicit "May request" list is held to it.
  const system = systemForKey(auth.apiKeyId);
  const allowedKinds = system ? (JSON.parse(system.kinds || "[]") as string[]) : [];
  if (
    allowedKinds.length &&
    typeof body.kind === "string" &&
    !allowedKinds.includes(body.kind.trim())
  ) {
    return error(`this system may not request ${body.kind.trim()}`, 403);
  }
  const result = createApproval(auth.orgId, body, { apiKeyId: auth.apiKeyId });
  if ("error" in result) return error(result.error, result.status);
  touchApiKey(auth.keyId);
  void notifySlack(result.approval); // no-op unless the request carries Slack identifiers
  if (result.approval.auto_approved) {
    void deliverCallback(result.approval);
  } else {
    void notifyPush(result.approval);
  }
  return json(result.approval, 201);
}

/**
 * Public, unauthenticated: the site's "Join the waitlist" form. Rate limited
 * per client address (behind Coolify's proxy that is X-Forwarded-For) so a
 * script cannot fill the table; the body itself is capped in joinWaitlist.
 */
async function waitlist(req: Request): Promise<Response> {
  const limited = rateLimitOrError(
    "waitlist:join",
    clientIp(req),
    config.waitlistRateLimit,
    config.waitlistRateWindowMs,
  );
  if (limited) return limited;
  const body = (await readJson(req)) as Record<string, unknown> | null;
  if (!body) return error("invalid json", 400);
  const result = joinWaitlist(body);
  if ("error" in result) return error(result.error, result.status);
  if (result.created) void notifyWaitlist(result.entry);
  return json({ ok: true }, result.created ? 201 : 200);
}

async function readOne(req: Request, approvalId: string): Promise<Response> {
  const key = requireApiKey(req);
  const session = requireSession(req);
  const orgId = key?.orgId ?? session?.user.org_id;
  if (!orgId) return error("unauthorized", 401);
  const approval = getApproval(orgId, approvalId);
  if (!approval) return error("not found", 404);
  return json(approval);
}

async function me(req: Request): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  const org = db.query(`SELECT id, name FROM orgs WHERE id = ?`).get(session.user.org_id) as
    | { id: string; name: string }
    | undefined;
  const device = db
    .query(`SELECT push_token, push_enabled FROM devices WHERE id = ?`)
    .get(session.deviceId) as { push_token: string | null; push_enabled: number } | undefined;
  return json({
    user: {
      id: session.user.id,
      org_id: session.user.org_id,
      email: session.user.email,
      name: session.user.name ?? "",
      role: session.user.role ?? "approver",
    },
    org: org ?? null,
    device: {
      id: session.deviceId,
      push_enabled: device ? device.push_enabled === 1 : true,
      push_registered: Boolean(device?.push_token),
    },
  });
}

async function inbox(req: Request): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  return json({ approvals: inboxFor(session.user) });
}

async function activity(req: Request): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  return json({ items: activityFor(session.user) });
}

/** Revoke this device's session and stop pushing to it. Idempotent. */
async function signOut(req: Request): Promise<Response> {
  const session = requireSession(req);
  if (!session) return json({ ok: true });
  db.query(`DELETE FROM sessions WHERE id = ?`).run(session.sessionId);
  db.query(`UPDATE devices SET push_token = NULL WHERE id = ?`).run(session.deviceId);
  return json({ ok: true });
}

async function challengeApproval(req: Request, approvalId: string): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  const result = createChallenge(session.user, approvalId);
  if ("error" in result) return error(result.error, result.status);
  return json(result);
}

async function decideApproval(req: Request, approvalId: string): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  const body = (await readJson(req)) as {
    decision?: DecisionValue;
    nonce?: string;
  } | null;
  if (body?.decision !== "approved" && body?.decision !== "rejected") {
    return error("decision must be approved or rejected", 400);
  }
  if (!body.nonce || !consumeChallenge(session.user.id, approvalId, body.nonce)) {
    return error("biometric challenge missing or expired", 403);
  }
  const result = applyDecision(session.user, approvalId, body.decision);
  if ("error" in result) return error(result.error, result.status);
  void updateSlackMessage(result.approval); // no-op unless this request has a Slack message
  if (result.becameTerminal) {
    void deliverCallback(result.approval);
  } else {
    // Still pending (for example 1 of 2): tell the remaining approvers.
    void notifyPush(result.approval);
  }
  return json(result.approval);
}

async function cancelApprovalRoute(req: Request, approvalId: string): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  const result = cancelApproval(session.user.org_id, approvalId, session.user.id);
  if ("error" in result) return error(result.error, result.status);
  void updateSlackMessage(result.approval);
  void deliverCallback(result.approval);
  return json(result.approval);
}

async function claimInvite(req: Request): Promise<Response> {
  const body = (await readJson(req)) as {
    email?: string;
    invite_token?: string;
    push_token?: string;
  } | null;
  const email = body?.email?.trim().toLowerCase();
  if (!email || !body?.invite_token) return error("email and invite_token required", 400);

  const invite = db
    .query(
      `SELECT id, org_id, email, expires_at, claimed_at FROM invites
       WHERE email = ? AND token_hash = ?
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(email, sha256Hex(body.invite_token)) as
    | {
        id: string;
        org_id: string;
        email: string;
        expires_at: string;
        claimed_at: string | null;
      }
    | undefined;

  if (!invite || invite.email !== email) return error("invalid invite", 401);
  if (invite.expires_at < nowIso()) return error("invite expired", 401);

  const user = db
    .query(
      `SELECT id, org_id, email, name, role, created_at FROM users WHERE org_id = ? AND email = ?`,
    )
    .get(invite.org_id, email) as UserRow | undefined;
  if (!user) return error("user not found", 404);

  return json(issueSession(user, body.push_token));
}

async function requestOtp(req: Request): Promise<Response> {
  const limited = rateLimitOrError(
    "auth:otp-request",
    clientIp(req),
    config.authRateLimit,
    config.authRateWindowMs,
  );
  if (limited) return limited;
  const body = (await readJson(req)) as {
    email?: string;
    org_id?: string;
    org_name?: string;
  } | null;
  const email = body?.email?.trim().toLowerCase();
  if (!email) return error("email is required", 400);

  if (body?.org_name?.trim()) {
    const result = await requestSignup(email, body.org_name);
    if ("error" in result) return error(result.error, result.status);
    return json(result);
  }

  if (body?.org_id) {
    const result = await requestOtpLogin(email, body.org_id);
    if ("error" in result) return error(result.error, result.status);
    return json(result);
  }

  const users = findUsersByEmail(email);
  if (users.length === 0) return json({ ok: true, can_signup: true });

  const orgs = users.map((user) => {
    const org = db.query(`SELECT id, name FROM orgs WHERE id = ?`).get(user.org_id) as {
      id: string;
      name: string;
    };
    return { id: org.id, name: org.name };
  });
  return json({ ok: true, orgs, can_signup: true });
}

async function verifyOtp(req: Request): Promise<Response> {
  const limited = rateLimitOrError(
    "auth:otp-verify",
    clientIp(req),
    config.authRateLimit,
    config.authRateWindowMs,
  );
  if (limited) return limited;
  const body = (await readJson(req)) as {
    email?: string;
    code?: string;
    org_id?: string;
    push_token?: string;
  } | null;
  const email = body?.email?.trim().toLowerCase();
  if (!email || !body?.code) return error("email and code required", 400);

  const otp = db
    .query(
      `SELECT id, org_id, expires_at FROM otps
       WHERE email = ? AND code_hash = ? AND (? IS NULL OR org_id = ?)
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(email, sha256Hex(body.code), body.org_id ?? null, body.org_id ?? null) as
    | { id: string; org_id: string; expires_at: string }
    | undefined;
  if (!otp || otp.expires_at < nowIso()) return error("invalid code", 401);
  db.query(`DELETE FROM otps WHERE id = ?`).run(otp.id);

  const existing = db
    .query(
      `SELECT id, org_id, email, name, role, created_at FROM users WHERE org_id = ? AND email = ?`,
    )
    .get(otp.org_id, email) as UserRow | undefined;
  if (existing) return json(issueSession(existing, body.push_token));

  if (otp.org_id !== SIGNUP_OTP_ORG) return error("user not found", 404);
  const orgName = takeSignup(email);
  if (!orgName) return error("user not found", 404);
  const created = completeSignup(email, orgName);
  return json({
    ...issueSession(created.user, body.push_token),
    api_key: created.apiKey,
  });
}

async function verifyMagic(req: Request): Promise<Response> {
  const limited = rateLimitOrError(
    "auth:magic",
    clientIp(req),
    config.authRateLimit,
    config.authRateWindowMs,
  );
  if (limited) return limited;
  const body = (await readJson(req)) as {
    token?: string;
    push_token?: string;
  } | null;
  const token = body?.token?.trim();
  if (!token) return error("token is required", 400);
  const user = claimMagicLink(token);
  if (!user) return error("invalid or expired link", 401);
  return json(issueSession(user, body?.push_token));
}

/**
 * Sign in with Google: `credential` is the ID token Google Identity
 * Services hands the dashboard after the user picks an account. We verify
 * it ourselves (see ./google.ts) rather than trusting the client — Google
 * already proved the email, so this replaces the OTP request+verify pair
 * with one round trip. `org_id`/`org_name` disambiguate exactly like
 * `/v1/auth/otp/request` does when an email spans multiple orgs or has none.
 */
async function verifyGoogle(req: Request): Promise<Response> {
  const limited = rateLimitOrError(
    "auth:google",
    clientIp(req),
    config.authRateLimit,
    config.authRateWindowMs,
  );
  if (limited) return limited;
  const body = (await readJson(req)) as {
    credential?: string;
    org_id?: string;
    org_name?: string;
    push_token?: string;
  } | null;
  const credential = body?.credential?.trim();
  if (!credential) return error("credential is required", 400);

  const identity = await verifyGoogleIdToken(credential);
  if (!identity) return error("invalid Google credential", 401);
  const email = identity.email;

  if (body?.org_name?.trim()) {
    const created = completeSignup(email, body.org_name, identity.name);
    return json({
      ...issueSession(created.user, body.push_token),
      api_key: created.apiKey,
    });
  }

  if (body?.org_id) {
    const user = db
      .query(
        `SELECT id, org_id, email, name, role, created_at FROM users WHERE org_id = ? AND email = ?`,
      )
      .get(body.org_id, email) as UserRow | undefined;
    if (!user) return error("user not found", 404);
    return json(issueSession(user, body.push_token));
  }

  const users = findUsersByEmail(email);
  if (users.length === 0) return json({ ok: true, can_signup: true });
  if (users.length > 1) {
    const orgs = users.map((user) => {
      const org = db.query(`SELECT id, name FROM orgs WHERE id = ?`).get(user.org_id) as {
        id: string;
        name: string;
      };
      return { id: org.id, name: org.name };
    });
    return json({ ok: true, orgs });
  }
  return json(issueSession(users[0]!, body?.push_token));
}

/**
 * Register or update this device. `push_token` stores the Expo token;
 * `push_enabled: false` mutes pushes without forgetting the token so the
 * Settings toggle can flip back on without asking the OS again.
 */
async function registerDevice(req: Request): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  const body = (await readJson(req)) as {
    push_token?: string | null;
    push_enabled?: boolean;
    /** Optional human label ("iPhone 16 Pro") shown in the console. */
    name?: string;
  } | null;
  if (typeof body?.name === "string") {
    db.query(`UPDATE devices SET name = ? WHERE id = ?`).run(
      body.name.trim().slice(0, 80),
      session.deviceId,
    );
  }
  if (body && "push_token" in body) {
    db.query(`UPDATE devices SET push_token = ? WHERE id = ?`).run(
      body.push_token ?? null,
      session.deviceId,
    );
  }
  if (typeof body?.push_enabled === "boolean") {
    db.query(`UPDATE devices SET push_enabled = ? WHERE id = ?`).run(
      body.push_enabled ? 1 : 0,
      session.deviceId,
    );
  }
  const device = db
    .query(`SELECT push_token, push_enabled FROM devices WHERE id = ?`)
    .get(session.deviceId) as { push_token: string | null; push_enabled: number } | undefined;
  return json({
    ok: true,
    push_enabled: device ? device.push_enabled === 1 : true,
    push_registered: Boolean(device?.push_token),
  });
}
