import { isUserRole, type UserRole } from "@quirna/shared";
import { config } from "./config";
import { type ApiKeyRow, db, type SessionRow, type SystemKeyRow, type UserRow } from "./db";
import { MOBILE_PLATFORM } from "./devices";
import { id, nowIso, randomToken, sha256Hex } from "./ids";
import { log } from "./log";
import { claimOwnershipIfUnowned, orgsForEmail } from "./orgs";

/** A system may hold this many active keys at once, so a rotate can overlap
 * with the key it replaces instead of cutting over instantly. */
export const MAX_ACTIVE_KEYS_PER_SYSTEM = 2;

/**
 * How long a session survives. For the phone the window slides — every
 * authenticated request renews it — so a phone in regular use is never asked
 * for the emailed OTP again, which is what product-shape.md promises ("OTP is
 * not asked again until they sign out"), while a phone nobody has opened in a
 * month falls out on its own. It used to be 30 days from the login for
 * everyone, which meant every approver re-onboarded a month after signing in.
 */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** The shortest gap between two renewals of the same session. */
export const SESSION_TOUCH_MS = 60 * 60 * 1000;

export type AuthedOrg = { orgId: string; apiKeyId: string; keyId: string };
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
  const token = config.adminToken;
  if (!token) return false;
  return bearer(req) === token;
}

export function requireApiKey(req: Request): AuthedOrg | null {
  const token = bearer(req);
  if (!token) return null;
  const row = db
    .query(
      `SELECT a.id AS system_id, a.org_id, sk.id AS key_id
       FROM system_keys sk
       INNER JOIN api_keys a ON a.id = sk.system_id
       INNER JOIN orgs o ON o.id = a.org_id
       WHERE sk.token_hash = ? AND sk.status = 'active'`,
    )
    .get(sha256Hex(token)) as { system_id: string; org_id: string; key_id: string } | undefined;
  if (!row) return null;
  return { orgId: row.org_id, apiKeyId: row.system_id, keyId: row.key_id };
}

export function requireSession(req: Request): AuthedUser | null {
  const token = bearer(req);
  if (!token) return null;
  const row = db
    .query(
      `SELECT s.id, s.user_id, s.device_id, s.token_hash, s.created_at, s.expires_at,
              s.last_used_at, COALESCE(d.platform, '') AS platform
       FROM sessions s LEFT JOIN devices d ON d.id = s.device_id
       WHERE s.token_hash = ?`,
    )
    .get(sha256Hex(token)) as (SessionRow & { platform: string }) | undefined;
  if (!row || row.expires_at < nowIso()) return null;
  const user = db
    .query(`SELECT id, org_id, email, name, role, created_at FROM users WHERE id = ?`)
    .get(row.user_id) as UserRow | undefined;
  if (!user) return null;
  // Only an approval device's session slides. The Console keeps its token in
  // `localStorage`, where a session that renews itself for as long as someone
  // keeps visiting is a token on a browser profile that never dies; the phone
  // is the device this product asks people to trust, and it is behind a
  // passcode.
  if (row.platform === MOBILE_PLATFORM) touchSession(row);
  return { user, deviceId: row.device_id, sessionId: row.id };
}

/**
 * Slide the session's window forward, at most once per SESSION_TOUCH_MS. The
 * phone polls the inbox every 4 seconds; renewing on each poll would be one
 * write per approver per 4 seconds for nothing — an hour's resolution keeps
 * the window open and is enough to tell a live device from an abandoned one.
 */
function touchSession(row: SessionRow, now: Date = new Date()): void {
  const last = Date.parse(row.last_used_at || row.created_at);
  if (Number.isFinite(last) && now.getTime() - last < SESSION_TOUCH_MS) return;
  db.query(`UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE id = ?`).run(
    now.toISOString(),
    new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
    row.id,
  );
}

export type SystemInput = {
  identifier?: string;
  environment?: string;
  /** Kinds this system may request; empty = any. */
  kinds?: string[];
};

