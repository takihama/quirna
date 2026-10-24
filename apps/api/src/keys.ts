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

/**
 * Where the signing key came from. Reported once at boot (`index.ts`), because
 * the difference matters for what a lost disk costs: `env` means the secret
 * lives in the deploy's environment and the database holds only its public
 * half, so restoring a backup keeps every past signature verifiable.
 * `database` and `generated` mean the secret exists only inside
 * `quirna.sqlite` — lose it without an off-site copy and every Decision ever
 * signed becomes unverifiable (ADR-0016, ADR-0021).
 */
export type KeySource = "env" | "database" | "generated";

type KeyMaterial = { kid: string; publicJwk: Jwk; privateJwk: Jwk; source: KeySource };

let material: KeyMaterial | null = null;
let cached: PlatformKey | null = null;
let nodeKey: KeyObject | null = null;

function publicHalf(privateJwk: Jwk): Jwk {
  const { d: _d, ...rest } = privateJwk;
  return { ...rest, key_ops: ["verify"] };
}

/**
 * Public-only JWKs that must stay in JWKS forever (ADR-0014), even when their
 * private half is gone. Used on restore after losing `QUIRNA_SIGNING_PRIVATE_JWK`
 * for an old kid: active signing uses the new env private; these rows keep
 * historical evidence verifiable. See `docs/mint-signing-kid.md`.
 *
 * Shape: JSON array of public JWKs, each with `kid`. A key that still carries
 * `d` is rejected — this path must never accept a private.
 */
export function parseHistoricalPublicJwks(raw: string): (Jwk & { kid: string })[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "QUIRNA_SIGNING_HISTORICAL_PUBLIC_JWKS must be a JSON array of public JWKs with kid",
    );
  }
  if (!Array.isArray(parsed)) {
    throw new Error(
      "QUIRNA_SIGNING_HISTORICAL_PUBLIC_JWKS must be a JSON array of public JWKs with kid",
    );
  }
  const out: (Jwk & { kid: string })[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") {
      throw new Error("QUIRNA_SIGNING_HISTORICAL_PUBLIC_JWKS entry must be a JWK object");
    }
    const jwk = entry as Jwk & { kid?: string; d?: string };
    if (typeof jwk.d === "string" && jwk.d.length > 0) {
      throw new Error(
        "QUIRNA_SIGNING_HISTORICAL_PUBLIC_JWKS must not include private key material (d)",
      );
    }
    if (typeof jwk.kid !== "string" || jwk.kid.length === 0) {
      throw new Error("QUIRNA_SIGNING_HISTORICAL_PUBLIC_JWKS entry needs a kid");
    }
    if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.x !== "string") {
      throw new Error(
        `QUIRNA_SIGNING_HISTORICAL_PUBLIC_JWKS kid=${jwk.kid}: expected OKP/Ed25519 public JWK with x`,
      );
    }
    const { d: _d, ...rest } = jwk;
    out.push({ ...rest, kid: jwk.kid, key_ops: ["verify"] });
  }
  return out;
}

/** Record public-only halves into append-only `platform_keys` (empty private_jwk). */
export function recordHistoricalPublics(keys: (Jwk & { kid: string })[]): void {
  const insert = db.query(
    `INSERT OR IGNORE INTO platform_keys (kid, public_jwk, private_jwk, created_at)
     VALUES (?, ?, '', ?)`,
  );
  const created = nowIso();
  for (const jwk of keys) {
    const { kid, ...publicFields } = jwk;
    const existing = db.query(`SELECT public_jwk FROM platform_keys WHERE kid = ?`).get(kid) as
      | { public_jwk: string }
      | undefined;
    if (existing) {
      const stored = JSON.parse(existing.public_jwk) as Jwk;
      if (stored.x !== publicFields.x) {
        throw new Error(
          `historical public kid=${kid} disagrees with platform_keys (x mismatch). ` +
            `Refusing to shadow the stored public half — pick a different kid or fix the env.`,
        );
      }
      continue;
    }
    insert.run(kid, JSON.stringify({ ...publicFields, key_ops: ["verify"] }), created);
  }
}

