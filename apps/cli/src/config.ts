const env = Bun.env;

/** Local runs never send mail (QUIRNA_DEV=1), so any domain-shaped value works. */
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
  get adminToken() {
    return env.QUIRNA_ADMIN_TOKEN ?? "dev-admin";
  },
  get demoCallbackPrefix() {
    return env.QUIRNA_DEMO_CALLBACK_PREFIX ?? "http://127.0.0.1:8787/";
  },
  get resendApiKey() {
    return env.RESEND_API_KEY;
  },
  get inviteFrom() {
    return env.QUIRNA_INVITE_FROM ?? "Quirna <otp@quirna.com>";
  },
  get orgName() {
    return env.QUIRNA_ORG_NAME ?? "Northwind Labs";
  },
  get mailDomain() {
    return env.QUIRNA_MAIL_DOMAIN?.trim() || LOCAL_MAIL_DOMAIN;
  },
  get aliceEmail() {
    return mailbox("alice", env.QUIRNA_ALICE_EMAIL);
  },
  get bobEmail() {
    return mailbox("bob", env.QUIRNA_BOB_EMAIL);
  },
};
