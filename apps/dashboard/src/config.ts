const env = Bun.env;

export const config = {
  get port() {
    return Number(env.DASHBOARD_PORT ?? 3001);
  },
  /**
   * The Google OAuth "Web application" client id shown to Google Identity
   * Services on the login page. Public (not a secret) — served straight
   * into index.html so a deployment need only set one env var. The API
   * verifies the resulting ID token against its own CHECKPOINT_GOOGLE_CLIENT_ID
   * (see apps/api/src/config.ts), which must match this one.
   */
  get googleClientId() {
    return env.CHECKPOINT_GOOGLE_CLIENT_ID ?? "";
  },
};