function newToken(): string {
  return `ck_${randomToken(24)}`;
}

/**
 * A System is an API key with a face: name, identifier, environment and the
 * kinds it may request. The secret is returned once and stored hashed.
 */
export function mintApiKey(orgId: string, name: string, system: SystemInput = {}): string {
  return mintSystem(orgId, name, system).token;
}

export function mintSystem(
  orgId: string,
  name: string,
  system: SystemInput = {},
): { id: string; token: string } {
  const systemId = id("key");
  // token_hash is legacy: the credential itself now lives in system_keys, but
  // the column predates addColumn's DEFAULT '' and is still NOT NULL here.
  db.query(
    `INSERT INTO api_keys (id, org_id, name, token_hash, identifier, environment, kinds, created_at)
     VALUES (?, ?, ?, '', ?, ?, ?, ?)`,
  ).run(
    systemId,
    orgId,
    name,
    (system.identifier ?? "").trim(),
    (system.environment ?? "").trim(),
    JSON.stringify(normalizeKinds(system.kinds)),
    nowIso(),
  );
  const token = insertSystemKey(systemId);
  return { id: systemId, token };
}

function insertSystemKey(systemId: string): string {
  const token = newToken();
  db.query(
    `INSERT INTO system_keys (id, system_id, token_hash, token_prefix, status, created_at)
     VALUES (?, ?, ?, ?, 'active', ?)`,
  ).run(id("skey"), systemId, sha256Hex(token), token.slice(0, 12), nowIso());
  return token;
}

export function normalizeKinds(kinds: unknown): string[] {
  if (!Array.isArray(kinds)) return [];
  return [...new Set(kinds.map((k) => String(k).trim()).filter(Boolean))].slice(0, 50);
}

/**
 * Mint an additional active key for the system, so the previous one keeps
 * working until it's explicitly deprecated. A system holds at most
 * MAX_ACTIVE_KEYS_PER_SYSTEM active keys at once — deprecate one first to
 * rotate again past that.
 */
export function rotateSystem(
  orgId: string,
  systemId: string,
): { token: string } | { error: string; status: number } | null {
  const exists = db
    .query(`SELECT id FROM api_keys WHERE id = ? AND org_id = ?`)
    .get(systemId, orgId);
  if (!exists) return null;
  const active = db
    .query(`SELECT COUNT(*) AS n FROM system_keys WHERE system_id = ? AND status = 'active'`)
    .get(systemId) as { n: number };
  if (active.n >= MAX_ACTIVE_KEYS_PER_SYSTEM) {
    return {
      error: `this system already has ${MAX_ACTIVE_KEYS_PER_SYSTEM} active keys; deprecate one before rotating again`,
      status: 409,
    };
  }
  return { token: insertSystemKey(systemId) };
}

/** Deprecate one of a system's active keys. Idempotent, and deliberately
 * allowed even when it's the system's only active key — that's the caller
 * choosing to cut the system off, same as today's instant rotate did. */
export function deprecateSystemKey(
  orgId: string,
  systemId: string,
  keyId: string,
): { ok: true } | { error: string; status: number } {
  const system = db
    .query(`SELECT id FROM api_keys WHERE id = ? AND org_id = ?`)
    .get(systemId, orgId);
  if (!system) return { error: "not found", status: 404 };
  const key = db
    .query(`SELECT id, status FROM system_keys WHERE id = ? AND system_id = ?`)
    .get(keyId, systemId) as { id: string; status: string } | undefined;
  if (!key) return { error: "not found", status: 404 };
  if (key.status === "active") {
    db.query(`UPDATE system_keys SET status = 'deprecated', deprecated_at = ? WHERE id = ?`).run(
      nowIso(),
      keyId,
    );
  }
  return { ok: true };
}

/** Permanently remove one of a system's deprecated keys, to clear it out of
 * the list. Refuses to delete an active key — deprecate it first. */
