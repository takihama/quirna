/**
 * Preloaded before every `bun test` (see bunfig.toml).
 *
 * Bun loads the repo's `.env` for `bun test` exactly as it does for `bun run`,
 * so a laptop with real credentials in `.env` runs a different suite than CI,
 * which has none — `ci.yml` says so in as many words: "Verified to pass with
 * no .env present". That difference is not theoretical. A test asserting that
 * a scheduled organization is refused a checkout passed locally, where Polar
 * is configured, and failed on the runner, where `createCheckout` answered
 * "billing is not configured" before it ever reached the check.
 *
 * So a test run starts from the environment CI has: none of ours. What a test
 * needs, it sets for itself — several already do, and they keep working,
 * because this runs once before any of them.
 */
const OURS = (key: string) => key.startsWith("QUIRNA_") || key === "RESEND_API_KEY";

const scrubbed: string[] = [];
for (const key of Object.keys(process.env)) {
  if (!OURS(key)) continue;
  scrubbed.push(key);
  delete process.env[key];
}

/**
 * Proof that this ran, for `config.test.ts` to assert against. The suite
 * cannot check the environment is clean by looking at it — by then other
 * files have set their own variables on purpose — so it checks the marker
 * instead. Not a QUIRNA_ name, or the loop above would eat it.
 */
process.env.__QUIRNA_TEST_ENV__ = JSON.stringify(scrubbed);

export {};
