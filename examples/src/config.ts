const env = Bun.env;

/**
 * Local runs need no real mailbox: with QUIRNA_DEV=1 the API prints OTPs
 * and enroll links to its terminal, so the domain only has to look like one.
 */
const LOCAL_MAIL_DOMAIN = "quirna.local";

function mailbox(local: string, explicit?: string): string {
  if (explicit?.trim()) return explicit.trim().toLowerCase();
  const domain = env.QUIRNA_MAIL_DOMAIN?.trim() || LOCAL_MAIL_DOMAIN;
  return `${local}@${domain}`;
}

export const config = {
  get apiUrl() {
    return env.QUIRNA_API_URL ?? "http://127.0.0.1:3000";
  },
  get apiKey() {
    return env.QUIRNA_API_KEY;
  },
  get adminToken() {
    return env.QUIRNA_ADMIN_TOKEN ?? "dev-admin";
  },
  get orgId() {
    return env.QUIRNA_ORG_ID;
  },
  get aliceEmail() {
    return mailbox("alice", env.QUIRNA_ALICE_EMAIL);
  },
  get bobEmail() {
    return mailbox("bob", env.QUIRNA_BOB_EMAIL);
  },
  get requesterId() {
    return mailbox("support", env.QUIRNA_REQUESTER_ID);
  },
  /** Label shown on the phone under "Environment". */
  get environment() {
    return env.QUIRNA_ENVIRONMENT ?? "Production";
  },
  get port() {
    return Number(env.EXAMPLE_PORT ?? env.DEMO_PORT ?? 8787);
  },
  get mailDomain() {
    return env.QUIRNA_MAIL_DOMAIN?.trim() || LOCAL_MAIL_DOMAIN;
  },
};
