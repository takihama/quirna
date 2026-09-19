/**
 * Deleting an account, and deleting an organization (ADR-0025).
 *
 * Two entry points on one machine. A person leaving stops being an approver
 * and their organization carries on; an organization closing takes its
 * subscription and its data with it. Neither happens on the click: a request
 * is confirmed from a mailed link, then sits for thirty days that either side
 * can undo, and only then does `runDeletions` — called from the one timer in
 * `index.ts` — actually destroy anything.
 */
import { audit } from "./audit";
import { cancelSubscriptionAtPeriodEnd, resumeSubscription } from "./billing";
import { config } from "./config";
import { db } from "./db";
import { id, nowIso, randomToken, sha256Hex } from "./ids";
import { log } from "./log";
import { sendMail } from "./mail";
import { isOwner } from "./orgs";

/** How long a confirmed deletion waits before anything is destroyed. */
export const GRACE_DAYS = 30;

/** How long the link mailed to confirm a deletion stays good. */
const CONFIRM_TTL_HOURS = 24;

/** How many days before the purge the reminder goes out. Day 23 of 30. */
const REMIND_BEFORE_DAYS = 7;

/** What a deletion is being asked of. Both live in their own table's row. */
export type Subject = "org" | "user";

type Row = {
  id: string;
  org_id: string;
  deletion_requested_at: string;
  deletion_requested_by: string;
  delete_after: string;
  deletion_reminded_at: string;
};

const TABLE: Record<Subject, string> = { org: "orgs", user: "users" };

function days(n: number): number {
  return n * 24 * 60 * 60 * 1000;
}

function consoleUrl(query = ""): string {
  const origin = config.dashboardOrigins[0] ?? "http://localhost:3001";
  return `${origin}/${query}`;
}

/* ------------------------------------------------------------- requesting */

/**
 * Step one: a signed-in person asks. Nothing is scheduled yet — this only
 * mails a link to the address on the account, because the Console session is
 * proof of a login, not proof that whoever is holding the laptop owns the
 * mailbox.
 */
export async function requestDeletion(input: {
  subject: Subject;
  subjectId: string;
  orgId: string;
  actorId: string;
  to: string;
}): Promise<{ ok: true; link?: string } | { error: string; status: number }> {
  const guard = guardRequest(input.subject, input.subjectId, input.orgId, input.actorId);
  if (guard) return guard;

  const token = randomToken();
  db.query(
    `UPDATE ${TABLE[input.subject]}
        SET deletion_requested_at = ?, deletion_requested_by = ?,
            deletion_confirm_hash = ?, deletion_confirm_expires = ?
      WHERE id = ?`,
  ).run(
    nowIso(),
    input.actorId,
    sha256Hex(token),
    new Date(Date.now() + CONFIRM_TTL_HOURS * 60 * 60 * 1000).toISOString(),
    input.subjectId,
  );

  const link = `${config.publicBaseUrl}/v1/deletion/confirm?token=${encodeURIComponent(token)}`;
  const what =
    input.subject === "org" ? "close this Quirna organization" : "delete your Quirna account";
  const sent = await mail({
    to: input.to,
    subject:
      input.subject === "org"
        ? "Confirm closing your organization"
        : "Confirm deleting your account",
    text: [
      `Someone asked to ${what}. To confirm, open this link:`,
      "",
      link,
      "",
      `Nothing is deleted for ${GRACE_DAYS} days after you confirm, and anyone signed in can`,
      "cancel it from the Console during that time.",
      "",
      "If this was not you, ignore this email and nothing happens. The link expires in",
      `${CONFIRM_TTL_HOURS} hours.`,
    ].join("\n"),
  });
  if (!sent) {
    // Leaving the row half-armed would mean a pending deletion nobody was
    // told about and nobody can confirm.
    clear(input.subject, input.subjectId);
    return { error: "could not send the confirmation email", status: 503 };
  }

  audit(input.orgId, "deletion.requested", { subject: input.subject, subject_id: input.subjectId });
  // Same bargain as the dev OTP and the dev enroll link: locally there is no
  // Resend key, so the link comes back instead of being mailed.
  return config.isDev ? { ok: true, link } : { ok: true };
}