export function deleteSystemKey(
  orgId: string,
  systemId: string,
  keyId: string,
): { ok: true } | { error: string; status: number } {
  const system = db
    .query(`SELECT id FROM api_keys WHERE id = ? AND org_id = ?`)
    .get(systemId, orgId);
  if (!system) return { error: "not found", status: 404 };
  const key = db
    .query(`SELECT id, status FROM system_keys WHERE id = ? AND system_id = ?`)
    .get(keyId, systemId) as { id: string; status: string } | undefined;
  if (!key) return { error: "not found", status: 404 };
  if (key.status === "active") {
    return { error: "deprecate this key before deleting it", status: 409 };
  }
  db.query(`DELETE FROM system_keys WHERE id = ?`).run(keyId);
  return { ok: true };
}

export function updateSystem(
  orgId: string,
  keyId: string,
  patch: { name?: string } & SystemInput,
): { ok: true } | { error: string; status: number } {
  const row = db
    .query(
      `SELECT id, name, identifier, environment, kinds FROM api_keys WHERE id = ? AND org_id = ?`,
    )
    .get(keyId, orgId) as
    | Pick<ApiKeyRow, "id" | "name" | "identifier" | "environment" | "kinds">
    | undefined;
  if (!row) return { error: "not found", status: 404 };
  const name = patch.name !== undefined ? patch.name.trim() : row.name;
  if (!name) return { error: "name is required", status: 400 };
  db.query(
    `UPDATE api_keys SET name = ?, identifier = ?, environment = ?, kinds = ? WHERE id = ?`,
  ).run(
    name,
    patch.identifier !== undefined ? patch.identifier.trim() : row.identifier,
    patch.environment !== undefined ? patch.environment.trim() : row.environment,
    patch.kinds !== undefined ? JSON.stringify(normalizeKinds(patch.kinds)) : row.kinds,
    keyId,
  );
  return { ok: true };
}

export function deleteSystem(
  orgId: string,
  keyId: string,
): { ok: true } | { error: string; status: number } {
  const row = db.query(`SELECT id FROM api_keys WHERE id = ? AND org_id = ?`).get(keyId, orgId);
  if (!row) return { error: "not found", status: 404 };
  db.query(`DELETE FROM system_keys WHERE system_id = ?`).run(keyId);
  db.query(`DELETE FROM api_keys WHERE id = ?`).run(keyId);
  return { ok: true };
}

export function systemForKey(systemId: string): ApiKeyRow | undefined {
  return db
    .query(
      `SELECT id, org_id, name, identifier, environment, kinds, created_at
       FROM api_keys WHERE id = ?`,
    )
    .get(systemId) as ApiKeyRow | undefined;
}

export function touchApiKey(keyId: string): void {
  db.query(`UPDATE system_keys SET last_used_at = ? WHERE id = ?`).run(nowIso(), keyId);
}

export function listSystemKeys(systemId: string): SystemKeyRow[] {
  return db
    .query(`SELECT * FROM system_keys WHERE system_id = ? ORDER BY created_at ASC`)
    .all(systemId) as SystemKeyRow[];
}

export function listApiKeys(orgId: string): {
  id: string;
  name: string;
  token_prefix: string;
  created_at: string;
}[] {
  return db
    .query(
      `SELECT a.id AS id, a.name AS name, a.created_at AS created_at,
              COALESCE(
                (SELECT sk.token_prefix FROM system_keys sk
                 WHERE sk.system_id = a.id AND sk.status = 'active'
                 ORDER BY sk.created_at DESC LIMIT 1),
                ''
              ) AS token_prefix
       FROM api_keys a WHERE a.org_id = ? ORDER BY a.created_at DESC`,
    )
    .all(orgId) as {
    id: string;
    name: string;
    token_prefix: string;
    created_at: string;
  }[];
}

export function nameFromEmail(email: string): string {
  const local = email.split("@")[0] ?? email;
  return local
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim();
}

