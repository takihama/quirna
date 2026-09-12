import type { Approval } from "@quirna/shared";
import { quirnaClient, staleKeyHint } from "./client";
import { config } from "./config";

const API = config.apiUrl;
const ADMIN = config.adminToken;
const orgId = config.orgId;

if (!orgId) {
  console.error("set QUIRNA_ORG_ID from bootstrap");
  process.exit(1);
}

const quirna = quirnaClient();

async function sessionFor(email: string): Promise<string> {
  const invite = (await (
    await fetch(`${API}/v1/admin/invites`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${ADMIN}`,
      },
      body: JSON.stringify({ org_id: orgId, email, send_otp: false }),
    })
  ).json()) as { inviteToken?: string; error?: string };
  if (!invite.inviteToken) {
    throw new Error(invite.error ?? `invite failed for ${email}`);
  }

  const claimed = (await (
    await fetch(`${API}/v1/auth/invite/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, invite_token: invite.inviteToken }),
    })
  ).json()) as { token?: string; error?: string };
  if (!claimed.token) {
    throw new Error(claimed.error ?? `claim failed for ${email}`);
  }
  return claimed.token;
}

async function approve(token: string, approvalId: string): Promise<void> {
  const challenge = (await (
    await fetch(`${API}/v1/approvals/${approvalId}/challenge`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    })
  ).json()) as { nonce?: string; error?: string };
  if (!challenge.nonce) {
    throw new Error(challenge.error ?? "challenge failed");
  }

  const decided = await fetch(`${API}/v1/approvals/${approvalId}/decide`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ decision: "approved", nonce: challenge.nonce }),
  });
  if (!decided.ok) {
    const body = (await decided.json()) as { error?: string };
    throw new Error(body.error ?? `decide failed: ${decided.status}`);
  }
}

const alice = await sessionFor(config.aliceEmail);
const bob = await sessionFor(config.bobEmail);

let approval: Approval;
try {
  approval = await quirna.approvals.create({
    kind: "refund",
    identifiers: {
      refund_id: `re_${crypto.randomUUID().slice(0, 8)}`,
      amount: "50.00",
      currency: "USD",
    },
    message: "Refund 50.00 USD",
    requester_id: config.requesterId,
    requester_name: "Billing Agent",
    environment: config.environment,
  });
} catch (err) {
  staleKeyHint(err);
}

await approve(alice, approval.id);
const afterAlice = await quirna.approvals.get(approval.id);
if (afterAlice.status === "pending") {
  await approve(bob, approval.id);
}

const done = await quirna.approvals.wait(approval.id, {
  intervalMs: 50,
  timeoutMs: 5000,
});
console.log({ approval_id: done.id, status: done.status });
if (done.status !== "approved") process.exit(1);
