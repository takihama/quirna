/**
 * Agent wants to pay → Quirna asks a human → the executor pays.
 *
 * Nothing here waits on the human. The agent's attempt ends once the approval
 * is requested; the process stays up only to serve the callback, and the
 * callback is what resumes the payment.
 */
import type { ApprovalStatus } from "@quirna/sdk";
import { config } from "./config";
import { pay, quote } from "./payments";
import { requestApproval } from "./quirna";
import { intents, type PaymentIntent, startServer } from "./server";
import * as ui from "./ui";

const server = startServer(config.port, (intent, event) =>
  settle(intent, event.decision === "approved", event.status),
);

async function settle(
  intent: PaymentIntent,
  approved: boolean,
  status: Exclude<ApprovalStatus, "pending">,
  byPolicy = false,
): Promise<void> {
  // Only a payment still waiting on a human may move, and only once.
  if (intent.status !== "awaiting_approval") return;
  intent.status = approved ? "executing" : "rejected";
  ui.stopWaiting();

  if (!approved) {
    await ui.step("❌", ui.red(status === "timed_out" ? "No answer in time" : "Payment rejected"));
    ui.detail("No funds were sent.");
    return finish();
  }

  await ui.step("✅", ui.green(byPolicy ? "Approved by policy" : "Approved by human"));
  await ui.step("⚡", "Executing x402 payment...");
  try {
    const result = await pay(intent.url, intent.quote.paymentRequired);
    intent.status = "completed";
    await ui.step("✅", ui.green(`${intent.quote.amount} sent`));
    ui.detail(`sepolia.basescan.org/tx/${result.tx}`);
    await ui.step("📦", ui.green("Resource unlocked"));
    ui.detail(preview(result.body, result.contentType));
    await ui.step("🤖", "Agent continues.");
  } catch (err) {
    intent.status = "failed";
    await ui.step("❌", ui.red("Payment failed"));
    ui.detail(err instanceof Error ? err.message : String(err));
  }
  return finish();
}

async function finish(): Promise<void> {
  await ui.footer();
  server.stop();
  process.exit(0);
}

function preview(body: string, contentType: string): string {
  const text = body.replace(/\s+/g, " ").trim();
  if (!text || contentType.includes("html")) return `${body.length} bytes received`;
  return text.length > 72 ? `${text.slice(0, 71)}…` : text;
}

ui.banner();

await ui.step("🤖", "Agent wants to access:");
ui.detail(config.resourceUrl);

const intent: PaymentIntent = {
  id: crypto.randomUUID(),
  status: "payment_required",
  url: config.resourceUrl,
  method: "GET",
  quote: await quote(config.resourceUrl),
};

await ui.step("💳", ui.bold("Payment required"));
ui.rows([
  ["Amount", ui.bold(intent.quote.amount)],
  ["Network", intent.quote.network],
  ["Recipient", ui.shortAddress(intent.quote.recipient)],
]);

const approval = await requestApproval(intent.id, intent.url, intent.quote);
intent.approvalId = approval.id;
intent.status = "awaiting_approval";
intents.set(approval.id, intent);

await ui.step("🔐", "Quirna approval requested");

if (approval.status !== "pending") {
  // A Policy decided without asking anyone; there is no human to wait for.
  await settle(intent, approval.status === "approved", approval.status, true);
} else if (intent.status === "awaiting_approval") {
  // Unless the callback already landed while the lines above were printing.
  ui.waiting("Waiting for human approval in Quirna...");
}