function recordEnvPublic(kid: string, publicJwk: Jwk): void {
  const existing = db.query(`SELECT public_jwk FROM platform_keys WHERE kid = ?`).get(kid) as
    | { public_jwk: string }
    | undefined;
  if (existing) {
    const stored = JSON.parse(existing.public_jwk) as Jwk;
    if (stored.x !== publicJwk.x) {
      throw new Error(
        `QUIRNA_SIGNING_KID=${kid} already has a different public key in platform_keys. ` +
          `Reusing a kid for a new private key would shadow the old public half in JWKS ` +
          `and break historical verification. Mint a new kid (docs/mint-signing-kid.md).`,
      );
    }
    return;
  }
  db.query(
    `INSERT INTO platform_keys (kid, public_jwk, private_jwk, created_at)
     VALUES (?, ?, '', ?)`,
  ).run(kid, JSON.stringify(publicJwk), nowIso());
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
 *
 * Historical publics (`QUIRNA_SIGNING_HISTORICAL_PUBLIC_JWKS` and/or rows
 * restored from a snapshot) are recorded before the active key is chosen, so
 * JWKS always lists both the new signer and retired public halves whose
 * private keys are gone.
 */
function loadKeyMaterial(): KeyMaterial {
  if (material) return material;

  const historicalRaw = config.signingHistoricalPublicJwks;
  if (historicalRaw?.trim()) {
    recordHistoricalPublics(parseHistoricalPublicJwks(historicalRaw));
  }

  const envJwk = config.signingPrivateJwk;
  if (envJwk) {
    const privateJwk = JSON.parse(envJwk) as Jwk;
    if (typeof privateJwk.d !== "string" || privateJwk.d.length === 0) {
      throw new Error(
        "QUIRNA_SIGNING_PRIVATE_JWK must be a private Ed25519 JWK (field d required)",
      );
    }
    const publicJwk = publicHalf(privateJwk);
    const kid = config.signingKid;
    recordEnvPublic(kid, publicJwk);
    material = { kid, publicJwk, privateJwk, source: "env" };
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
      source: "database",
    };
    return material;
  }

  // Production must pin the private in Coolify — never mint into SQLite there.
  // boot-guard already refuses to start; this is defense in depth if someone
  // calls loadKeyMaterial without going through index.ts.
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "no signing private key: set QUIRNA_SIGNING_PRIVATE_JWK (and QUIRNA_SIGNING_KID) " +
        "per docs/mint-signing-kid.md; refusing to mint into SQLite in production",
    );
  }

  const pair = generateKeyPairSync("ed25519");
  const privateJwk = pair.privateKey.export({ format: "jwk" }) as Jwk;
  const publicJwk = publicHalf(privateJwk);
  const kid = `k_${new Date().toISOString().slice(0, 10)}`;
  db.query(
    `INSERT INTO platform_keys (kid, public_jwk, private_jwk, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(kid, JSON.stringify(publicJwk), JSON.stringify(privateJwk), nowIso());

  material = { kid, publicJwk, privateJwk, source: "generated" };
  return material;
}

/**
 * Which of the three paths above produced the key in use, for the boot log.
 * Answering "is the signing secret pinned in the environment, or only in
 * SQLite?" took an afternoon of inferring it from the `kid` format in JWKS —
 * the process knows, so it should just say.
 */
export function platformKeySource(): { kid: string; source: KeySource } {
  const { kid, source } = loadKeyMaterial();
  return { kid, source };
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

/** @internal Clears module caches so tests can exercise load paths in isolation. */
export function resetKeyCacheForTests(): void {
  material = null;
  cached = null;
  nodeKey = null;
}
