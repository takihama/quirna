import { expect, test } from "bun:test";
import { Checkpoint, CheckpointError, verifyCallback } from "./index";
import type { Approval } from "@checkpoint/shared";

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
    callback_url: "http://127.0.0.1/hooks/checkpoint",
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

test("CheckpointError is thrown on HTTP errors", async () => {
  const server = Bun.serve({
    port: 0,
    fetch() {
      return Response.json({ error: "unauthorized", code: "unauthorized" }, { status: 401 });
    },
  });
  const client = new Checkpoint({
    apiKey: "ck_test",
    baseUrl: `http://127.0.0.1:${server.port}`,
  });
  try {
    await client.approvals.get("apr_missing");
    throw new Error("expected CheckpointError");
  } catch (err) {
    expect(err).toBeInstanceOf(CheckpointError);
    expect((err as CheckpointError).status).toBe(401);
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
  const client = new Checkpoint({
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
  const client = new Checkpoint({
    apiKey: "ck_test",
    baseUrl: `http://127.0.0.1:${server.port}`,
  });
  try {
    await client.approvals.wait("apr_wait", { intervalMs: 5, timeoutMs: 20 });
    throw new Error("expected timeout");
  } catch (err) {
    expect(err).toBeInstanceOf(CheckpointError);
    expect((err as CheckpointError).code).toBe("wait_timeout");
  } finally {
    server.stop();
  }
});

test("verifyCallback is fail-closed without signed headers", async () => {
  await expect(
    verifyCallback("{}", new Headers(), { keys: [] }),
  ).rejects.toBeInstanceOf(CheckpointError);
});
