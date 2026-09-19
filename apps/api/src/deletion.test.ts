import { afterEach, expect, test } from "bun:test";
import { createGroup, createOrg, setDefaultPolicy, updateUserRole } from "./admin";
import { handle } from "./app";
import { createApproval } from "./approvals";
import { createInvite, issueSession } from "./auth";
import { db, type UserRow } from "./db";
import {
  anonymizeUser,
  cancelDeletion,
  confirmDeletion,
  GRACE_DAYS,
  purgeOrg,
  requestDeletion,
  runDeletions,
  state,
} from "./deletion";
import { transferOwnership } from "./orgs";
import { resetDb } from "./test-support";

afterEach(() => {
  resetDb();
});

function seed() {
  const org = createOrg("Closing Co");
  const group = createGroup(org.id, "ops");
  setDefaultPolicy(org.id, group.id, 1, false, 3600);
  return { org, group };
}

function user(orgId: string, email: string, role: "admin" | "approver" = "admin"): UserRow {
  const { userId } = createInvite(orgId, email, { role });
  return db
    .query(`SELECT id, org_id, email, name, role, created_at FROM users WHERE id = ?`)
    .get(userId) as UserRow;
}

function dashboard(token: string, path: string, init: RequestInit = {}) {
  return handle(
    new Request(`http://quirna.test${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(init.headers ?? {}),
      },
    }),
  );
}

/** The link only comes back because tests run as dev; in production it is mailed. */
async function tokenFrom(result: Awaited<ReturnType<typeof requestDeletion>>): Promise<string> {
  if ("error" in result) throw new Error(result.error);
  return new URL(result.link!).searchParams.get("token")!;
}

/* ------------------------------------------------------------ requesting */

test("asking does not schedule anything; confirming starts the clock", async () => {
  const { org } = seed();
  const alice = user(org.id, "alice@quirna.local");
  const bob = user(org.id, "bob@quirna.local", "approver");

  const asked = await requestDeletion({
    subject: "user",
    subjectId: bob.id,
    orgId: org.id,
    actorId: bob.id,
    to: bob.email,
  });
  expect("error" in asked).toBe(false);
  expect(state("user", bob.id)?.deletion_requested_at).not.toBe("");
  // Nothing is scheduled until the mailbox is proven.
  expect(state("user", bob.id)?.delete_after).toBe("");

  const confirmed = await confirmDeletion(await tokenFrom(asked));
  expect(confirmed).toEqual({ subject: "user" });

  const after = state("user", bob.id)!;
  const daysOut = (Date.parse(after.delete_after) - Date.now()) / 86_400_000;
  expect(daysOut).toBeGreaterThan(GRACE_DAYS - 1);
  expect(daysOut).toBeLessThan(GRACE_DAYS + 1);
  expect(alice.id).toBeTruthy();
});

test("a confirmation link is single use", async () => {
  const { org } = seed();
  const bob = user(org.id, "bob@quirna.local", "approver");
  const asked = await requestDeletion({
    subject: "user",
    subjectId: bob.id,
    orgId: org.id,
    actorId: bob.id,
    to: bob.email,
  });
  const token = await tokenFrom(asked);
  await confirmDeletion(token);
  expect(await confirmDeletion(token)).toEqual({
    error: "this link has expired or was already used",
  });
});

test("an expired confirmation link is refused", async () => {
  const { org } = seed();
  const bob = user(org.id, "bob@quirna.local", "approver");
  const asked = await requestDeletion({
    subject: "user",
    subjectId: bob.id,
    orgId: org.id,
    actorId: bob.id,
    to: bob.email,
  });
  db.query(`UPDATE users SET deletion_confirm_expires = ? WHERE id = ?`).run(
    new Date(Date.now() - 1000).toISOString(),
    bob.id,
  );
  expect("error" in (await confirmDeletion(await tokenFrom(asked)))).toBe(true);
});

test("cancelling inside the grace window clears everything", async () => {
  const { org } = seed();
  const bob = user(org.id, "bob@quirna.local", "approver");
  const asked = await requestDeletion({
    subject: "user",
    subjectId: bob.id,
    orgId: org.id,
    actorId: bob.id,
    to: bob.email,
  });
  await confirmDeletion(await tokenFrom(asked));

  expect(await cancelDeletion("user", bob.id, org.id)).toEqual({ ok: true });
  const after = state("user", bob.id)!;
  expect(after.delete_after).toBe("");
  expect(after.deletion_requested_at).toBe("");
});

/* ---------------------------------------------------------------- guards */

test("the owner cannot delete their account until they hand the org on", async () => {
  const { org } = seed();
  const alice = user(org.id, "alice@quirna.local");
  const ask = () =>
    requestDeletion({
      subject: "user",
      subjectId: alice.id,
      orgId: org.id,
      actorId: alice.id,
      to: alice.email,
    });
  const refused = {
    error:
      "you own this organization: transfer ownership to another Org admin first, or delete the organization",
    status: 409,
  };

  expect(await ask()).toEqual(refused);

  // A second admin is not enough: the org would still be left without an owner.
  const bob = user(org.id, "bob@quirna.local", "approver");
  updateUserRole(org.id, bob.id, "admin", alice.id);
  expect(await ask()).toEqual(refused);

  expect(transferOwnership(org.id, alice.id, bob.id)).toEqual({ ok: true });
  expect("error" in (await ask())).toBe(false);
});

test("a session cannot ask for somebody else's account to be deleted", async () => {
  const { org } = seed();
  const alice = user(org.id, "alice@quirna.local");
  const bob = user(org.id, "bob@quirna.local", "approver");
  expect(
    await requestDeletion({
      subject: "user",
      subjectId: bob.id,
      orgId: org.id,
      actorId: alice.id,
      to: bob.email,
    }),
  ).toEqual({ error: "you can only delete your own account", status: 403 });
});

test("closing the organization is admin only, over HTTP", async () => {
  const { org } = seed();
  user(org.id, "alice@quirna.local");
  const bob = user(org.id, "bob@quirna.local", "approver");
  const token = issueSession(bob).token;

  const refused = await dashboard(token, "/v1/dashboard/org/deletion", { method: "POST" });
  expect(refused.status).toBe(403);

  // The same person may still delete their own account.
  const allowed = await dashboard(token, "/v1/dashboard/account/deletion", { method: "POST" });
  expect(allowed.status).toBe(200);
});

test("a scheduled organization cannot start a checkout", async () => {
  const { org } = seed();
  const alice = user(org.id, "alice@quirna.local");
  const token = issueSession(alice).token;
  db.query(`UPDATE orgs SET delete_after = ? WHERE id = ?`).run(
    new Date(Date.now() + 86_400_000).toISOString(),
    org.id,
  );
  const res = await dashboard(token, "/v1/dashboard/billing/checkout", { method: "POST" });
  expect(res.status).toBe(409);
  expect(((await res.json()) as { error: string }).error).toContain("scheduled for deletion");
});

/* ---------------------------------------------------------------- sweep */

test("the sweep purges only what is past its date", () => {
  const a = seed();
  const b = seed();
  user(a.org.id, "alice@quirna.local");
  user(b.org.id, "other@quirna.local");

  db.query(`UPDATE orgs SET delete_after = ? WHERE id = ?`).run(
    new Date(Date.now() - 1000).toISOString(),
    a.org.id,
  );
  db.query(`UPDATE orgs SET delete_after = ? WHERE id = ?`).run(
    new Date(Date.now() + 86_400_000).toISOString(),
    b.org.id,
  );

  runDeletions();

  expect(db.query(`SELECT id FROM orgs WHERE id = ?`).get(a.org.id)).toBeFalsy();
  expect(db.query(`SELECT id FROM orgs WHERE id = ?`).get(b.org.id)).toBeTruthy();
});

test("the reminder goes out once, a week before", () => {
  const { org } = seed();
  user(org.id, "alice@quirna.local");
  db.query(`UPDATE orgs SET delete_after = ? WHERE id = ?`).run(
    new Date(Date.now() + 3 * 86_400_000).toISOString(),
    org.id,
  );

  runDeletions();
  const first = state("org", org.id)!.deletion_reminded_at;
  expect(first).not.toBe("");

  runDeletions();
  expect(state("org", org.id)!.deletion_reminded_at).toBe(first);
});

/* --------------------------------------------------------------- purging */

test("purging an org leaves no row anywhere referencing it", async () => {
  const { org, group } = seed();
  const alice = user(org.id, "alice@quirna.local");
  db.query(`INSERT INTO group_memberships (group_id, user_id) VALUES (?, ?)`).run(
    group.id,
    alice.id,
  );
  issueSession(alice);
  const approval = createApproval(org.id, {
    kind: "treasury.withdraw",
    identifiers: { amount: "1" },
    message: "Withdraw 1 USDC",
    requester_id: "agent@quirna.local",
  });
  expect("error" in approval).toBe(false);

  purgeOrg(org.id);

  // Every table, every text column: the org id, its users and its approvals
  // are gone. Written this way so a table added later without touching
  // purgeOrg fails here rather than quietly keeping customer data.
  const needles = [org.id, alice.id, alice.email, group.id];
  const tables = (
    db
      .query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
      .all() as { name: string }[]
  ).map((r) => r.name);

  for (const table of tables) {
    const rows = db.query(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
    const blob = JSON.stringify(rows);
    for (const needle of needles) {
      expect(`${table}: ${blob}`).not.toContain(needle);
    }
  }
});

test("leaving anonymizes the person but keeps the id decisions point at", () => {
  const { org } = seed();
  const alice = user(org.id, "alice@quirna.local");
  const bob = user(org.id, "bob@quirna.local", "approver");
  issueSession(bob);

  anonymizeUser(bob.id);

  const row = db.query(`SELECT * FROM users WHERE id = ?`).get(bob.id) as UserRow & {
    deleted_at: string;
  };
  expect(row).toBeDefined();
  expect(row.id).toBe(bob.id);
  expect(row.name).toBe("Deleted user");
  expect(row.email).not.toContain("bob@quirna.local");
  expect(row.role).toBe("viewer");
  expect(row.deleted_at).not.toBe("");
  expect(db.query(`SELECT user_id FROM sessions WHERE user_id = ?`).get(bob.id)).toBeFalsy();
  expect(alice.id).toBeTruthy();
});

test("an anonymized admin no longer counts as the last one", async () => {
  const { org } = seed();
  const alice = user(org.id, "alice@quirna.local");
  const bob = user(org.id, "bob@quirna.local", "approver");
  updateUserRole(org.id, bob.id, "admin", alice.id);
  anonymizeUser(bob.id);
  // The last-admin count is now only the fallback for an org without an
  // owner (one the 021 migration found no living admin in); with an owner,
  // the owner check answers first.
  db.query(`UPDATE orgs SET owner_user_id = '' WHERE id = ?`).run(org.id);

  expect(
    await requestDeletion({
      subject: "user",
      subjectId: alice.id,
      orgId: org.id,
      actorId: alice.id,
      to: alice.email,
    }),
  ).toEqual({
    error: "you are the last admin: make someone else an admin first, or delete the organization",
    status: 409,
  });
});

/* ------------------------------------------------- the public confirm link */

test("the confirmation link needs no session and redirects to the Console", async () => {
  const { org } = seed();
  const bob = user(org.id, "bob@quirna.local", "approver");
  const asked = await requestDeletion({
    subject: "user",
    subjectId: bob.id,
    orgId: org.id,
    actorId: bob.id,
    to: bob.email,
  });
  const token = await tokenFrom(asked);

  // No authorization header at all: this arrives from a mail client.
  const res = await handle(new Request(`http://quirna.test/v1/deletion/confirm?token=${token}`));
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toContain("deletion=scheduled");
  expect(state("user", bob.id)?.delete_after).not.toBe("");
});

test("a bad confirmation link redirects rather than erroring", async () => {
  const res = await handle(new Request("http://quirna.test/v1/deletion/confirm?token=nope"));
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toContain("deletion=invalid");
});
