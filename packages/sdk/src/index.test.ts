import { expect, test } from "bun:test";
import { type Approval, Quirna, QuirnaError, verifyCallback } from "./index";

function approval(status: Approval["status"]): Approval {
  return {
    id: "apr_wait",
    org_id: "org_1",
    kind: "refund",
    identifiers: { refund_id: "re_1" },
    message: "Refund",
    requester_id: "support@example.com",
    requester_name: "Support",
    environment: "Production",
    tier: "elevated",
    status,
    callback_url: "http://127.0.0.1/hooks/quirna",
    created_at: new Date().toISOString(),
    timeout_at: new Date(Date.now() + 60_000).toISOString(),
    decided_at: status === "pending" ? null : new Date().toISOString(),
    decided_by: status === "pending" ? null : "usr_1",
    approved_count: status === "approved" ? 2 : 0,
    policy: {
      group_id: "grp_1",
      name: "Refunds",
      tier: "elevated",
      required_approvals: 2,
      requester_can_approve: false,
      timeout_seconds: 60,
    },
  };
}

/** Set env vars for one test, returning a function that puts them back. */
function withEnv(vars: Record<string, string | undefined>): () => void {
  const previous = new Map(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

test("QuirnaError is thrown on HTTP errors", async () => {
  const server = Bun.serve({
    port: 0,
    fetch() {
      return Response.json({ error: "unauthorized", code: "unauthorized" }, { status: 401 });
    },
  });
  const client = new Quirna({
    apiKey: "ck_test",
    baseUrl: `http://127.0.0.1:${server.port}`,
  });
  try {
    await client.approvals.get("apr_missing");
    throw new Error("expected QuirnaError");
  } catch (err) {
    expect(err).toBeInstanceOf(QuirnaError);
    expect((err as QuirnaError).status).toBe(401);
  } finally {
    server.stop();
  }
});

test("wait returns when the approval is no longer pending", async () => {
  let n = 0;
  const server = Bun.serve({
    port: 0,
    fetch() {
      n += 1;
      return Response.json(approval(n < 2 ? "pending" : "approved"));
    },
  });
  const client = new Quirna({
    apiKey: "ck_test",
    baseUrl: `http://127.0.0.1:${server.port}`,
  });
  const done = await client.approvals.wait("apr_wait", {
    intervalMs: 10,
    timeoutMs: 1000,
  });
  expect(done.status).toBe("approved");
  server.stop();
});

test("wait times out while still pending", async () => {
  const server = Bun.serve({
    port: 0,
    fetch() {
      return Response.json(approval("pending"));
    },
  });
  const client = new Quirna({
    apiKey: "ck_test",
    baseUrl: `http://127.0.0.1:${server.port}`,
  });
  try {
    await client.approvals.wait("apr_wait", { intervalMs: 5, timeoutMs: 20 });
    throw new Error("expected timeout");
  } catch (err) {
    expect(err).toBeInstanceOf(QuirnaError);
    expect((err as QuirnaError).code).toBe("wait_timeout");
  } finally {
    server.stop();
  }
});

test("verifyCallback is fail-closed without signed headers", async () => {
  await expect(verifyCallback("{}", new Headers(), { keys: [] })).rejects.toBeInstanceOf(
    QuirnaError,
  );
});

test("the base URL comes from the environment when not passed", async () => {
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      return Response.json({ ...approval("approved"), id: new URL(req.url).pathname });
    },
  });
  const restore = withEnv({ QUIRNA_BASE_URL: `http://127.0.0.1:${server.port}` });
  try {
    const decided = await new Quirna({ apiKey: "ck_test" }).approvals.get("apr_env");
    expect(decided.id).toBe("/v1/approvals/apr_env");
  } finally {
    restore();
    server.stop();
  }
});

test("an empty key fails at construction, not as a 401 on the first request", () => {
  // What `process.env.QUIRNA_API_KEY ?? ""` yields when the var is unset.
  // The key is never read from the environment for us; it is always passed.
  const restore = withEnv({ QUIRNA_API_KEY: "ck_should_be_ignored" });
  try {
    expect(() => new Quirna({ apiKey: "" })).toThrow(QuirnaError);
  } finally {
    restore();
  }
});

test("require creates then waits for a human decision", async () => {
  let created = false;
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      if (req.method === "POST") {
        created = true;
        return Response.json(approval("pending"));
      }
      return Response.json(approval("rejected"));
    },
  });
  const client = new Quirna({ apiKey: "ck_test", baseUrl: `http://127.0.0.1:${server.port}` });
  const decided = await client.approvals.require(
    { kind: "refund", identifiers: {}, message: "Refund", requester_id: "svc" },
    { intervalMs: 5, timeoutMs: 500 },
  );
  expect(created).toBe(true);
  expect(decided.status).toBe("rejected");
  server.stop();
});

test("require skips the wait when a policy auto-approved the request", async () => {
  let polls = 0;
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      if (req.method === "POST") return Response.json(approval("approved"));
      polls += 1;
      return Response.json(approval("approved"));
    },
  });
  const client = new Quirna({ apiKey: "ck_test", baseUrl: `http://127.0.0.1:${server.port}` });
  const decided = await client.approvals.require({
    kind: "refund",
    identifiers: {},
    message: "Refund",
    requester_id: "svc",
  });
  expect(decided.status).toBe("approved");
  expect(polls).toBe(0);
  server.stop();
});
