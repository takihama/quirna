/**
 * Seeds the phone with the four requests drawn on the Claude Design canvas so
 * the app can be reviewed against the design with real data. Requires the
 * kind policies from `bun run cli bootstrap` (or create them in the dashboard):
 *
 *   treasury.withdraw    Large Withdrawal        critical   2 approvals   45 min
 *   iam.grant_temporary  Customer Data Access    elevated   1 approval   120 min
 *   comms.bulk_send      Bulk Communication      elevated   1 approval    90 min
 *   keys.rotate          Key Rotation            routine    1 approval    24 h
 *
 * Kinds without a policy fall back to the org default (routine).
 */
import type { CreateApprovalInput } from "@checkpoint/shared";
import { checkpointClient, staleKeyHint } from "./client";
import { config } from "./config";

const checkpoint = checkpointClient();
const domain = config.mailDomain;
const env = config.environment;

const requests: CreateApprovalInput[] = [
  {
    kind: "treasury.withdraw",
    message: "Withdraw 250,000 USDC",
    requester_id: `treasury-agent@${domain}`,
    requester_name: "Treasury Agent",
    environment: env,
    identifiers: {
      amount: "250,000.00 USDC",
      from: "Treasury Vault",
      to: "0x71F4a9C3e5B2d8a0f1C6b7E4D3a2951bC0dE792A",
      network: "Ethereum · mainnet",
      est_network_fee: "0.0042 ETH",
      nonce: "1284",
    },
  },
  {
    kind: "iam.grant_temporary",
    message: "Grant read access to production customer table",
    requester_id: `support-copilot@${domain}`,
    requester_name: "Support Copilot",
    environment: env,
    identifiers: {
      scope: "customers.profile · read",
      rows_in_scope: "1 (customer 88214)",
      duration: "30 minutes",
      requested_by: "ticket #40182",
      pii_fields: "email, plan, billing_country",
    },
  },
  {
    kind: "comms.bulk_send",
    message: "Send campaign to 48,200 customers",
    requester_id: `growth-agent@${domain}`,
    requester_name: "Growth Agent",
    environment: env,
    identifiers: {
      recipients: "48,200 customers",
      segment: "active · paid · non-EU",
      template: "pricing_update_sep",
      send_window: "Immediately",
      suppression_list: "applied · 1,940 removed",
    },
  },
  {
    kind: "keys.rotate",
    message: "Rotate API signing key",
    requester_id: `platform-ci@${domain}`,
    requester_name: "Platform CI",
    environment: "Staging",
    identifiers: {
      key: "sign_stg_04",
      algorithm: "Ed25519",
      overlap: "24 hours",
      consumers_affected: "0",
    },
  },
];

for (const input of requests) {
  try {
    const approval = await checkpoint.approvals.create(input);
    console.log(
      `[seed] ${approval.id}  ${approval.tier.padEnd(8)}  ${approval.policy.name.padEnd(22)}  ${approval.message}`,
    );
  } catch (err) {
    staleKeyHint(err);
  }
}

console.log("[seed] open the phone: the four requests are waiting in Pending.");
