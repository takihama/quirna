import { checkpointClient, staleKeyHint } from "./client";
import { config } from "./config";

const requesterId = config.requesterId;
const checkpoint = checkpointClient();

const refundId = `re_${crypto.randomUUID().slice(0, 8)}`;
const amount = process.argv[2] ?? "50.00";

let approval;
try {
  approval = await checkpoint.approvals.create({
    kind: "refund",
    identifiers: {
      refund_id: refundId,
      amount,
      currency: "USD",
    },
    message: `Refund ${refundId} for ${amount} USD`,
    requester_id: requesterId,
  });
} catch (err) {
  staleKeyHint(err);
}

console.log(
  `[wait] created ${approval.id} for org ${approval.org_id} (${refundId}). Approve on the phone, then this process continues.`,
);
console.log(
  `[wait] Dashboard only lists this if you are signed into that org. Mint a key from dashboard Settings if .env is stale.`,
);

const done = await checkpoint.approvals.wait(approval.id, {
  intervalMs: 2000,
  timeoutMs: 15 * 60 * 1000,
});

if (done.status === "approved") {
  console.log(`[wait] executed refund ${refundId}`);
} else {
  console.log(`[wait] refund ${refundId} not executed: ${done.status}`);
  process.exit(1);
}
