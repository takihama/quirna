import { expect, test } from "bun:test";
import type { WebhookBody } from "@quirna/shared";
import { verifyCallback } from "@quirna/sdk";
import {
  addAllowlist,
  addMember,
  createGroup,
  createOrg,
  setDefaultPolicy,
} from "./admin";
import { applyDecision, createApproval } from "./approvals";
import { createInvite } from "./auth";
import { deliverCallback } from "./callbacks";
import { jwks } from "./keys";

test("originator executes only after a verified signed callback", async () => {
  process.env.QUIRNA_ALLOW_INSECURE_CALLBACKS = "1";

  // Collected rather than held in a `let`: TypeScript cannot see the write
  // inside `fetch`, so a nullable local would narrow to `null` and type every
  // assertion below as `never`. The array also pins down *how many* callbacks
  // arrived, which is the thing that matters once delivery retries.
  const received: WebhookBody[] = [];
  const webhook = Bun.serve({
    port: 0,
    async fetch(req) {
      const raw = await req.text();
      received.push(
        await verifyCallback(raw, req.headers, {
          keys: (await jwks()).keys,
        }),
      );
      return Response.json({ ok: true });
    },
  });

  const org = createOrg("Flow");
  const group = createGroup(org.id, "ops");
  const alice = createInvite(org.id, "alice@flow.test");
  addMember(group.id, alice.userId);
  setDefaultPolicy(org.id, group.id, 1, false, 60);
  addAllowlist(org.id, `http://127.0.0.1:${webhook.port}/`);

  const created = createApproval(org.id, {
    kind: "refund",
    identifiers: { refund_id: "re_flow", amount: "50.00", currency: "USD" },
    message: "Refund re_flow",
    requester_id: "support@flow.test",
    callback_url: `http://127.0.0.1:${webhook.port}/hooks/quirna`,
  });
  if ("error" in created) throw new Error(created.error);

  expect(received).toHaveLength(0);

  const decided = applyDecision(
    {
      id: alice.userId,
      org_id: org.id,
      email: "alice@flow.test",
      created_at: "",
    },
    created.approval.id,
    "approved",
  );
  if ("error" in decided) throw new Error(decided.error);
  await deliverCallback(decided.approval);

  expect(received).toHaveLength(1);
  const callback = received[0];
  expect(callback?.decision).toBe("approved");
  expect(callback?.approval_id).toBe(created.approval.id);
  expect(callback?.identifiers.refund_id).toBe("re_flow");

  webhook.stop();
});

test("verifyCallback rejects a body without signature headers", async () => {
  await expect(
    verifyCallback(JSON.stringify({ event_id: "evt_1" }), new Headers(), {
      keys: [],
    }),
  ).rejects.toThrow("missing quirna signature headers");
});