/** Sends, unless this is a local run. False means it genuinely failed. */
async function mail(input: { to: string; subject: string; text: string }): Promise<boolean> {
  if (config.isDev) {
    log.info("dev.deletion_mail", { to: input.to, subject: input.subject, text: input.text });
    return true;
  }
  try {
    await sendMail(input);
    return true;
  } catch (err) {
    log.error("deletion.mail_failed", { to: input.to, error: err });
    return false;
  }
}

/**
 * The last admin leaving alone would strand the organization: nobody could
 * invite, change a policy or close it. They hand the role over first, or they
 * close the whole thing.
 */
function guardRequest(
  subject: Subject,
  subjectId: string,
  orgId: string,
  actorId: string,
): { error: string; status: number } | undefined {
  if (subject === "user") {
    if (subjectId !== actorId)
      return { error: "you can only delete your own account", status: 403 };
    const user = db
      .query(`SELECT role FROM users WHERE id = ? AND org_id = ?`)
      .get(subjectId, orgId) as { role: string } | undefined;
    if (!user) return { error: "not found", status: 404 };
    if (isOwner(orgId, subjectId)) {
      return {
        error:
          "you own this organization: transfer ownership to another Org admin first, or delete the organization",
        status: 409,
      };
    }
    if (user.role === "admin") {
      const { n } = db
        .query(
          `SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND role = 'admin' AND deleted_at = ''`,
        )
        .get(orgId) as { n: number };
      if (n <= 1) {
        return {
          error:
            "you are the last admin: make someone else an admin first, or delete the organization",
          status: 409,
        };
      }
    }
  }
  return undefined;
}

/* ------------------------------------------------------------ confirming */

/**
 * Step two, reached from the mailed link with no session at all. This is
 * where the clock starts and where the subscription is told to stop.
 */
export async function confirmDeletion(
  token: string,
): Promise<{ subject: Subject } | { error: string }> {
  const hash = sha256Hex(token);
  for (const subject of ["org", "user"] as Subject[]) {
    const row = db
      .query(
        `SELECT id, ${subject === "org" ? "id AS org_id" : "org_id"} FROM ${TABLE[subject]}
          WHERE deletion_confirm_hash = ? AND deletion_confirm_expires > ?`,
      )
      .get(hash, nowIso()) as { id: string; org_id: string } | undefined;
    if (!row) continue;

    const orgId = row.org_id;
    db.query(
      `UPDATE ${TABLE[subject]}
          SET delete_after = ?, deletion_confirm_hash = '', deletion_confirm_expires = ''
        WHERE id = ?`,
    ).run(new Date(Date.now() + days(GRACE_DAYS)).toISOString(), row.id);

    if (subject === "org") await cancelSubscriptionAtPeriodEnd(orgId);
    audit(orgId, "deletion.confirmed", { subject, subject_id: row.id });
    void announce(subject, row.id, orgId);
    return { subject };
  }
  return { error: "this link has expired or was already used" };
}

/* ------------------------------------------------------------- cancelling */

/** Undo, at any point in the thirty days. Restores the subscription too. */
export async function cancelDeletion(
  subject: Subject,
  subjectId: string,
  orgId: string,
): Promise<{ ok: true } | { error: string; status: number }> {
  const row = state(subject, subjectId);
  if (!row?.deletion_requested_at) return { error: "no deletion is pending", status: 404 };
  clear(subject, subjectId);
  if (subject === "org") await resumeSubscription(orgId);
  audit(orgId, "deletion.cancelled", { subject, subject_id: subjectId });
  return { ok: true };
}

function clear(subject: Subject, subjectId: string): void {
  db.query(
    `UPDATE ${TABLE[subject]}
        SET deletion_requested_at = '', deletion_requested_by = '', deletion_confirm_hash = '',
            deletion_confirm_expires = '', delete_after = '', deletion_reminded_at = ''
      WHERE id = ?`,
  ).run(subjectId);
}

/** What the Console banner reads. */
export function state(subject: Subject, subjectId: string): Row | undefined {
  return db
    .query(
      `SELECT id, ${subject === "org" ? "id AS org_id" : "org_id"}, deletion_requested_at,
              deletion_requested_by, delete_after, deletion_reminded_at
         FROM ${TABLE[subject]} WHERE id = ?`,
    )
    .get(subjectId) as Row | undefined;
}

/* ----------------------------------------------------------------- sweep */

