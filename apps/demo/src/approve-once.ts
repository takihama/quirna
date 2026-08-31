const API = process.env.CHECKPOINT_API_URL ?? "http://127.0.0.1:3000";
const ADMIN = process.env.CHECKPOINT_ADMIN_TOKEN ?? "dev-admin";
const DEMO = process.env.DEMO_URL ?? "http://127.0.0.1:8787";
const orgId = process.env.CHECKPOINT_ORG_ID;
const email = "alice@demo.test";

if (!orgId) {
  console.error("set CHECKPOINT_ORG_ID from bootstrap");
  process.exit(1);
}

const invite = (await (
  await fetch(`${API}/v1/admin/invites`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${ADMIN}`,
    },
    body: JSON.stringify({ org_id: orgId, email }),
  })
).json()) as { inviteToken: string };

const claimed = (await (
  await fetch(`${API}/v1/auth/invite/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, invite_token: invite.inviteToken }),
  })
).json()) as { otp?: string };
if (!claimed.otp) throw new Error("dev OTP not returned");

const session = (await (
  await fetch(`${API}/v1/auth/otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, code: claimed.otp }),
  })
).json()) as { token: string };

const refund = (await (
  await fetch(`${DEMO}/refunds`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ amount: "50.00" }),
  })
).json()) as { approval_id: string; refund_id: string };

const challenge = (await (
  await fetch(`${API}/v1/approvals/${refund.approval_id}/challenge`, {
    method: "POST",
    headers: { authorization: `Bearer ${session.token}` },
  })
).json()) as { nonce: string };

await fetch(`${API}/v1/approvals/${refund.approval_id}/decide`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    authorization: `Bearer ${session.token}`,
  },
  body: JSON.stringify({ decision: "approved", nonce: challenge.nonce }),
});

await Bun.sleep(250);
const status = await (await fetch(`${DEMO}/refunds/${refund.refund_id}`)).json();
console.log({ refund_id: refund.refund_id, status });
if ((status as { status?: string }).status !== "executed") process.exit(1);
