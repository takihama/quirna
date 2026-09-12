import type { Approval } from "@quirna/shared";
import { quirnaClient, staleKeyHint } from "./client";
import { config } from "./config";

const requesterId = config.requesterId;
const quirna = quirnaClient();

const refundId = `re_${crypto.randomUUID().slice(0, 8)}`;
const amount = process.argv[2] ?? "50.00";

let approval: Approval;
try {
  approval = await quirna.approvals.create({
    kind: "refund",
    identifiers: {
      refund_id: refundId,
      amount,
      currency: "USD",
      customer: "cus_71204",
    },
    // `message` is the headline on the phone: keep it short and imperative.
    message: `Refund ${amount} USD to customer 71204`,
    requester_id: requesterId,
    requester_name: "Billing Agent",
    environment: config.environment,
  });
} catch (err) {
  staleKeyHint(err);
}

console.log(
  `[wait] created ${approval.id} (${approval.tier}, ${approval.policy.name}) for org ${approval.org_id}. Decide on the phone; this process continues when it is terminal.`,
);
console.log(
  `[wait] Dashboard only lists this if you are signed into that org. Mint a key from dashboard Settings if .env is stale.`,
);

const done = await quirna.approvals.wait(approval.id, {
  intervalMs: 2000,
  timeoutMs: 15 * 60 * 1000,
});

if (done.status === "approved") {
  console.log(`[wait] executed refund ${refundId}`);
} else {
  console.log(`[wait] refund ${refundId} not executed: ${done.status}`);
  process.exit(1);
}
