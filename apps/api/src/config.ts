const env = Bun.env;

function flag(value: string | undefined): boolean {
  return value === "1";
}

function splitOrigins(value: string): string[] {
  return value
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export const config = {
  get port() {
    return Number(env.PORT ?? 3000);
  },
  get isTest() {
    return env.BUN_TEST === "1" || process.argv.some((arg) => arg.includes(".test."));
  },
  get dbPath() {
    return this.isTest ? ":memory:" : (env.QUIRNA_DB_PATH ?? "data/quirna.sqlite");
  },
  /**
   * Minimum level written by `log.ts`: debug | info | warn | error | silent.
   * Tests default to silent so `bun test` output stays readable.
   */
  get logLevel(): "debug" | "info" | "warn" | "error" | "silent" {
    const value = env.QUIRNA_LOG_LEVEL;
    if (
      value === "debug" ||
      value === "info" ||
      value === "warn" ||
      value === "error" ||
      value === "silent"
    ) {
      return value;
    }
    return this.isTest ? "silent" : "info";
  },
  /** `json` (one object per line, for Coolify) or `pretty` (dev). Defaults by QUIRNA_DEV. */
  get logFormat(): "json" | "pretty" {
    const value = env.QUIRNA_LOG_FORMAT;
    if (value === "json" || value === "pretty") return value;
    return this.isDev ? "pretty" : "json";
  },
  get adminToken() {
    return env.QUIRNA_ADMIN_TOKEN;
  },
  get isDev() {
    return this.isTest || flag(env.QUIRNA_DEV) || flag(env.QUIRNA_DEV_OTP);
  },
  get printOtp() {
    return this.isDev;
  },
  get appScheme() {
    return env.QUIRNA_APP_SCHEME ?? "quirna";
  },
  get allowInsecureCallbacks() {
    return flag(env.QUIRNA_ALLOW_INSECURE_CALLBACKS);
  },
  get dashboardOrigins() {
    return splitOrigins(
      env.QUIRNA_DASHBOARD_ORIGINS ?? "http://127.0.0.1:3001,http://localhost:3001",
    );
  },
  /**
   * Origins of the public marketing site (apps/site — quirna.com). It only
   * ever calls POST /v1/waitlist, but the browser still needs CORS for it.
   */
  get siteOrigins() {
    return splitOrigins(env.QUIRNA_SITE_ORIGINS ?? "http://127.0.0.1:3002,http://localhost:3002");
  },
  /** Every browser origin allowed to call the API: console + site. */
  get corsOrigins() {
    return [...new Set([...this.dashboardOrigins, ...this.siteOrigins])];
  },
  /**
   * Where a new waitlist signup or Console beta request is forwarded by
   * email. Defaults to hello@quirna.com so a missing env var cannot silently
   * drop requests; set it to "" to store only. Delivery is best effort and
   * never blocks the signup.
   */
  get waitlistNotifyTo() {
    return env.QUIRNA_WAITLIST_NOTIFY_TO ?? "hello@quirna.com";
  },
  get waitlistRateLimit() {
    return Number(env.QUIRNA_WAITLIST_RATE_LIMIT ?? 10);
  },
  get waitlistRateWindowMs() {
    return Number(env.QUIRNA_WAITLIST_RATE_WINDOW_MS ?? 60 * 60_000);
  },
  /**
   * Where an internal operator alert goes (e.g. hello@quirna.com) — today
   * only the fair-use mark in `plans.ts`. Falls back to the waitlist address
   * because in practice they are the same inbox; empty = log only.
   */
  get operatorNotifyTo() {
    return env.QUIRNA_OPERATOR_NOTIFY_TO ?? this.waitlistNotifyTo;
  },
  /**
   * Requests per rolling 30 days past which an org on an *unlimited* plan is
   * worth a conversation (ADR-0009). Not a limit and never shown to the
   * customer: the plan stays unmetered, this only tells us.
   */
  get fairUseRequests() {
    return Number(env.QUIRNA_FAIR_USE_REQUESTS ?? 5_000);
  },
  /**
   * Absolute requests-per-window ceiling for unlimited plans, where the abuse
   * guard finally refuses. Unmetered is not unbounded: one runaway integration
   * must not fill the SQLite file (ADR-0021).
   */
  get unlimitedRequestCeiling() {
    return Number(env.QUIRNA_UNLIMITED_REQUEST_CEILING ?? 50_000);
  },
  get resendApiKey() {
    return env.RESEND_API_KEY;
  },
  get inviteFrom() {
    return env.QUIRNA_INVITE_FROM ?? "Quirna <otp@quirna.com>";
  },
  get signingPrivateJwk() {
    return env.QUIRNA_SIGNING_PRIVATE_JWK;
  },
  get signingKid() {
    return env.QUIRNA_SIGNING_KID ?? "env";
  },
  /**
   * Optional JSON array of public-only JWKs (each with `kid`) retained in JWKS
   * after their private half is gone — e.g. `k_2026-09-10` after the UpCloud
   * loss. Prefer restoring `platform_keys` from the Sep-18 snapshot; this env
   * is the belt-and-suspenders inject path. See `docs/mint-signing-kid.md`.
   */
  get signingHistoricalPublicJwks() {
    return env.QUIRNA_SIGNING_HISTORICAL_PUBLIC_JWKS;
  },
  get apiKeyRateLimit() {
    return Number(env.QUIRNA_API_KEY_RATE_LIMIT ?? 60);
  },
  get apiKeyRateWindowMs() {
    return Number(env.QUIRNA_API_KEY_RATE_WINDOW_MS ?? 60_000);
  },
  get slackRateLimit() {
    return Number(env.QUIRNA_SLACK_RATE_LIMIT ?? 20);
  },
  get slackRateWindowMs() {
    return Number(env.QUIRNA_SLACK_RATE_WINDOW_MS ?? 60_000);
  },
  /**
   * Per-IP limit shared by the public, unauthenticated auth endpoints
   * (otp/request, otp verify, magic, google) — each gets its own bucket via
   * `checkRateLimit`'s namespacing, but the same limit/window, since they're
   * all the same shape of risk: an anonymous caller spamming mail sends or
   * guessing codes.
   */
  get authRateLimit() {
    return Number(env.QUIRNA_AUTH_RATE_LIMIT ?? 20);
  },
  get authRateWindowMs() {
    return Number(env.QUIRNA_AUTH_RATE_WINDOW_MS ?? 10 * 60_000);
  },
  /** The one Slack App's signing secret — shared by every workspace that installs it. */
  get slackSigningSecret() {
    return env.QUIRNA_SLACK_SIGNING_SECRET;
  },
  get slackClientId() {
    return env.QUIRNA_SLACK_CLIENT_ID;
  },
  get slackClientSecret() {
    return env.QUIRNA_SLACK_CLIENT_SECRET;
  },
  /** Public origin this API is reachable at, used to build the OAuth redirect_uri (e.g. an ngrok URL in dev). */
  get publicBaseUrl() {
    return env.QUIRNA_PUBLIC_URL ?? `http://localhost:${this.port}`;
  },
  /**
   * The Google OAuth "Web application" client id whose ID tokens we accept
   * for Sign in with Google. Public (not a secret) — Google Identity
   * Services puts it in the dashboard's page source. Its ID tokens are
   * verified against Google's own JWKS, so no client secret is needed here.
   */
  get googleClientId() {
    return env.QUIRNA_GOOGLE_CLIENT_ID;
  },
  /**
   * Polar, the merchant of record (ADR-0009, ZUR-29). An organization access
   * token with checkouts, subscriptions, customers, members and
   * customer_sessions scopes. Unset = billing is off: the Console shows the
   * plan but offers no checkout.
   */
  get polarAccessToken() {
    return env.QUIRNA_POLAR_ACCESS_TOKEN;
  },
  /** The `whsec_…` secret of the webhook endpoint registered in Polar. */
  get polarWebhookSecret() {
    return env.QUIRNA_POLAR_WEBHOOK_SECRET;
  },
  /** The Team product (seat-based, USD 18 per seat per month). */
  get polarProductId() {
    return env.QUIRNA_POLAR_PRODUCT_ID;
  },
  /**
   * `sandbox` unless told otherwise, so a deploy that forgets this variable
   * fails against the wrong API instead of charging real cards by accident.
   */
  get polarApiBase() {
    return env.QUIRNA_POLAR_SERVER === "production"
      ? "https://api.polar.sh"
      : "https://sandbox-api.polar.sh";
  },
};
