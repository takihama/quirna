import { afterEach, expect, test } from "bun:test";
import { addMember, createGroup, createOrg, setDefaultPolicy } from "./admin";
import { isPrivateHost, normalizePrefix, validateCallbackUrl } from "./allowlist";
import { handle } from "./app";
import { createApproval } from "./approvals";
import { createInvite, issueSession } from "./auth";
import { db, type UserRow } from "./db";
import { resetDb } from "./test-support";

afterEach(() => {
  resetDb();
});

test("private hosts", () => {
  expect(isPrivateHost("localhost")).toBe(true);
  expect(isPrivateHost("127.0.0.1")).toBe(true);
  expect(isPrivateHost("10.0.0.4")).toBe(true);
  expect(isPrivateHost("192.168.1.9")).toBe(true);
  expect(isPrivateHost("example.com")).toBe(false);
});

test("allowlist requires https unless insecure", () => {
  const prefixes = ["https://payments.example/hooks/"];
  const bad = validateCallbackUrl("http://payments.example/hooks/quirna", prefixes, false);
  expect(bad.ok).toBe(false);

  const good = validateCallbackUrl("https://payments.example/hooks/quirna", prefixes, false);
  expect(good.ok).toBe(true);
});

test("per-request url must match prefix", () => {
  const prefixes = ["https://payments.example/hooks/"];
  const miss = validateCallbackUrl("https://evil.example/hooks/quirna", prefixes, false);
  expect(miss.ok).toBe(false);
});

test("localhost allowed only when insecure", () => {
  const prefixes = ["http://127.0.0.1:8787/"];
  const blocked = validateCallbackUrl("http://127.0.0.1:8787/hooks/quirna", prefixes, false);
  expect(blocked.ok).toBe(false);
  const allowed = validateCallbackUrl("http://127.0.0.1:8787/hooks/quirna", prefixes, true);
  expect(allowed.ok).toBe(true);
});

/* ------------------------------------------------------------- ZUR-66 */

test("a prefix only admits its own host, not one that starts with the same text", () => {
  const prefixes = ["https://hooks.acme.com"];
  expect(validateCallbackUrl("https://hooks.acme.com/quirna", prefixes, false).ok).toBe(true);
  expect(
    validateCallbackUrl("https://hooks.acme.com.attacker.net/quirna", prefixes, false).ok,
  ).toBe(false);
  expect(validateCallbackUrl("https://hooks.acme.com:8443/quirna", prefixes, false).ok).toBe(false);
});

test("a path prefix matches at a / boundary, not mid-segment", () => {
  const prefixes = ["https://acme.com/hooks/quirna"];
  expect(validateCallbackUrl("https://acme.com/hooks/quirna", prefixes, false).ok).toBe(true);
  expect(validateCallbackUrl("https://acme.com/hooks/quirna/prod", prefixes, false).ok).toBe(true);
  expect(validateCallbackUrl("https://acme.com/hooks/quirna-evil", prefixes, false).ok).toBe(false);
});

test("entries are validated and normalized when saved", () => {
  expect(normalizePrefix("https://Hooks.Acme.com/quirna/", false)).toEqual({
    ok: true,
    prefix: "https://hooks.acme.com/quirna",
  });
  expect(normalizePrefix("https://hooks.acme.com", false)).toEqual({
    ok: true,
    prefix: "https://hooks.acme.com",
  });
  expect(normalizePrefix("http://hooks.acme.com", false).ok).toBe(false);
  expect(normalizePrefix("https://10.0.0.4/x", false).ok).toBe(false);
  expect(normalizePrefix("https://[fd00::1]/x", false).ok).toBe(false);
  expect(normalizePrefix("https://u:p@hooks.acme.com", false).ok).toBe(false);
  expect(normalizePrefix("https://hooks.acme.com/?a=1", false).ok).toBe(false);
  expect(normalizePrefix("hooks.acme.com", false).ok).toBe(false);
});

