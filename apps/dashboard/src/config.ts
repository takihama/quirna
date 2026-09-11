const env = Bun.env;

export const config = {
  get port() {
    return Number(env.DASHBOARD_PORT ?? 3001);
  },
  /**
   * The Google OAuth "Web application" client id shown to Google Identity
   * Services on the login page. Public (not a secret) — served straight
   * into index.html so a deployment need only set one env var. The API
   * verifies the resulting ID token against its own QUIRNA_GOOGLE_CLIENT_ID
   * (see apps/api/src/config.ts), which must match this one.
   */
  get googleClientId() {
    return env.QUIRNA_GOOGLE_CLIENT_ID ?? "";
  },
  /**
   * Public origin of the API the browser should call (https://api.quirna.com
   * in production, the local API in dev). Injected into index.html as
   * window.QUIRNA_API_URL, same pattern as apps/site/src/config.ts. Without
   * this, the static page falls back to app.js's http://127.0.0.1:3000
   * default, which only works if a browser's localStorage happens to
   * override it — every real deployment needs this set.
   */
  get apiUrl() {
    return env.QUIRNA_API_URL ?? "http://127.0.0.1:3000";
  },
};