/**
 * Called from the timer in `index.ts`. Reminds, then purges. Deliberately
 * one function: a purge that runs without its reminder having gone out first
 * is the failure nobody forgives.
 */
export function runDeletions(): void {
  for (const { subject, row } of due(
    "deletion_reminded_at = '' AND delete_after <> '' AND delete_after <= ?",
    new Date(Date.now() + days(REMIND_BEFORE_DAYS)).toISOString(),
  )) {
    db.query(`UPDATE ${TABLE[subject]} SET deletion_reminded_at = ? WHERE id = ?`).run(
      nowIso(),
      row.id,
    );
    void remind(subject, row);
  }
  for (const { subject, row } of due("delete_after <> '' AND delete_after <= ?", nowIso())) {
    try {
      if (subject === "org") purgeOrg(row.id);
      else anonymizeUser(row.id);
    } catch (err) {
      log.error("deletion.purge_failed", { subject, id: row.id, error: err });
    }
  }
}

function due(where: string, bound: string): { subject: Subject; row: Row }[] {
  const out: { subject: Subject; row: Row }[] = [];
  for (const subject of ["org", "user"] as Subject[]) {
    const extra = subject === "user" ? " AND deleted_at = ''" : "";
    const rows = db
      .query(
        `SELECT id, ${subject === "org" ? "id AS org_id" : "org_id"}, deletion_requested_at,
                deletion_requested_by, delete_after, deletion_reminded_at
           FROM ${TABLE[subject]} WHERE ${where}${extra}`,
      )
      .all(bound) as Row[];
    for (const row of rows) out.push({ subject, row });
  }
  return out;
}

/* ---------------------------------------------------------------- purging */

/**
 * The org and everything under it.
 *
 * Which tables those are is discovered from the schema rather than listed
 * here, because a list goes stale the first time someone adds a table and
 * forgets this file — and the failure mode of forgetting is customer data
 * surviving a deletion we told them had happened. Anything carrying an
 * `org_id`, or hanging off one of the org's users, approvals, groups or API
 * keys, goes.
 */
export function purgeOrg(orgId: string): void {
  const ids = (sql: string) => (db.query(sql).all(orgId) as { id: string }[]).map((r) => r.id);
  const users = ids(`SELECT id FROM users WHERE org_id = ?`);
  const approvals = ids(`SELECT id FROM approval_requests WHERE org_id = ?`);
  const groups = ids(`SELECT id FROM groups WHERE org_id = ?`);
  const keys = ids(`SELECT id FROM api_keys WHERE org_id = ?`);
  const emails = (
    db.query(`SELECT email FROM users WHERE org_id = ?`).all(orgId) as { email: string }[]
  )
    .map((r) => r.email)
    .filter(Boolean);

  const by: [string, string[]][] = [
    ["user_id", users],
    ["approval_id", approvals],
    ["group_id", groups],
    ["system_id", keys],
    ["email", emails],
  ];

  db.transaction(() => {
    for (const table of tables()) {
      if (table === "orgs" || GLOBAL_TABLES.has(table)) continue;
      const cols = columns(table);
      if (cols.has("org_id")) {
        db.query(`DELETE FROM ${table} WHERE org_id = ?`).run(orgId);
        continue;
      }
      for (const [col, values] of by) {
        if (!cols.has(col) || values.length === 0) continue;
        const holes = values.map(() => "?").join(",");
        db.query(`DELETE FROM ${table} WHERE ${col} IN (${holes})`).run(...values);
      }
    }
    db.query(`DELETE FROM orgs WHERE id = ?`).run(orgId);
  })();

  log.info("deletion.org_purged", {
    org_id: orgId,
    users: users.length,
    approvals: approvals.length,
  });
}

/** Tables that belong to the installation, not to any organization. */
const GLOBAL_TABLES = new Set(["schema_migrations", "platform_keys", "billing_webhook_events"]);

function tables(): string[] {
  return (
    db
      .query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
      .all() as { name: string }[]
  ).map((r) => r.name);
}

function columns(table: string): Set<string> {
  return new Set(
    (db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name),
  );
}

/**
 * A person leaving. The row survives with its id and nothing else: decisions
 * point at it, and a decision whose approver cannot be resolved is a worse
 * record than one naming somebody who has left.
 *
 * What this cannot reach is the email inside an already-signed decision
 * payload — the signature covers it, and rewriting it would destroy the
 * evidence (ADR-0016, ADR-0025). The privacy policy says so out loud.
 */
