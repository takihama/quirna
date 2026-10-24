#!/usr/bin/env bun
/**
 * Mint a new Ed25519 platform signing key for production.
 *
 * Prints:
 *   - suggested QUIRNA_SIGNING_KID (k_YYYY-MM-DD, UTC date)
 *   - QUIRNA_SIGNING_PRIVATE_JWK (single line — paste into Coolify, then save
 *     a copy in the password manager the same day)
 *   - the public half (safe to log / put in docs)
 *
 * Never writes the private key to a file. Do not commit the private output.
 * Full procedure: docs/mint-signing-kid.md
 *
 * Usage: bun run scripts/mint-signing-kid.ts
 */
import { generateKeyPairSync } from "node:crypto";

const pair = generateKeyPairSync("ed25519");
const privateJwk = pair.privateKey.export({ format: "jwk" }) as Record<string, unknown>;
const { d: _d, ...publicFields } = privateJwk;
const kid = `k_${new Date().toISOString().slice(0, 10)}`;

console.log("# Minted Ed25519 signing key — paste into Coolify, then password manager.");
console.log("# Do NOT commit the private JWK. Do NOT reuse an old kid.");
console.log();
console.log(`QUIRNA_SIGNING_KID=${kid}`);
console.log(`QUIRNA_SIGNING_PRIVATE_JWK=${JSON.stringify(privateJwk)}`);
console.log();
console.log("# Public half (safe to keep; JWKS will publish this after boot):");
console.log(JSON.stringify({ ...publicFields, kid, key_ops: ["verify"] }, null, 2));
console.log();
console.log("# Next: docs/mint-signing-kid.md — set Coolify env, restore/inject");
console.log("# historical public for k_2026-09-10, verify JWKS lists both kids.");