export function createInvite(
  orgId: string,
  email: string,
  options: { name?: string; role?: UserRole } = {},
): {
  userId: string;
  inviteToken: string;
} {
  const normalized = email.trim().toLowerCase();
  let user = db
    .query(`SELECT id FROM users WHERE org_id = ? AND email = ?`)
    .get(orgId, normalized) as { id: string } | undefined;
  if (!user) {
    const userId = id("usr");
    const existingAdmins = db
      .query(`SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND role = 'admin'`)
      .get(orgId) as { n: number };
    const role: UserRole =
      options.role && isUserRole(options.role)
        ? options.role
        : existingAdmins.n === 0
          ? "admin"
          : "approver";
    const name = options.name?.trim() || nameFromEmail(normalized);
    db.query(
      `INSERT INTO users (id, org_id, email, name, role, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(userId, orgId, normalized, name, role, nowIso());
    if (role === "admin") claimOwnershipIfUnowned(orgId, userId);
    user = { id: userId };
  } else if (options.name || options.role) {
    db.query(
      `UPDATE users SET
         name = CASE WHEN ? != '' THEN ? ELSE name END,
         role = CASE WHEN ? != '' THEN ? ELSE role END
       WHERE id = ?`,
    ).run(
      options.name?.trim() ?? "",
      options.name?.trim() ?? "",
      options.role ?? "",
      options.role ?? "",
      user.id,
    );
  }
  const inviteToken = randomToken(18);
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.query(
    `INSERT INTO invites (id, org_id, email, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id("inv"), orgId, normalized, sha256Hex(inviteToken), expires, nowIso());
  return { userId: user.id, inviteToken };
}

export function issueSession(
  user: UserRow,
  pushToken?: string | null,
): { token: string; user: UserRow; device_id: string } {
  const deviceId = id("dev");
  db.query(`INSERT INTO devices (id, user_id, push_token, created_at) VALUES (?, ?, ?, ?)`).run(
    deviceId,
    user.id,
    pushToken ?? null,
    nowIso(),
  );
  db.query(
    `UPDATE invites SET claimed_at = ? WHERE org_id = ? AND email = ? AND claimed_at IS NULL`,
  ).run(nowIso(), user.org_id, user.email);
  return {
    token: createSession(user.id, deviceId),
    user,
    device_id: deviceId,
  };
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

export async function deliverOtp(
  orgId: string,
  email: string,
): Promise<{ mailed: boolean; dev_otp?: string }> {
  const code = issueOtp(orgId, email);
  if (config.printOtp) {
    log.info("dev.otp", { email, org_id: orgId, code });
    return { mailed: false, dev_otp: code };
  }
  try {
    const { sendOtpEmail } = await import("./mail");
    await sendOtpEmail({ to: email, code });
    return { mailed: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "failed to send otp";
    throw Object.assign(new Error(message), { status: 503 });
  }
}

export async function deliverEnrollLink(
  userId: string,
  email: string,
): Promise<{ mailed: boolean; link?: string }> {
  const token = randomToken(24);
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.query(`DELETE FROM magic_links WHERE user_id = ?`).run(userId);
  db.query(
    `INSERT INTO magic_links (id, user_id, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(id("mag"), userId, sha256Hex(token), expires, nowIso());
  const link = `${config.appScheme}://login?token=${encodeURIComponent(token)}`;
  if (config.isDev) {
    log.info("dev.enroll_link", { email, link });
    return { mailed: false, link };
  }
  try {
    const { sendEnrollEmail } = await import("./mail");
    await sendEnrollEmail({ to: email, link });
    return { mailed: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "failed to send email";
    throw Object.assign(new Error(message), { status: 503 });
  }
}

export function claimMagicLink(token: string): UserRow | null {
  const normalized = token.trim();
  if (!normalized) return null;
  const row = db
    .query(`SELECT user_id, expires_at FROM magic_links WHERE token_hash = ?`)
    .get(sha256Hex(normalized)) as { user_id: string; expires_at: string } | undefined;
  if (!row || row.expires_at < nowIso()) return null;
  db.query(`DELETE FROM magic_links WHERE token_hash = ?`).run(sha256Hex(normalized));
  return (
    (db
      .query(`SELECT id, org_id, email, name, role, created_at FROM users WHERE id = ?`)
      .get(row.user_id) as UserRow | undefined) ?? null
  );
}

export function findUsersByEmail(email: string): UserRow[] {
  return db
    .query(
      `SELECT id, org_id, email, name, role, created_at FROM users WHERE email = ? ORDER BY created_at ASC`,
    )
    .all(email) as UserRow[];
}

export async function requestOtpLogin(
  email: string,
  orgId?: string,
): Promise<
  | { ok: true; code_sent: true; mailed?: boolean; dev_otp?: string }
  | { ok: true; orgs: { id: string; name: string }[] }
  | { ok: true; can_signup: true }
  | { ok: true; code_sent?: false }
  | { error: string; status: number }
> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return { error: "email is required", status: 400 };

  const users = findUsersByEmail(normalized);
  if (users.length === 0) {
    return { ok: true, can_signup: true };
  }

  if (users.length > 1 && !orgId) {
    return { ok: true, orgs: orgsForEmail(normalized) };
  }

  const user = orgId ? users.find((row) => row.org_id === orgId) : users[0];
  if (!user) {
    if (users.length > 1) return { ok: true, orgs: orgsForEmail(normalized) };
    return { ok: true };
  }

  try {
    const delivered = await deliverOtp(user.org_id, normalized);
    return { ok: true, code_sent: true, ...delivered };
  } catch (err) {
    const status = (err as { status?: number }).status ?? 503;
    const message = err instanceof Error ? err.message : "failed to send otp";
    return { error: message, status };
  }
}

export function createSession(userId: string, deviceId: string): string {
  const token = randomToken(32);
  const now = nowIso();
  const expires = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.query(
    `INSERT INTO sessions (id, user_id, device_id, token_hash, created_at, expires_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id("ses"), userId, deviceId, sha256Hex(token), now, expires, now);
  return token;
}

/** The User with this email in one Organization, if any. */
export function findUser(orgId: string, email: string): UserRow | undefined {
  return db
    .query(
      `SELECT id, org_id, email, name, role, created_at FROM users WHERE org_id = ? AND email = ?`,
    )
    .get(orgId, email) as UserRow | undefined;
}

export type InviteRow = {
  id: string;
  org_id: string;
  email: string;
  expires_at: string;
  claimed_at: string | null;
};

/** Most recent invite matching this email + raw token (legacy CLI/mobile claim path). */
export function findInvite(email: string, inviteToken: string): InviteRow | undefined {
  return db
    .query(
      `SELECT id, org_id, email, expires_at, claimed_at FROM invites
       WHERE email = ? AND token_hash = ?
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(email, sha256Hex(inviteToken)) as InviteRow | undefined;
}

/**
 * Find the newest OTP for this email/code (optionally pinned to an org) and
 * burn it. Returns the org the code was issued for — `SIGNUP_OTP_ORG` for a
 * pending organization signup — or null when there is no live match.
 */
export function consumeOtp(email: string, code: string, orgId?: string): { org_id: string } | null {
  const otp = db
    .query(
      `SELECT id, org_id, expires_at FROM otps
       WHERE email = ? AND code_hash = ? AND (? IS NULL OR org_id = ?)
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(email, sha256Hex(code), orgId ?? null, orgId ?? null) as
    | { id: string; org_id: string; expires_at: string }
    | undefined;
  if (!otp || otp.expires_at < nowIso()) return null;
  db.query(`DELETE FROM otps WHERE id = ?`).run(otp.id);
  return { org_id: otp.org_id };
}

/** Revoke a session and stop pushing to its device. Idempotent. */
export function revokeSession(sessionId: string, deviceId: string): void {
  db.query(`DELETE FROM sessions WHERE id = ?`).run(sessionId);
  db.query(`UPDATE devices SET push_token = NULL WHERE id = ?`).run(deviceId);
}
