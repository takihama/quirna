import type { Jwk } from "@quirna/shared";
import { config } from "./config";

const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const DEFAULT_JWKS_TTL_MS = 60 * 60_000;

type GoogleJwk = Jwk & { kid: string };

let cachedKeys: { keys: GoogleJwk[]; expiresAt: number } | null = null;

/** Test-only: the JWKS cache is a process-lifetime singleton, which bleeds
 * between test files that each stub a different keypair under the same kid.
 * Real Google never reuses a kid for two keys, so this never matters outside tests. */
export function __resetGoogleKeysCacheForTests(): void {
  cachedKeys = null;
}

async function getGoogleKeys(): Promise<GoogleJwk[]> {
  if (cachedKeys && cachedKeys.expiresAt > Date.now()) return cachedKeys.keys;
  const res = await fetch(GOOGLE_JWKS_URL);
  if (!res.ok) throw new Error("failed to fetch Google signing keys");
  const body = (await res.json()) as { keys: GoogleJwk[] };
  const maxAge = Number(res.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1]);
  const ttl = Number.isFinite(maxAge) && maxAge > 0 ? maxAge * 1000 : DEFAULT_JWKS_TTL_MS;
  cachedKeys = { keys: body.keys, expiresAt: Date.now() + ttl };
  return body.keys;
}

function decodeJwtPart(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

export type GoogleIdentity = { email: string; name?: string; sub: string };

/**
 * Verifies a Google Identity Services ID token end to end: RS256 signature
 * against Google's published JWKS (cached), issuer, audience (our OAuth
 * client id), expiry, and that the email is verified. Returns null on any
 * failure — callers treat every failure the same way ("not signed in"),
 * so there is no reason to distinguish them here.
 */
export async function verifyGoogleIdToken(idToken: string): Promise<GoogleIdentity | null> {
  if (!config.googleClientId) return null;
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

  let header: { kid?: string; alg?: string };
  let payload: Record<string, unknown>;
  try {
    header = decodeJwtPart(headerPart);
    payload = decodeJwtPart(payloadPart);
  } catch {
    return null;
  }
  if (header.alg !== "RS256" || !header.kid) return null;

  let jwk: GoogleJwk | undefined;
  try {
    jwk = (await getGoogleKeys()).find((key) => key.kid === header.kid);
  } catch {
    return null;
  }
  if (!jwk) return null;

  let publicKey: CryptoKey;
  try {
    publicKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
  } catch {
    return null;
  }

  const signedData = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  const signature = Buffer.from(signaturePart, "base64url");
  const valid = await crypto.subtle
    .verify("RSASSA-PKCS1-v1_5", publicKey, signature, signedData)
    .catch(() => false);
  if (!valid) return null;

  const iss = typeof payload.iss === "string" ? payload.iss : "";
  if (!GOOGLE_ISSUERS.has(iss)) return null;
  if (payload.aud !== config.googleClientId) return null;
  const exp = typeof payload.exp === "number" ? payload.exp : 0;
  if (exp * 1000 < Date.now()) return null;
  if (payload.email_verified !== true && payload.email_verified !== "true") return null;

  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const sub = typeof payload.sub === "string" ? payload.sub : "";
  if (!email || !sub) return null;

  const name = typeof payload.name === "string" ? payload.name : undefined;
  return { email, sub, name };
}
