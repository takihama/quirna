const env = Bun.env;

export const config = {
  get port() {
    return Number(env.SITE_PORT ?? 3002);
  },
  /**
   * Public origin of the API the browser should call for the waitlist form
   * (https://apps.quirna.com in production, the local API in dev). Injected
   * into index.html as window.QUIRNA_API_URL — the only server-side config
   * the static page needs.
   */
  get apiUrl() {
    return env.QUIRNA_PUBLIC_API_URL ?? "http://127.0.0.1:3000";
  },
};
