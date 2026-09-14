// Early-access waitlist behind the public site's "Count me in" form
// (apps/site). Prospects, not Users: no org, no session, no OTP. See
// docs/adr/0008-public-site.md.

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
      subject: `Waitlist: ${entry.name || entry.email}`,
      text: [
        "New early-access signup from quirna.com:",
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
