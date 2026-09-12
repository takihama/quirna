import {
  claimMagicLink,
  consumeOtp,
  findInvite,
  findUser,
  findUsersByEmail,
  issueSession,
  requestOtpLogin,
  requireSession,
  revokeSession,
} from "../auth";
import { config } from "../config";
import { type DevicePatch, deviceState, updateDevice } from "../devices";
import { verifyGoogleIdToken } from "../google";
import { clientIp, error, json, readJson } from "../http/respond";
import type { Router } from "../http/router";
import { nowIso } from "../ids";
import { getOrg, orgsForEmail } from "../orgs";
import { rateLimitOrError } from "../rate-limit";
import { completeSignup, requestSignup, SIGNUP_OTP_ORG, takeSignup } from "../signup";

/**
 * Human sign-in (console and phone) and the signed-in User's own record.
 * Every unauthenticated entry point shares one per-IP rate limit: they are
 * all the same shape of risk (spamming mail sends or guessing codes).
 */
export function registerAuthRoutes(router: Router): void {
  router.post("/v1/auth/invite/claim", ({ req }) => claimInvite(req));
  router.post("/v1/auth/otp/request", ({ req }) => requestOtp(req));
  router.post("/v1/auth/otp", ({ req }) => verifyOtp(req));
  router.post("/v1/auth/magic", ({ req }) => verifyMagic(req));
  router.post("/v1/auth/google", ({ req }) => verifyGoogle(req));
  router.post("/v1/auth/signout", ({ req }) => signOut(req));
  router.get("/v1/me", ({ req }) => me(req));
  router.post("/v1/devices", ({ req }) => registerDevice(req));
}

function authRateLimit(bucket: string, req: Request): Response | null {
  return rateLimitOrError(bucket, clientIp(req), config.authRateLimit, config.authRateWindowMs);
}

async function me(req: Request): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  return json({
    user: {
      id: session.user.id,
      org_id: session.user.org_id,
      email: session.user.email,
      name: session.user.name ?? "",
      role: session.user.role ?? "approver",
    },
    org: getOrg(session.user.org_id),
    device: { id: session.deviceId, ...deviceState(session.deviceId) },
  });
}

/** Revoke this device's session and stop pushing to it. Idempotent. */
async function signOut(req: Request): Promise<Response> {
  const session = requireSession(req);
  if (session) revokeSession(session.sessionId, session.deviceId);
  return json({ ok: true });
}

async function claimInvite(req: Request): Promise<Response> {
  const body = (await readJson(req)) as {
    email?: string;
    invite_token?: string;
    push_token?: string;
  } | null;
  const email = body?.email?.trim().toLowerCase();
  if (!email || !body?.invite_token) return error("email and invite_token required", 400);

  const invite = findInvite(email, body.invite_token);
  if (!invite || invite.email !== email) return error("invalid invite", 401);
  if (invite.expires_at < nowIso()) return error("invite expired", 401);

  const user = findUser(invite.org_id, email);
  if (!user) return error("user not found", 404);

  return json(issueSession(user, body.push_token));
}

async function requestOtp(req: Request): Promise<Response> {
  const limited = authRateLimit("auth:otp-request", req);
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

  if (findUsersByEmail(email).length === 0) return json({ ok: true, can_signup: true });
  return json({ ok: true, orgs: orgsForEmail(email), can_signup: true });
}

async function verifyOtp(req: Request): Promise<Response> {
  const limited = authRateLimit("auth:otp-verify", req);
  if (limited) return limited;
  const body = (await readJson(req)) as {
    email?: string;
    code?: string;
    org_id?: string;
    push_token?: string;
  } | null;
  const email = body?.email?.trim().toLowerCase();
  if (!email || !body?.code) return error("email and code required", 400);

  const otp = consumeOtp(email, body.code, body.org_id);
  if (!otp) return error("invalid code", 401);

  const existing = findUser(otp.org_id, email);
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
  const limited = authRateLimit("auth:magic", req);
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
 * it ourselves (see ../google.ts) rather than trusting the client — Google
 * already proved the email, so this replaces the OTP request+verify pair
 * with one round trip. `org_id`/`org_name` disambiguate exactly like
 * `/v1/auth/otp/request` does when an email spans multiple orgs or has none.
 */
async function verifyGoogle(req: Request): Promise<Response> {
  const limited = authRateLimit("auth:google", req);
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
    const user = findUser(body.org_id, email);
    if (!user) return error("user not found", 404);
    return json(issueSession(user, body.push_token));
  }

  const users = findUsersByEmail(email);
  if (users.length === 0) return json({ ok: true, can_signup: true });
  if (users.length > 1) return json({ ok: true, orgs: orgsForEmail(email) });
  return json(issueSession(users[0]!, body?.push_token));
}

/** Register or update this device: push token, mute toggle, display name. */
async function registerDevice(req: Request): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  const body = (await readJson(req)) as DevicePatch | null;
  const state = body ? updateDevice(session.deviceId, body) : deviceState(session.deviceId);
  return json({ ok: true, ...state });
}
