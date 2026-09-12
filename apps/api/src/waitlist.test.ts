import { beforeEach, expect, test } from "bun:test";
import { db } from "./db";
import { resetRateLimits } from "./rate-limit";
import { handle } from "./routes";
import { joinWaitlist, listWaitlist } from "./waitlist";

// config.adminToken reads Bun.env lazily, so this works without a .env file.
Bun.env.QUIRNA_ADMIN_TOKEN ??= "test-admin";
const ADMIN_TOKEN = Bun.env.QUIRNA_ADMIN_TOKEN;

beforeEach(() => {
  db.exec(`DELETE FROM waitlist`);
  resetRateLimits();
});

function post(body: unknown, headers: Record<string, string> = {}) {
  return handle(
    new Request("http://api.test/v1/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

test("stores a signup and returns 201", async () => {
  const res = await post({
    name: "Dana Kessler",
    email: "Dana@Acme.com",
    company: "Acme Payments",
  });
  expect(res.status).toBe(201);
  const rows = listWaitlist();
  expect(rows).toHaveLength(1);
  expect(rows[0]!.email).toBe("dana@acme.com");
  expect(rows[0]!.name).toBe("Dana Kessler");
  expect(rows[0]!.company).toBe("Acme Payments");
});

test("rejects a missing or malformed email", async () => {
  expect((await post({ name: "Nobody" })).status).toBe(400);
  expect((await post({ email: "not-an-email" })).status).toBe(400);
  expect(listWaitlist()).toHaveLength(0);
});

test("the same email twice is one row, refreshed, with 200", async () => {
  await post({ email: "dana@acme.com", name: "Dana" });
  const second = await post({ email: "dana@acme.com", name: "Dana Kessler", company: "Acme" });
  expect(second.status).toBe(200);
  const rows = listWaitlist();
  expect(rows).toHaveLength(1);
  expect(rows[0]!.name).toBe("Dana Kessler");
  expect(rows[0]!.company).toBe("Acme");
});

test("a blank field on a repeat signup does not erase the stored one", () => {
  joinWaitlist({ email: "dana@acme.com", name: "Dana", company: "Acme" });
  joinWaitlist({ email: "dana@acme.com" });
  expect(listWaitlist()[0]).toMatchObject({ name: "Dana", company: "Acme" });
});

test("rate limits per client address", async () => {
  const limit = 10;
  for (let i = 0; i < limit; i++) {
    const res = await post({ email: `p${i}@example.com` }, { "x-forwarded-for": "10.0.0.1" });
    expect(res.status).toBe(201);
  }
  const blocked = await post({ email: "late@example.com" }, { "x-forwarded-for": "10.0.0.1" });
  expect(blocked.status).toBe(429);
  expect(blocked.headers.get("retry-after")).toBeTruthy();
  const other = await post({ email: "other@example.com" }, { "x-forwarded-for": "10.0.0.2" });
  expect(other.status).toBe(201);
});

test("answers CORS for the site origin", async () => {
  const res = await handle(
    new Request("http://api.test/v1/waitlist", {
      method: "OPTIONS",
      headers: { origin: "http://localhost:3002" },
    }),
  );
  expect(res.status).toBe(204);
  expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:3002");
});

test("admin can list the waitlist", async () => {
  joinWaitlist({ email: "dana@acme.com", name: "Dana" });
  const denied = await handle(new Request("http://api.test/v1/admin/waitlist"));
  expect(denied.status).toBe(401);
  const res = await handle(
    new Request("http://api.test/v1/admin/waitlist", {
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
    }),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { entries: { email: string }[] };
  expect(body.entries.map((e) => e.email)).toEqual(["dana@acme.com"]);
});
