const env = Bun.env;

function flag(value: string | undefined): boolean {
  return value === "1";
}

export const config = {
  get port() {
    return Number(env.PORT ?? 3000);
  },
  get isTest() {
    return (
      env.BUN_TEST === "1" || process.argv.some((arg) => arg.includes(".test."))
    );
  },
  get dbPath() {
    return this.isTest
      ? ":memory:"
      : (env.CHECKPOINT_DB_PATH ?? "data/checkpoint.sqlite");
  },
  get adminToken() {
    return env.CHECKPOINT_ADMIN_TOKEN;
  },
  get isDev() {
    return this.isTest || flag(env.CHECKPOINT_DEV) || flag(env.CHECKPOINT_DEV_OTP);
  },
  get printOtp() {
    return this.isDev;
  },
  get appScheme() {
    return env.CHECKPOINT_APP_SCHEME ?? "checkpoint";
  },
  get allowInsecureCallbacks() {
    return flag(env.CHECKPOINT_ALLOW_INSECURE_CALLBACKS);
  },
  get dashboardOrigins() {
    return (
      env.CHECKPOINT_DASHBOARD_ORIGINS ??
      "http://127.0.0.1:3001,http://localhost:3001"
    )
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean);
  },
  get resendApiKey() {
    return env.RESEND_API_KEY;
  },
  get inviteFrom() {
    return (
      env.CHECKPOINT_INVITE_FROM ?? "Checkpoint <otp@dbboardly.com>"
    );
  },
  get signingPrivateJwk() {
    return env.CHECKPOINT_SIGNING_PRIVATE_JWK;
  },
  get signingKid() {
    return env.CHECKPOINT_SIGNING_KID ?? "env";
  },
  get apiKeyRateLimit() {
    return Number(env.CHECKPOINT_API_KEY_RATE_LIMIT ?? 60);
  },
  get apiKeyRateWindowMs() {
    return Number(env.CHECKPOINT_API_KEY_RATE_WINDOW_MS ?? 60_000);
  },
  get slackRateLimit() {
    return Number(env.CHECKPOINT_SLACK_RATE_LIMIT ?? 20);
  },
  get slackRateWindowMs() {
    return Number(env.CHECKPOINT_SLACK_RATE_WINDOW_MS ?? 60_000);
  },
  /** The one Slack App's signing secret — shared by every workspace that installs it. */
  get slackSigningSecret() {
    return env.CHECKPOINT_SLACK_SIGNING_SECRET;
  },
  get slackClientId() {
    return env.CHECKPOINT_SLACK_CLIENT_ID;
  },
  get slackClientSecret() {
    return env.CHECKPOINT_SLACK_CLIENT_SECRET;
  },
  /** Public origin this API is reachable at, used to build the OAuth redirect_uri (e.g. an ngrok URL in dev). */
  get publicBaseUrl() {
    return env.CHECKPOINT_PUBLIC_URL ?? `http://localhost:${this.port}`;
  },
  /**
   * The Google OAuth "Web application" client id whose ID tokens we accept
   * for Sign in with Google. Public (not a secret) — Google Identity
   * Services puts it in the dashboard's page source. Its ID tokens are
   * verified against Google's own JWKS, so no client secret is needed here.
   */
  get googleClientId() {
    return env.CHECKPOINT_GOOGLE_CLIENT_ID;
  },
};
