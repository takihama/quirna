/**
 * Everything the demo reads from the environment, checked once before the
 * first line of the story prints. Bun loads `.env` from the working directory.
 */
const env = Bun.env;

function required(name: string, hint: string): string {
  const value = env[name]?.trim();
  if (!value) {
    console.error(`Missing ${name}: ${hint}. See examples/agentic-payments/README.md.`);
    process.exit(1);
  }
  return value;
}

// Not checked for https here: the API refuses a callback_url that isn't
// https, public and allowlisted, and says which one it failed.
const publicUrl = required("PUBLIC_URL", "a public https URL that reaches this machine");

const privateKey = required("WALLET_PRIVATE_KEY", "a throwaway Base Sepolia test wallet");
if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
  console.error("WALLET_PRIVATE_KEY must be a 0x-prefixed 32-byte hex key.");
  process.exit(1);
}

export const config = {
  apiKey: required("QUIRNA_API_KEY", "Console → Users → Systems → Register system"),
  callbackUrl: `${publicUrl.replace(/\/+$/, "")}/webhooks/quirna`,
  privateKey: privateKey as `0x${string}`,
  resourceUrl: env.RESOURCE_URL?.trim() || "https://x402.org/protected",
  port: Number(env.PORT ?? 8787),
};
