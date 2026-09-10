import type { Jwk } from "@quirna/shared";
import { config } from "./config";
import { db } from "./db";
import { nowIso } from "./ids";

export type PlatformKey = {
  kid: string;
  publicJwk: Jwk;
  privateKey: CryptoKey;
};

let cached: PlatformKey | null = null;

async function importPrivate(jwk: Jwk): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", jwk, "Ed25519", true, ["sign"]);
}

export async function getPlatformKey(): Promise<PlatformKey> {
  if (cached) return cached;

  const envJwk = config.signingPrivateJwk;
  if (envJwk) {
    const privateJwk = JSON.parse(envJwk) as Jwk;
    const kid = config.signingKid;
    const privateKey = await importPrivate(privateJwk);
    const publicJwk = { ...privateJwk };
    delete publicJwk.d;
    publicJwk.key_ops = ["verify"];
    cached = { kid, publicJwk, privateKey };
    return cached;
  }

  const existing = db
    .query(
      `SELECT kid, public_jwk, private_jwk FROM platform_keys ORDER BY created_at DESC LIMIT 1`,
    )
    .get() as
    | { kid: string; public_jwk: string; private_jwk: string }
    | undefined;

  if (existing) {
    cached = {
      kid: existing.kid,
      publicJwk: JSON.parse(existing.public_jwk) as Jwk,
      privateKey: await importPrivate(
        JSON.parse(existing.private_jwk) as Jwk,
      ),
    };
    return cached;
  }

  const pair = (await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const kid = `k_${new Date().toISOString().slice(0, 10)}`;
  db.query(
    `INSERT INTO platform_keys (kid, public_jwk, private_jwk, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(kid, JSON.stringify(publicJwk), JSON.stringify(privateJwk), nowIso());

  cached = { kid, publicJwk, privateKey: pair.privateKey };
  return cached;
}

export async function jwks() {
  const key = await getPlatformKey();
  return {
    keys: [
      {
        ...key.publicJwk,
        kid: key.kid,
        use: "sig",
        alg: "EdDSA",
      },
    ],
  };
}

export function signingInput(
  timestamp: string,
  eventId: string,
  body: string,
): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`${timestamp}.${eventId}.${body}`);
}

export async function signWebhook(
  timestamp: string,
  eventId: string,
  body: string,
): Promise<{ kid: string; signature: string }> {
  const key = await getPlatformKey();
  const sig = await crypto.subtle.sign(
    "Ed25519",
    key.privateKey,
    signingInput(timestamp, eventId, body),
  );
  return { kid: key.kid, signature: Buffer.from(sig).toString("base64url") };
}

export async function verifyWebhookSignature(
  publicJwk: Jwk,
  timestamp: string,
  eventId: string,
  body: string,
  signatureB64: string,
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "jwk",
    publicJwk,
    "Ed25519",
    true,
    ["verify"],
  );
  const sig = Buffer.from(signatureB64, "base64url");
  return crypto.subtle.verify(
    "Ed25519",
    key,
    sig,
    signingInput(timestamp, eventId, body),
  );
}
