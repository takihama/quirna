import type { CreateApprovalInput, DecisionValue } from "@checkpoint/shared";
import {
  applyDecision,
  consumeChallenge,
  createApproval,
  createChallenge,
  getApproval,
  inboxFor,
} from "./approvals";
import { handleAdmin } from "./admin";
import {
  createSession,
  issueOtp,
  requireApiKey,
  requireSession,
} from "./auth";
import { deliverCallback, notifyPush } from "./callbacks";
import { db, type UserRow } from "./db";
import { error, json, readJson } from "./http";
import { id, nowIso, sha256Hex } from "./ids";
import { jwks } from "./keys";

export async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);

  if (req.method === "GET" && url.pathname === "/health") {
    return json({ ok: true });
  }

  if (req.method === "GET" && url.pathname === "/v1/.well-known/jwks.json") {
    return json(await jwks());
  }

  const admin = handleAdmin(req, url);
  if (admin) return admin;

  if (req.method === "POST" && url.pathname === "/v1/auth/invite/claim") {
    return claimInvite(req);
  }
  if (req.method === "POST" && url.pathname === "/v1/auth/otp") {
    return verifyOtp(req);
  }
  if (req.method === "POST" && url.pathname === "/v1/devices") {
    return registerDevice(req);
  }

  if (req.method === "POST" && url.pathname === "/v1/approvals") {
    return create(req);
  }
  if (req.method === "GET" && url.pathname === "/v1/me") {
    return me(req);
  }
  if (req.method === "GET" && url.pathname === "/v1/approvals") {
    return inbox(req);
  }

  const decide = url.pathname.match(/^\/v1\/approvals\/([^/]+)\/decide$/);
  if (decide && req.method === "POST") {
    return decideApproval(req, decide[1]!);
  }
  const challenge = url.pathname.match(/^\/v1\/approvals\/([^/]+)\/challenge$/);
  if (challenge && req.method === "POST") {
    return challengeApproval(req, challenge[1]!);
  }
  const one = url.pathname.match(/^\/v1\/approvals\/([^/]+)$/);
  if (one && req.method === "GET") {
    return readOne(req, one[1]!);
  }

  return error("not found", 404);
}

async function create(req: Request): Promise<Response> {
  const auth = requireApiKey(req);
  if (!auth) return error("unauthorized", 401);
  const body = (await readJson(req)) as CreateApprovalInput | null;
  if (!body) return error("invalid json", 400);
  const result = createApproval(auth.orgId, body);
  if ("error" in result) return error(result.error, result.status);
  void notifyPush(result.approval);
  return json(result.approval, 201);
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
  const org = db
    .query(`SELECT id, name FROM orgs WHERE id = ?`)
    .get(session.user.org_id) as { id: string; name: string } | undefined;
  return json({ user: session.user, org: org ?? null });
}

async function inbox(req: Request): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  return json({ approvals: inboxFor(session.user) });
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
  if (result.becameTerminal) {
    void deliverCallback(result.approval);
  }
  return json(result.approval);
}

async function claimInvite(req: Request): Promise<Response> {
  const body = (await readJson(req)) as {
    email?: string;
    invite_token?: string;
  } | null;
  const email = body?.email?.trim().toLowerCase();
  if (!email || !body?.invite_token) return error("email and invite_token required", 400);

  const inviteRow = () =>
    db
      .query(
        `SELECT id, org_id, email, expires_at, claimed_at FROM invites
         WHERE email = ? AND token_hash = ?
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(email, sha256Hex(body.invite_token));
  const latestForEmail = () =>
    db
      .query(
        `SELECT id, org_id, email, expires_at, claimed_at FROM invites
         WHERE email = ?
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(email);

  const devInvite =
    process.env.CHECKPOINT_DEV_OTP === "1" && body.invite_token === "1234";
  const invite = (
    devInvite ? latestForEmail() ?? inviteRow() : inviteRow()
  ) as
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

  const code = issueOtp(invite.org_id, email);
  const dev = process.env.CHECKPOINT_DEV_OTP === "1";
  console.log(`[checkpoint] OTP for ${email}: ${code}`);
  return json({ ok: true, ...(dev ? { otp: code } : {}) });
}

async function verifyOtp(req: Request): Promise<Response> {
  const body = (await readJson(req)) as {
    email?: string;
    code?: string;
    push_token?: string;
  } | null;
  const email = body?.email?.trim().toLowerCase();
  if (!email || !body?.code) return error("email and code required", 400);

  const otp = db
    .query(
      `SELECT id, org_id, expires_at FROM otps WHERE email = ? AND code_hash = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .get(email, sha256Hex(body.code)) as
    | { id: string; org_id: string; expires_at: string }
    | undefined;
  if (!otp || otp.expires_at < nowIso()) return error("invalid code", 401);
  db.query(`DELETE FROM otps WHERE id = ?`).run(otp.id);

  const user = db
    .query(`SELECT id, org_id, email, created_at FROM users WHERE org_id = ? AND email = ?`)
    .get(otp.org_id, email) as UserRow | undefined;
  if (!user) return error("user not found", 404);

  const deviceId = id("dev");
  db.query(
    `INSERT INTO devices (id, user_id, push_token, created_at) VALUES (?, ?, ?, ?)`,
  ).run(deviceId, user.id, body.push_token ?? null, nowIso());
  db.query(
    `UPDATE invites SET claimed_at = ? WHERE org_id = ? AND email = ? AND claimed_at IS NULL`,
  ).run(nowIso(), user.org_id, email);

  const token = createSession(user.id, deviceId);
  return json({ token, user, device_id: deviceId });
}

async function registerDevice(req: Request): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  const body = (await readJson(req)) as { push_token?: string } | null;
  db.query(`UPDATE devices SET push_token = ? WHERE id = ?`).run(
    body?.push_token ?? null,
    session.deviceId,
  );
  return json({ ok: true });
}
