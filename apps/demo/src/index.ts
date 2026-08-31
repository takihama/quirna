import { Checkpoint, verifyCallback } from "@checkpoint/sdk";
import type { WebhookBody } from "@checkpoint/shared";

const API = process.env.CHECKPOINT_API_URL ?? "http://127.0.0.1:3000";
const PORT = Number(process.env.DEMO_PORT ?? 8787);
const apiKey = process.env.CHECKPOINT_API_KEY;
const requesterId = process.env.CHECKPOINT_REQUESTER_ID ?? "support@demo.test";

if (!apiKey || apiKey.includes("…") || /[^\x21-\x7E]/.test(apiKey)) {
  console.error(
    "CHECKPOINT_API_KEY is missing or still the README placeholder (…).",
  );
  console.error(
    "Copy apiKey from the JSON printed by: CHECKPOINT_ADMIN_TOKEN=dev-admin bun run cli bootstrap",
  );
  process.exit(1);
}

const checkpoint = new Checkpoint({ apiKey, baseUrl: API });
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
    console.log(`[demo] executed refund ${refundId}`);
  } else {
    pending.set(refundId, { status: "failed", reason: body.decision });
    console.log(`[demo] refund ${refundId} not executed: ${body.decision}`);
  }
}

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/hooks/checkpoint") {
      const raw = await req.text();
      const body = await verifyCallback(raw, req.headers, API);
      executeRefund(body);
      return Response.json({ ok: true });
    }
    if (req.method === "POST" && url.pathname === "/refunds") {
      const input = (await req.json()) as {
        refund_id?: string;
        amount?: string;
        currency?: string;
      };
      const refundId = input.refund_id ?? `re_${crypto.randomUUID().slice(0, 8)}`;
      pending.set(refundId, { status: "pending_approval" });
      let approval;
      try {
        approval = await checkpoint.approvals.create({
          kind: "refund",
          identifiers: {
            refund_id: refundId,
            amount: input.amount ?? "50.00",
            currency: input.currency ?? "USD",
          },
          message: `Refund ${refundId} for ${input.amount ?? "50.00"} ${input.currency ?? "USD"}`,
          requester_id: requesterId,
          callback_url: `http://127.0.0.1:${PORT}/hooks/checkpoint`,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes("no default policy") || message === "unauthorized") {
          throw new Error(
            `${message}. Stale CHECKPOINT_API_KEY — Ctrl+C, then bun run demo (no CHECKPOINT_API_KEY= on the command line; bootstrap writes .env).`,
          );
        }
        throw err;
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

console.log(`demo originator listening on http://127.0.0.1:${PORT}`);

if (process.argv.includes("--request")) {
  const res = await fetch(`http://127.0.0.1:${PORT}/refunds`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amount: "50.00", currency: "USD" }),
  });
  console.log(await res.json());
}
