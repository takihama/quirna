import { afterEach, expect, test } from "bun:test";
import { createOrg } from "./admin";
import {
  createInvite,
  issueSession,
  requireSession,
  SESSION_TOUCH_MS,
  SESSION_TTL_MS,
} from "./auth";
import { db, type UserRow } from "./db";
import { MOBILE_PLATFORM, updateDevice } from "./devices";
import { resetDb } from "./test-support";

afterEach(resetDb);

/** A signed-in User, on the phone unless told otherwise (a Console login is the "else"). */
function signedIn(platform: string = MOBILE_PLATFORM): { token: string; sessionId: string } {
  const org = createOrg("Northwind");
  const { userId } = createInvite(org.id, "alice@northwind.test");
  const user = db
    .query(`SELECT id, org_id, email, name, role, created_at FROM users WHERE id = ?`)
    .get(userId) as UserRow;
  const session = issueSession(user);
  if (platform === MOBILE_PLATFORM) updateDevice(session.device_id, { platform });
  const row = db.query(`SELECT id FROM sessions WHERE user_id = ?`).get(userId) as { id: string };
  return { token: session.token, sessionId: row.id };
}

function session(sessionId: string): { expires_at: string; last_used_at: string } {
  return db.query(`SELECT expires_at, last_used_at FROM sessions WHERE id = ?`).get(sessionId) as {
    expires_at: string;
    last_used_at: string;
  };
}

function request(token: string): Request {
  return new Request("http://quirna.test/v1/me", {
    headers: { authorization: `Bearer ${token}` },
  });
}

/** Rewrite the session as one last used that long ago — both ends of the window move. */
function openedAgo(sessionId: string, agoMs: number): void {
  const when = Date.now() - agoMs;
  db.query(`UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE id = ?`).run(
    new Date(when).toISOString(),
    new Date(when + SESSION_TTL_MS).toISOString(),
    sessionId,
  );
}

test("a phone in daily use never expires: each use slides the window", () => {
  const { token, sessionId } = signedIn();
  // As if the phone had last been opened over an hour ago.
  openedAgo(sessionId, SESSION_TOUCH_MS + 1000);
  const before = session(sessionId);

  expect(requireSession(request(token))).not.toBeNull();

  const after = session(sessionId);
  expect(after.last_used_at > before.last_used_at).toBe(true);
  expect(after.expires_at > before.expires_at).toBe(true);
  expect(Date.parse(after.expires_at) - Date.parse(after.last_used_at)).toBeCloseTo(
    SESSION_TTL_MS,
    -3,
  );
});

test("polling does not renew: one write per touch window, not per request", () => {
  const { token, sessionId } = signedIn();
  const before = session(sessionId);

  // The inbox polls every 4 seconds; none of those may write.
  for (let i = 0; i < 5; i++) expect(requireSession(request(token))).not.toBeNull();

  expect(session(sessionId)).toEqual(before);
});

test("a Console session does not slide: a browser token keeps its 30 days from the login", () => {
  const { token, sessionId } = signedIn("");
  openedAgo(sessionId, SESSION_TOUCH_MS + 1000);
  const before = session(sessionId);

  expect(requireSession(request(token))).not.toBeNull();

  expect(session(sessionId).expires_at).toBe(before.expires_at);
});

test("a session nobody used within the window is rejected", () => {
  const { token, sessionId } = signedIn();
  openedAgo(sessionId, SESSION_TTL_MS + 1000);

  expect(requireSession(request(token))).toBeNull();
  // And an expired session is not quietly renewed by the attempt.
  expect(Date.parse(session(sessionId).expires_at)).toBeLessThan(Date.now());
});
