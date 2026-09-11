/**
 * Fail closed at boot: in production, any local-dev flag is a misconfiguration
 * the API must refuse to run with, not silently honor.
 *
 * Why: with `QUIRNA_DEV=1` (or `QUIRNA_DEV_OTP=1`) `deliverOtp` returns the
 * login code in the JSON body instead of emailing it — a complete auth bypass
 * for anyone who knows an email, with nothing in the logs to distinguish it
 * from normal operation. `.env.example` ships `QUIRNA_DEV=1` for local work,
 * so one copy-paste into the deploy's environment would turn it on. A deploy
 * that crashes is a far better outcome than one that is silently open.
 */

/** Flags that only make sense on a developer's machine. */
const DEV_ONLY_FLAGS = ["QUIRNA_DEV", "QUIRNA_DEV_OTP"] as const;

export function isProductionEnv(env: Record<string, string | undefined>): boolean {
  return env.NODE_ENV === "production";
}

/**
 * Returns the reason the process must not start, or null when it's safe.
 * Pure so it can be tested without touching the real environment.
 */
export function productionBootError(
  env: Record<string, string | undefined>,
): string | null {
  if (!isProductionEnv(env)) return null;
  const set = DEV_ONLY_FLAGS.filter((name) => env[name] === "1");
  if (set.length === 0) return null;
  return (
    `refusing to start: NODE_ENV=production but ${set.map((n) => `${n}=1`).join(", ")} ` +
    `is set. These flags print OTP codes and return them in API responses — ` +
    `an authentication bypass. Unset them (or set them to 0) and redeploy.`
  );
}

/** Log the reason and exit non-zero if the environment is unsafe. */
export function assertSafeToBoot(env: Record<string, string | undefined>): void {
  const error = productionBootError(env);
  if (error === null) return;
  console.error(`quirna api: ${error}`);
  process.exit(1);
}
