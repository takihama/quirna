/**
 * Quirna authorizes; it never touches the wallet. All it learns about the
 * payment is what a human needs to see to say yes or no.
 */
import { type Approval, Quirna } from "@quirna/sdk";
import { config } from "./config";
import type { Quote } from "./payments";

const quirna = new Quirna({ apiKey: config.apiKey });

export function requestApproval(paymentId: string, url: string, quote: Quote): Promise<Approval> {
  return quirna.approvals.create({
    kind: "agent.payment",
    message: `Pay ${quote.amount} for an agent purchase`,
    identifiers: {
      amount: quote.amount,
      resource: url,
      recipient: quote.recipient,
      network: quote.network,
      payment_id: paymentId,
    },
    requester_id: "purchasing-agent",
    requester_name: "Purchasing Agent",
    environment: "Testnet",
    tier: "elevated",
    callback_url: config.callbackUrl,
  });
}