export function anonymizeUser(userId: string): void {
  const user = db.query(`SELECT org_id, email FROM users WHERE id = ?`).get(userId) as
    | { org_id: string; email: string }
    | undefined;
  if (!user) return;

  db.transaction(() => {
    db.query(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
    db.query(`DELETE FROM devices WHERE user_id = ?`).run(userId);
    db.query(`DELETE FROM magic_links WHERE user_id = ?`).run(userId);
    db.query(`DELETE FROM decide_challenges WHERE user_id = ?`).run(userId);
    db.query(`DELETE FROM slack_drafts WHERE user_id = ?`).run(userId);
    db.query(
      `DELETE FROM group_memberships WHERE user_id = ? AND group_id IN (SELECT id FROM groups WHERE org_id = ?)`,
    ).run(userId, user.org_id);
    db.query(`DELETE FROM invites WHERE org_id = ? AND email = ?`).run(user.org_id, user.email);
    db.query(`DELETE FROM otps WHERE org_id = ? AND email = ?`).run(user.org_id, user.email);
    db.query(
      `UPDATE users
          SET email = ?, name = 'Deleted user', role = 'viewer', deleted_at = ?,
              deletion_requested_at = '', deletion_requested_by = '',
              deletion_confirm_hash = '', deletion_confirm_expires = '',
              delete_after = '', deletion_reminded_at = ''
        WHERE id = ?`,
    ).run(`deleted+${id("u")}@invalid`, nowIso(), userId);
  })();

  audit(user.org_id, "deletion.user_anonymized", { user_id: userId });
  log.info("deletion.user_anonymized", { user_id: userId });
}

/* ------------------------------------------------------------------ mail */

/**
 * One admin closing the company's account is exactly the event the other
 * admins should not learn about on day 31.
 */
async function announce(subject: Subject, subjectId: string, orgId: string): Promise<void> {
  const row = state(subject, subjectId);
  if (!row) return;
  const when = new Date(row.delete_after).toUTCString();
  const to =
    subject === "org"
      ? (
          db
            .query(
              `SELECT email FROM users WHERE org_id = ? AND role = 'admin' AND deleted_at = ''`,
            )
            .all(orgId) as { email: string }[]
        ).map((r) => r.email)
      : [
          (db.query(`SELECT email FROM users WHERE id = ?`).get(subjectId) as { email: string })
            .email,
        ];

  const body =
    subject === "org"
      ? [
          "This Quirna organization is scheduled to be deleted on",
          "",
          when,
          "",
          "Its subscription will not renew. Until that date nothing changes and any",
          "admin can cancel the deletion from the Console.",
          "",
          "Export the organization's evidence before then if you need to keep it —",
          "after the deletion there is nothing left to export.",
          "",
          consoleUrl(),
        ]
      : [
          "Your Quirna account is scheduled to be deleted on",
          "",
          when,
          "",
          "You can cancel it from the Console until then.",
          "",
          consoleUrl(),
        ];

  for (const address of to) {
    await mail({ to: address, subject: "Quirna deletion scheduled", text: body.join("\n") });
  }
}

async function remind(subject: Subject, row: Row): Promise<void> {
  const when = new Date(row.delete_after).toUTCString();
  const to =
    subject === "org"
      ? (
          db
            .query(
              `SELECT email FROM users WHERE org_id = ? AND role = 'admin' AND deleted_at = ''`,
            )
            .all(row.org_id) as { email: string }[]
        ).map((r) => r.email)
      : [
          (
            db.query(`SELECT email FROM users WHERE id = ?`).get(row.id) as
              | { email: string }
              | undefined
          )?.email,
        ];

  for (const address of to) {
    if (!address) continue;
    await mail({
      to: address,
      subject: "Quirna deletion in one week",
      text: [
        `${subject === "org" ? "This organization" : "Your account"} is deleted on`,
        "",
        when,
        "",
        subject === "org"
          ? "This is the last useful moment to export the evidence record. After the"
          : "You can still cancel this from the Console.",
        subject === "org" ? "deletion there is nothing left to export." : "",
        "",
        consoleUrl(),
      ]
        .filter((line) => line !== "")
        .join("\n"),
    });
  }
}
