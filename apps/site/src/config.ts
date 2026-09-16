const env = Bun.env;

export const config = {
  get port() {
    return Number(env.SITE_PORT ?? 3002);
  },
  /**
   * Public origin of the API (https://api.quirna.com in production, the local
   * API in dev). Injected into index.html as window.QUIRNA_API_URL. The page
   * no longer posts anything itself (the waitlist form went with the dark
   * redesign, ADR-0022), but the value stays so a future form has it.
   */
  get apiUrl() {
    return env.QUIRNA_PUBLIC_API_URL ?? "http://127.0.0.1:3000";
  },
  /**
   * Where "Sign in" and "Start free" send people: the Console
   * (https://console.quirna.com in production, apps/dashboard on :3001 in
   * dev). Injected as window.QUIRNA_CONSOLE_URL; "Start free" appends
   * `?signup=1`, which the Console reads to open on the signup copy.
   */
  get consoleUrl() {
    return env.QUIRNA_CONSOLE_URL ?? "http://127.0.0.1:3001";
  },
};