test("the Console adds, lists and removes entries, admins only, and logs both", async () => {
  // Other files turn insecure callbacks on for their local servers; this
  // test is about the production rules.
  const insecure = process.env.QUIRNA_ALLOW_INSECURE_CALLBACKS;
  delete process.env.QUIRNA_ALLOW_INSECURE_CALLBACKS;
  try {
    await consoleFlow();
  } finally {
    if (insecure !== undefined) process.env.QUIRNA_ALLOW_INSECURE_CALLBACKS = insecure;
  }
});

async function consoleFlow() {
  const org = createOrg("Hooks");
  const group = createGroup(org.id, "ops");
  setDefaultPolicy(org.id, group.id, 1, false, 3600);
  const admin = createInvite(org.id, "admin@hooks.test", { role: "admin" });
  const approver = createInvite(org.id, "ap@hooks.test", { role: "approver" });
  addMember(group.id, approver.userId);
  const user = (userId: string) =>
    db.query(`SELECT * FROM users WHERE id = ?`).get(userId) as UserRow;
  const as = (userId: string) => issueSession(user(userId)).token;
  const call = (token: string, method: string, path: string, body?: unknown) =>
    handle(
      new Request(`http://quirna.test${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  const adminToken = as(admin.userId);

  const denied = await call(as(approver.userId), "POST", "/v1/dashboard/allowlist", {
    url_prefix: "https://hooks.acme.com/quirna",
  });
  expect(denied.status).toBe(403);

  const bad = await call(adminToken, "POST", "/v1/dashboard/allowlist", {
    url_prefix: "http://hooks.acme.com",
  });
  expect(bad.status).toBe(400);

  const added = await call(adminToken, "POST", "/v1/dashboard/allowlist", {
    url_prefix: "https://hooks.acme.com/quirna/",
    label: "Ledger sync",
  });
  expect(added.status).toBe(200);
  const { id } = (await added.json()) as { id: string };

  const dup = await call(adminToken, "POST", "/v1/dashboard/allowlist", {
    url_prefix: "https://hooks.acme.com/quirna",
  });
  expect(dup.status).toBe(409);

  // A request can now point its webhook there; a look-alike host cannot.
  const input = { kind: "refund", message: "Refund", requester_id: "bot", identifiers: {} };
  const ok = createApproval(org.id, { ...input, callback_url: "https://hooks.acme.com/quirna" });
  if ("error" in ok) throw new Error(ok.error);
  const spoof = createApproval(org.id, {
    ...input,
    callback_url: "https://hooks.acme.com.attacker.net/quirna",
  });
  expect("error" in spoof).toBe(true);

  const overview = (await (await call(adminToken, "GET", "/v1/dashboard/overview")).json()) as {
    allowlist: { id: string; label: string; url_prefix: string; last_delivery: unknown }[];
  };
  expect(overview.allowlist).toEqual([
    expect.objectContaining({
      id,
      label: "Ledger sync",
      url_prefix: "https://hooks.acme.com/quirna",
      last_delivery: expect.objectContaining({ state: "waiting" }),
    }),
  ]);

  expect((await call(adminToken, "DELETE", "/v1/dashboard/allowlist/ep_nope")).status).toBe(404);
  expect((await call(adminToken, "DELETE", `/v1/dashboard/allowlist/${id}`)).status).toBe(200);

  const events = db
    .query(`SELECT type FROM audit_events WHERE org_id = ? AND type LIKE 'allowlist.%'`)
    .all(org.id) as { type: string }[];
  expect(events.map((e) => e.type)).toEqual(["allowlist.added", "allowlist.removed"]);

  // With nothing allowlisted, the error says where to fix it.
  const none = createApproval(org.id, { ...input, callback_url: "https://hooks.acme.com/quirna" });
  expect("error" in none && none.error).toContain("Console under Webhooks");
}
