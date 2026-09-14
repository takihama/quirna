import { verifyCallback } from "@quirna/sdk";
import type { Approval, WebhookBody } from "@quirna/shared";
import { API, quirnaClient, staleKeyHint } from "./client";
import { config } from "./config";

const PORT = config.port;
const requesterId = config.requesterId;
const quirna = quirnaClient();
const processed = new Set<string>();
const pending = new Map<
  string,
  { status: "pending_approval" | "executed" | "failed"; reason?: string }
>();

function executeRefund(body: WebhookBody): void {
  if (processed.has(body.event_id)) return;
  processed.add(body.event_id);
  const refundId = body.identifiers.refund_id ?? body.approval_id;
  if (body.decision === "approved") {
    pending.set(refundId, { status: "executed" });
    console.log(
      `[webhook] executed refund ${refundId} (${body.tier}, ${body.environment ?? "no environment"}, decided by ${body.decided_by})`,
    );
  } else {
    pending.set(refundId, { status: "failed", reason: body.decision });
    console.log(`[webhook] refund ${refundId} not executed: ${body.decision}`);
  }
}

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/hooks/quirna") {
      const raw = await req.text();
      try {
        const body = await verifyCallback(raw, req.headers, API); // API: local dev server
        executeRefund(body);
        return Response.json({ ok: true });
      } catch (err) {
        const message = err instanceof Error ? err.message : "invalid callback";
        console.error(`[webhook] rejected unsigned or invalid callback: ${message}`);
        return Response.json({ error: message }, { status: 401 });
      }
    }
    if (req.method === "POST" && url.pathname === "/refunds") {
      const input = (await req.json()) as {
        refund_id?: string;
        amount?: string;
        currency?: string;
      };
      const refundId = input.refund_id ?? `re_${crypto.randomUUID().slice(0, 8)}`;
      pending.set(refundId, { status: "pending_approval" });
      let approval: Approval;
      try {
        approval = await quirna.approvals.create({
          kind: "refund",
          identifiers: {
            refund_id: refundId,
            amount: input.amount ?? "50.00",
            currency: input.currency ?? "USD",
          },
          message: `Refund ${input.amount ?? "50.00"} ${input.currency ?? "USD"}`,
          requester_id: requesterId,
          requester_name: "Billing Agent",
          environment: config.environment,
          callback_url: `http://127.0.0.1:${PORT}/hooks/quirna`,
        });
      } catch (err) {
        staleKeyHint(err);
      }
      return Response.json(
        { refund_id: refundId, status: "pending_approval", approval_id: approval.id },
        { status: 202 },
      );
    }
    if (req.method === "GET" && url.pathname.startsWith("/refunds/")) {
      const refundId = url.pathname.slice("/refunds/".length);
      return Response.json(pending.get(refundId) ?? { error: "not found" });
    }
    return new Response("not found", { status: 404 });
  },
});

console.log(`webhook originator listening on http://127.0.0.1:${PORT}`);
