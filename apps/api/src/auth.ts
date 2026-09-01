import { db, type SessionRow, type UserRow } from "./db";
import { id, nowIso, randomToken, sha256Hex } from "./ids";

export type AuthedOrg = { orgId: string; apiKeyId: string };
export type AuthedUser = {
  user: UserRow;
  deviceId: string;
  sessionId: string;
};

function bearer(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim() || null;
}

export function requireAdmin(req: Request): boolean {
  const token = process.env.CHECKPOINT_ADMIN_TOKEN;
  if (!token) return false;
  return bearer(req) === token;
}

export function requireApiKey(req: Request): AuthedOrg | null {
  const token = bearer(req);
  if (!token) return null;
  const row = db
    .query(
      `SELECT k.id, k.org_id
       FROM api_keys k
       INNER JOIN orgs o ON o.id = k.org_id
       WHERE k.token_hash = ?`,
    )
    .get(sha256Hex(token)) as { id: string; org_id: string } | undefined;
  if (!row) return null;
  return { orgId: row.org_id, apiKeyId: row.id };
}

export function requireSession(req: Request): AuthedUser | null {
  const token = bearer(req);
  if (!token) return null;
  const row = db
    .query(
      `SELECT id, user_id, device_id, token_hash, expires_at FROM sessions WHERE token_hash = ?`,
    )
    .get(sha256Hex(token)) as SessionRow | undefined;
  if (!row || row.expires_at < nowIso()) return null;
  const user = db
    .query(`SELECT id, org_id, email, created_at FROM users WHERE id = ?`)
    .get(row.user_id) as UserRow | undefined;
  if (!user) return null;
  return { user, deviceId: row.device_id, sessionId: row.id };
}

export function mintApiKey(orgId: string, name: string): string {
  const token = `ck_${randomToken(24)}`;
  db.query(
    `INSERT INTO api_keys (id, org_id, name, token_hash, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(id("key"), orgId, name, sha256Hex(token), nowIso());
  return token;
}

export function createInvite(orgId: string, email: string): {
  userId: string;
  inviteToken: string;
} {
  const normalized = email.trim().toLowerCase();
  let user = db
    .query(`SELECT id FROM users WHERE org_id = ? AND email = ?`)
    .get(orgId, normalized) as { id: string } | undefined;
  if (!user) {
    const userId = id("usr");
    db.query(
      `INSERT INTO users (id, org_id, email, created_at) VALUES (?, ?, ?, ?)`,
    ).run(userId, orgId, normalized, nowIso());
    user = { id: userId };
  }
  const inviteToken =
    process.env.BUN_TEST === "1"
      ? randomToken(18)
      : (process.env.CHECKPOINT_DEV_INVITE ??
        (process.env.CHECKPOINT_DEV_OTP === "1" ? "1234" : randomToken(18)));
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.query(
    `INSERT INTO invites (id, org_id, email, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id("inv"), orgId, normalized, sha256Hex(inviteToken), expires, nowIso());
  return { userId: user.id, inviteToken };
}

export function issueOtp(orgId: string, email: string): string {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  db.query(
    `INSERT INTO otps (id, email, org_id, code_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id("otp"), email, orgId, sha256Hex(code), expires, nowIso());
  return code;
}

export function createSession(
  userId: string,
  deviceId: string,
): string {
  const token = randomToken(32);
  const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  db.query(
    `INSERT INTO sessions (id, user_id, device_id, token_hash, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id("ses"), userId, deviceId, sha256Hex(token), nowIso(), expires);
  return token;
}
