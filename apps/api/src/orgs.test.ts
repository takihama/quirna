import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { deleteUser, updateUserRole } from "./admin";
import { handle } from "./app";
import { createInvite, issueSession } from "./auth";
import { db, type UserRow } from "./db";
import { migrate } from "./db/migrations";
import { requestDeletion } from "./deletion";
import { isOwner, ownerOf, transferOwnership } from "./orgs";
import { completeSignup } from "./signup";
import { resetDb } from "./test-support";

afterEach(() => {
  resetDb();
});

function user(orgId: string, email: string, role: "admin" | "approver" = "admin"): UserRow {
  const { userId } = createInvite(orgId, email, { role });
  return db
    .query(`SELECT id, org_id, email, name, role, created_at FROM users WHERE id = ?`)
    .get(userId) as UserRow;
}

/** An org as signup leaves it, plus a second Org admin who is not the owner. */
function seed() {
  const owner = completeSignup("owner@acme.test", "Acme");
  const admin = user(owner.org_id, "admin@acme.test");
  return { orgId: owner.org_id, owner, admin };
}

function dashboard(token: string, method: string, path: string, body?: unknown) {
  return handle(
    new Request(`http://quirna.test${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

/* ---------------------------------------------------------------- domain */

test("whoever signs up owns the org; admins invited later do not", () => {
  const { orgId, owner, admin } = seed();
  expect(ownerOf(orgId)).toBe(owner.id);
  expect(isOwner(orgId, admin.id)).toBe(false);
});

test("nobody can demote or delete the owner", () => {
  const { orgId, owner, admin } = seed();
  expect(updateUserRole(orgId, owner.id, "approver", admin.id)).toEqual({
    error: "the owner stays an Org admin: transfer ownership first",
    status: 409,
  });
  expect(deleteUser(orgId, owner.id, admin.id)).toEqual({
    error: "cannot delete the owner: they must transfer ownership first",
    status: 409,
  });
});

/** The status a refusal carries, or 200 when it went through. */
function statusOf(result: { ok: true } | { error: string; status: number }): number {
  return "error" in result ? result.status : 200;
}

test("ownership moves only from the owner, only to a living Org admin", async () => {
  const { orgId, owner, admin } = seed();
  const approver = user(orgId, "approver@acme.test", "approver");

  expect(statusOf(transferOwnership(orgId, admin.id, admin.id))).toBe(403);
  expect(statusOf(transferOwnership(orgId, owner.id, owner.id))).toBe(409);
  expect(transferOwnership(orgId, owner.id, approver.id)).toEqual({
    error: "ownership can only go to an Org admin",
    status: 409,
  });
  expect(statusOf(transferOwnership(orgId, owner.id, "usr_nope"))).toBe(404);

  await requestDeletion({
    subject: "user",
    subjectId: admin.id,
    orgId,
    actorId: admin.id,
    to: admin.email,
  });
  expect(transferOwnership(orgId, owner.id, admin.id)).toEqual({
    error: "that person is deleting their account",
    status: 409,
  });
  expect(ownerOf(orgId)).toBe(owner.id);
});

test("a transfer keeps the old owner an Org admin and is written to the audit log", () => {
  const { orgId, owner, admin } = seed();
  expect(transferOwnership(orgId, owner.id, admin.id)).toEqual({ ok: true });
  expect(ownerOf(orgId)).toBe(admin.id);
  const role = db.query(`SELECT role FROM users WHERE id = ?`).get(owner.id) as { role: string };
  expect(role.role).toBe("admin");
  const event = db
    .query(`SELECT payload FROM audit_events WHERE org_id = ? AND type = ?`)
    .get(orgId, "org.ownership_transferred") as { payload: string } | null;
  expect(JSON.parse(event!.payload)).toEqual({ from_user_id: owner.id, to_user_id: admin.id });
});

/* ------------------------------------------------------------------ HTTP */

test("billing and closing the org answer 403 to an Org admin who is not the owner", async () => {
  const { admin } = seed();
  const token = issueSession(admin).token;
  for (const [method, path] of [
    ["POST", "/v1/dashboard/billing/checkout"],
    ["POST", "/v1/dashboard/billing/portal"],
    ["POST", "/v1/dashboard/org/deletion"],
    ["POST", "/v1/dashboard/org/owner"],
  ] as const) {
    const res = await dashboard(token, method, path, {});
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(
      "only the organization's owner can do that",
    );
  }
});

test("the overview tells the Console who owns the org, and sends billing only to the owner", async () => {
  const { orgId, owner, admin } = seed();
  type Overview = {
    me: { is_owner: boolean };
    owner_user_id: string;
    permissions: { owner: boolean };
    billing: unknown;
  };
  const asOwner = (await (
    await dashboard(issueSession(owner).token, "GET", "/v1/dashboard/overview")
  ).json()) as Overview;
  expect(asOwner.me.is_owner).toBe(true);
  expect(asOwner.permissions.owner).toBe(true);
  expect(asOwner.billing).not.toBeNull();

  const asAdmin = (await (
    await dashboard(issueSession(admin).token, "GET", "/v1/dashboard/overview")
  ).json()) as Overview;
  expect(asAdmin.me.is_owner).toBe(false);
  expect(asAdmin.owner_user_id).toBe(owner.id);
  expect(asAdmin.billing).toBeNull();
  expect(ownerOf(orgId)).toBe(owner.id);
});

test("the owner hands the org on over HTTP, and loses the owner's routes with it", async () => {
  const { orgId, owner, admin } = seed();
  const token = issueSession(owner).token;
  const res = await dashboard(token, "POST", "/v1/dashboard/org/owner", { user_id: admin.id });
  expect(res.status).toBe(200);
  expect(ownerOf(orgId)).toBe(admin.id);

  const again = await dashboard(token, "POST", "/v1/dashboard/org/owner", { user_id: owner.id });
  expect(again.status).toBe(403);
});

/* ------------------------------------------------------------- migration */

test("021 gives each existing org its oldest living admin", () => {
  const database = new Database(":memory:");
  migrate(database);
  const insertUser = database.query(
    `INSERT INTO users (id, org_id, email, name, role, created_at, deleted_at)
     VALUES (?, 'org_a', ?, '', ?, ?, ?)`,
  );
  database
    .query(`INSERT INTO orgs (id, name, created_at) VALUES ('org_a', 'A', '2026-01-01')`)
    .run();
  database
    .query(`INSERT INTO orgs (id, name, created_at) VALUES ('org_b', 'B', '2026-01-01')`)
    .run();
  insertUser.run("usr_gone", "gone@a.test", "admin", "2026-01-01", "2026-02-01");
  insertUser.run("usr_first", "first@a.test", "admin", "2026-01-02", "");
  insertUser.run("usr_approver", "approver@a.test", "approver", "2026-01-01", "");
  insertUser.run("usr_second", "second@a.test", "admin", "2026-01-03", "");

  // Run 021 again as if these rows had been there before it.
  database.query(`DELETE FROM schema_migrations WHERE id = '021_org_owner'`).run();
  migrate(database);

  const owners = database.query(`SELECT id, owner_user_id FROM orgs ORDER BY id`).all();
  expect(owners).toEqual([
    { id: "org_a", owner_user_id: "usr_first" },
    { id: "org_b", owner_user_id: "" },
  ]);
});
