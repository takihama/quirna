// Early-access waitlist. Two doors into one table: the public site's form
// (apps/site; prospects, no session — ADR-0008) and the Console's "Request
// beta access" buttons (signed-in Users asking for the TestFlight / Play
// build — ADR-0033).

import { config } from "./config";
import { db } from "./db";
import { id, nowIso } from "./ids";
import { log } from "./log";
import { sendMail } from "./mail";

export type WaitlistRow = {
  id: string;
  email: string;
  name: string;
  company: string;
  source: string;
  created_at: string;
  updated_at: string;
};

export type WaitlistInput = {
  email?: unknown;
  name?: unknown;
  company?: unknown;
  source?: unknown;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * Store a signup. Same email twice = one row, latest name/company win, so a
 * prospect who re-submits after a typo does not appear twice in the list.
 * Returns `created: false` on that refresh so the caller can skip the
 * notification email.
 */
export function joinWaitlist(
  input: WaitlistInput,
): { ok: true; entry: WaitlistRow; created: boolean } | { error: string; status: number } {
  const email = text(input.email, 254).toLowerCase();
  if (!EMAIL.test(email)) return { error: "a valid email is required", status: 400 };
  const name = text(input.name, 120);
  const company = text(input.company, 120);
  const source = text(input.source, 60);
  const now = nowIso();

  const existing = db.query(`SELECT * FROM waitlist WHERE email = ?`).get(email) as
    | WaitlistRow
    | undefined;

  if (existing) {
    db.query(
      `UPDATE waitlist
       SET name = CASE WHEN ? = '' THEN name ELSE ? END,
           company = CASE WHEN ? = '' THEN company ELSE ? END,
           source = CASE WHEN ? = '' THEN source ELSE ? END,
           updated_at = ?
       WHERE id = ?`,
    ).run(name, name, company, company, source, source, now, existing.id);
    const entry = db.query(`SELECT * FROM waitlist WHERE id = ?`).get(existing.id) as WaitlistRow;
    return { ok: true, entry, created: false };
  }

  const entry: WaitlistRow = {
    id: id("wl"),
    email,
    name,
    company,
    source,
    created_at: now,
    updated_at: now,
  };
  db.query(
    `INSERT INTO waitlist (id, email, name, company, source, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.id,
    entry.email,
    entry.name,
    entry.company,
    entry.source,
    entry.created_at,
    entry.updated_at,
  );
  return { ok: true, entry, created: true };
}

/** The phones the Console's "Request beta access" buttons ask for. */
export const BETA_PLATFORMS = ["ios", "android"] as const;
export type BetaPlatform = (typeof BETA_PLATFORMS)[number];

const CONSOLE_SOURCE = "console:";

/** Platforms a Console request row asked for; empty for a site signup. */
function platformsOf(source: string): BetaPlatform[] {
  if (!source.startsWith(CONSOLE_SOURCE)) return [];
  return source
    .slice(CONSOLE_SOURCE.length)
    .split("+")
    .filter((p): p is BetaPlatform => (BETA_PLATFORMS as readonly string[]).includes(p));
}

/**
 * A signed-in User asking for the beta build of one app (TestFlight or Play
 * closed testing). Same `waitlist` row as the site form, but the email comes
 * from the session, never the body, so nobody can sign up someone else. The
 * platforms accumulate in `source` ("console:ios+android") so asking for the
 * second app does not forget the first.
 */
export function requestBetaAccess(
  user: { email: string; name?: string },
  orgName: string,
  platform: BetaPlatform,
): { entry: WaitlistRow; isNew: boolean; platforms: BetaPlatform[] } {
  const before = betaRequestsFor(user.email);
  const platforms = BETA_PLATFORMS.filter((p) => p === platform || before.includes(p));
  const result = joinWaitlist({
    email: user.email,
    name: user.name,
    company: orgName,
    source: CONSOLE_SOURCE + platforms.join("+"),
  });
  // The session's email already passed signup validation.
  if ("error" in result) throw new Error(result.error);
  // New to us, or a second app: either way someone has an invite to send.
  return { entry: result.entry, isNew: !before.includes(platform), platforms };
}

/** Which apps this email has already asked for from the Console. */
export function betaRequestsFor(email: string): BetaPlatform[] {
  const row = db.query(`SELECT source FROM waitlist WHERE email = ?`).get(email) as
    | { source: string }
    | undefined;
  return platformsOf(row?.source ?? "");
}

export function listWaitlist(): WaitlistRow[] {
  return db.query(`SELECT * FROM waitlist ORDER BY created_at DESC`).all() as WaitlistRow[];
}

/**
 * Forward a new signup to whoever reads hello@. Best effort: a mail failure
 * is logged, never surfaced to the prospect — the row is already stored.
 */
export async function notifyWaitlist(entry: WaitlistRow): Promise<void> {
  const line = [entry.name || "(no name)", entry.email, entry.company || "(no company)"].join(
    " · ",
  );
  const fromConsole = entry.source.startsWith(CONSOLE_SOURCE);
  if (config.isDev) {
    log.info("waitlist.signup", { waitlist_id: entry.id, entry: line });
    return;
  }
  if (!config.waitlistNotifyTo) {
    // Production without a forward address: the row is in the table; keep the
    // prospect's email out of the container logs.
    log.info("waitlist.signup", { waitlist_id: entry.id });
    return;
  }
  try {
    await sendMail({
      to: config.waitlistNotifyTo,
      subject: `${fromConsole ? "Beta access" : "Waitlist"}: ${entry.name || entry.email}`,
      text: [
        fromConsole
          ? "A Console user asked for the beta app — invite them in TestFlight / Play:"
          : "New early-access signup from quirna.com:",
        "",
        `Name:    ${entry.name || "—"}`,
        `Email:   ${entry.email}`,
        `Company: ${entry.company || "—"}`,
        `Source:  ${entry.source || "—"}`,
        `At:      ${entry.created_at}`,
      ].join("\n"),
    });
  } catch (err) {
    log.error("waitlist.notify_failed", { waitlist_id: entry.id, error: err });
  }
}
