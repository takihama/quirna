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
 *
 * Production also requires a pinned signing private JWK and a non-default kid.
 * Without them the API would mint a key into SQLite (`source: generated`),
 * and losing the disk would make every Decision unverifiable (ADR-0016).
 * After the UpCloud loss there is no saved copy of `k_2026-09-10`'s private
 * half — see `docs/mint-signing-kid.md`.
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
export function productionBootError(env: Record<string, string | undefined>): string | null {
  if (!isProductionEnv(env)) return null;

  const set = DEV_ONLY_FLAGS.filter((name) => env[name] === "1");
  if (set.length > 0) {
    return (
      `refusing to start: NODE_ENV=production but ${set.map((n) => `${n}=1`).join(", ")} ` +
      `is set. These flags print OTP codes and return them in API responses — ` +
      `an authentication bypass. Unset them (or set them to 0) and redeploy.`
    );
  }

  const privateJwk = env.QUIRNA_SIGNING_PRIVATE_JWK?.trim();
  if (!privateJwk) {
    return (
      "refusing to start: NODE_ENV=production requires QUIRNA_SIGNING_PRIVATE_JWK. " +
      "Without it the API would mint a signing key into SQLite; losing the disk " +
      "would make every Decision unverifiable. Mint a new kid per docs/mint-signing-kid.md " +
      "and set both QUIRNA_SIGNING_PRIVATE_JWK and QUIRNA_SIGNING_KID in Coolify."
    );
  }

  const kid = env.QUIRNA_SIGNING_KID?.trim();
  if (!kid || kid === "env") {
    return (
      "refusing to start: NODE_ENV=production requires QUIRNA_SIGNING_KID set to a " +
      'dated kid (k_YYYY-MM-DD), not the default "env". Reusing a kid for a new ' +
      "key shadows the old public half in JWKS and breaks historical verification. " +
      "See docs/mint-signing-kid.md."
    );
  }

  return null;
}

/** Log the reason and exit non-zero if the environment is unsafe. */
export function assertSafeToBoot(env: Record<string, string | undefined>): void {
  const error = productionBootError(env);
  if (error === null) return;
  console.error(`quirna api: ${error}`);
  process.exit(1);
}
