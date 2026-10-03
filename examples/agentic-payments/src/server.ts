import { verifyCallback, type WebhookBody } from "@quirna/sdk";
import type { Quote } from "./payments";
import * as ui from "./ui";

export type PaymentStatus =
  | "payment_required"
  | "awaiting_approval"
  | "executing"
  | "completed"
  | "rejected"
  | "failed";

export type PaymentIntent = {
  id: string;
  approvalId?: string;
  status: PaymentStatus;
  url: string;
  method: "GET";
  quote: Quote;
};

/** Payments waiting on a human, by Quirna approval id. Memory is enough for a demo. */
export const intents = new Map<string, PaymentIntent>();

/** Quirna retries a callback until it gets a 2xx, under the same event id. */
const processed = new Set<string>();

export function startServer(
  port: number,
  onDecision: (intent: PaymentIntent, event: WebhookBody) => void,
) {
  return Bun.serve({
    port,
    async fetch(req) {
      const { pathname } = new URL(req.url);
      if (req.method !== "POST" || pathname !== "/webhooks/quirna") {
        return new Response("not found", { status: 404 });
      }
      // The signature covers the exact bytes, so read them before parsing.
      const raw = await req.text();
      let event: WebhookBody;
      try {
        event = await verifyCallback(raw, req.headers);
      } catch {
        ui.warn("Ignored a callback that is not signed by Quirna");
        return new Response("invalid signature", { status: 401 });
      }
      if (!processed.has(event.event_id)) {
        processed.add(event.event_id);
        const intent = intents.get(event.approval_id);
        // Acknowledge first and pay after: a slow chain must not make Quirna retry.
        if (intent) queueMicrotask(() => onDecision(intent, event));
      }
      return Response.json({ ok: true });
    },
  });
}
