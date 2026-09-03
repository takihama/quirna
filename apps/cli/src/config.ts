const env = Bun.env;

function mailbox(local: string, explicit?: string): string {
  if (explicit?.trim()) return explicit.trim().toLowerCase();
  const domain = env.CHECKPOINT_MAIL_DOMAIN?.trim();
  if (!domain) {
    throw new Error("set CHECKPOINT_MAIL_DOMAIN");
  }
  return `${local}@${domain}`;
}

export const config = {
  get apiUrl() {
    return env.CHECKPOINT_API_URL ?? "http://127.0.0.1:3000";
  },
  get adminToken() {
    return env.CHECKPOINT_ADMIN_TOKEN ?? "dev-admin";
  },
  get demoCallbackPrefix() {
    return env.CHECKPOINT_DEMO_CALLBACK_PREFIX ?? "http://127.0.0.1:8787/";
  },
  get resendApiKey() {
    return env.RESEND_API_KEY;
  },
  get inviteFrom() {
    return env.CHECKPOINT_INVITE_FROM ?? "Checkpoint <otp@dbboardly.com>";
  },
  get orgName() {
    return env.CHECKPOINT_ORG_NAME ?? "Checkpoint";
  },
  get mailDomain() {
    const domain = env.CHECKPOINT_MAIL_DOMAIN?.trim();
    if (!domain) throw new Error("set CHECKPOINT_MAIL_DOMAIN");
    return domain;
  },
  get aliceEmail() {
    return mailbox("alice", env.CHECKPOINT_ALICE_EMAIL);
  },
  get bobEmail() {
    return mailbox("bob", env.CHECKPOINT_BOB_EMAIL);
  },
};
