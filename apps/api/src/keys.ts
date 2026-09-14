import { createPrivateKey, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import type { Jwk } from "@quirna/shared";
import { config } from "./config";
import { db } from "./db";
import { nowIso } from "./ids";

export type PlatformKey = {
  kid: string;
  publicJwk: Jwk;
  privateKey: CryptoKey;
};

type KeyMaterial = { kid: string; publicJwk: Jwk; privateJwk: Jwk };

let material: KeyMaterial | null = null;
let cached: PlatformKey | null = null;
let nodeKey: KeyObject | null = null;

function publicHalf(privateJwk: Jwk): Jwk {
  const { d: _d, ...rest } = privateJwk;
  return { ...rest, key_ops: ["verify"] };
}

/**
 * Loads (or first-boot generates) the signing key synchronously, so a
 * decision can be signed inside the same SQLite transaction that writes it.
 *
 * `platform_keys` is append-only: every key that ever signed anything keeps
 * its public half there, because old decision signatures must stay
 * verifiable after rotation (ADR-0016). A key supplied through the
 * environment is recorded too, with an empty `private_jwk` — the secret stays
 * in the environment, only the public half is kept for JWKS.
 */
function loadKeyMaterial(): KeyMaterial {
  if (material) return material;

  const envJwk = config.signingPrivateJwk;
  if (envJwk) {
    const privateJwk = JSON.parse(envJwk) as Jwk;
    const publicJwk = publicHalf(privateJwk);
    material = { kid: config.signingKid, publicJwk, privateJwk };
    db.query(
      `INSERT OR IGNORE INTO platform_keys (kid, public_jwk, private_jwk, created_at)
       VALUES (?, ?, '', ?)`,
    ).run(material.kid, JSON.stringify(publicJwk), nowIso());
    return material;
  }

  const existing = db
    .query(
      `SELECT kid, public_jwk, private_jwk FROM platform_keys
       WHERE private_jwk != '' ORDER BY created_at DESC LIMIT 1`,
    )
    .get() as { kid: string; public_jwk: string; private_jwk: string } | undefined;

  if (existing) {
    material = {
      kid: existing.kid,
      publicJwk: JSON.parse(existing.public_jwk) as Jwk,
      privateJwk: JSON.parse(existing.private_jwk) as Jwk,
    };
    return material;
  }

  const pair = generateKeyPairSync("ed25519");
  const privateJwk = pair.privateKey.export({ format: "jwk" }) as Jwk;
  const publicJwk = publicHalf(privateJwk);
  const kid = `k_${new Date().toISOString().slice(0, 10)}`;
  db.query(
    `INSERT INTO platform_keys (kid, public_jwk, private_jwk, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(kid, JSON.stringify(publicJwk), JSON.stringify(privateJwk), nowIso());

  material = { kid, publicJwk, privateJwk };
  return material;
}

export async function getPlatformKey(): Promise<PlatformKey> {
  if (cached) return cached;
  const { kid, publicJwk, privateJwk } = loadKeyMaterial();
  const privateKey = await crypto.subtle.importKey("jwk", privateJwk, "Ed25519", true, ["sign"]);
  cached = { kid, publicJwk, privateKey };
  return cached;
}

/** Ed25519 over raw bytes with the current platform key. Synchronous on purpose. */
export function signBytesSync(data: Uint8Array): { kid: string; signature: string } {
  const { kid, privateJwk } = loadKeyMaterial();
  nodeKey ??= createPrivateKey({ key: privateJwk, format: "jwk" });
  return { kid, signature: sign(null, data, nodeKey).toString("base64url") };
}

/**
 * Every public key that has ever signed, current one first. Never prune this
 * list: removing a retired key silently invalidates every decision it signed.
 */
export async function jwks() {
  const current = loadKeyMaterial();
  const rows = db
    .query(`SELECT kid, public_jwk FROM platform_keys ORDER BY created_at DESC`)
    .all() as { kid: string; public_jwk: string }[];
  const byKid = new Map<string, Jwk>([[current.kid, current.publicJwk]]);
  for (const row of rows) {
    if (!byKid.has(row.kid)) byKid.set(row.kid, JSON.parse(row.public_jwk) as Jwk);
  }
  return {
    keys: [...byKid].map(([kid, jwk]) => ({ ...jwk, kid, use: "sig", alg: "EdDSA" })),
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
  const key = await crypto.subtle.importKey("jwk", publicJwk, "Ed25519", true, ["verify"]);
  const sig = Buffer.from(signatureB64, "base64url");
  return crypto.subtle.verify("Ed25519", key, sig, signingInput(timestamp, eventId, body));
}
