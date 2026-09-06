const env = Bun.env;

/**
 * Local runs need no real mailbox: with CHECKPOINT_DEV=1 the API prints OTPs
 * and enroll links to its terminal, so the domain only has to look like one.
 */
const LOCAL_MAIL_DOMAIN = "checkpoint.local";

function mailbox(local: string, explicit?: string): string {
  if (explicit?.trim()) return explicit.trim().toLowerCase();
  const domain = env.CHECKPOINT_MAIL_DOMAIN?.trim() || LOCAL_MAIL_DOMAIN;
  return `${local}@${domain}`;
}

export const config = {
  get apiUrl() {
    return env.CHECKPOINT_API_URL ?? "http://127.0.0.1:3000";
  },
  get apiKey() {
    return env.CHECKPOINT_API_KEY;
  },
  get adminToken() {
    return env.CHECKPOINT_ADMIN_TOKEN ?? "dev-admin";
  },
  get orgId() {
    return env.CHECKPOINT_ORG_ID;
  },
  get aliceEmail() {
    return mailbox("alice", env.CHECKPOINT_ALICE_EMAIL);
  },
  get bobEmail() {
    return mailbox("bob", env.CHECKPOINT_BOB_EMAIL);
  },
  get requesterId() {
    return mailbox("support", env.CHECKPOINT_REQUESTER_ID);
  },
  /** Label shown on the phone under "Environment". */
  get environment() {
    return env.CHECKPOINT_ENVIRONMENT ?? "Production";
  },
  get port() {
    return Number(env.EXAMPLE_PORT ?? env.DEMO_PORT ?? 8787);
  },
  get mailDomain() {
    return env.CHECKPOINT_MAIL_DOMAIN?.trim() || LOCAL_MAIL_DOMAIN;
  },
};
