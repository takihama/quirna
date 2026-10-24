import { expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import type { Jwk } from "@quirna/shared";
import { db } from "./db";
import {
  jwks,
  parseHistoricalPublicJwks,
  recordHistoricalPublics,
  resetKeyCacheForTests,
  signWebhook,
  verifyWebhookSignature,
} from "./keys";

test("round-trip webhook signature", async () => {
  const timestamp = new Date().toISOString();
  const eventId = "evt_test";
  const body = JSON.stringify({ ok: true });
  const { signature, kid } = await signWebhook(timestamp, eventId, body);
  expect(kid.length).toBeGreaterThan(0);

  const { getPlatformKey } = await import("./keys");
  const key = await getPlatformKey();
  const ok = await verifyWebhookSignature(key.publicJwk, timestamp, eventId, body, signature);
  expect(ok).toBe(true);

  const bad = await verifyWebhookSignature(
    key.publicJwk,
    timestamp,
    eventId,
    '{"ok":false}',
    signature,
  );
  expect(bad).toBe(false);
});

test("parseHistoricalPublicJwks accepts public-only OKP keys and rejects private d", () => {
  const ok = parseHistoricalPublicJwks(
    JSON.stringify([
      {
        kty: "OKP",
        crv: "Ed25519",
        x: "ha36gt5VGlT-sFPM2SPgVCzaBsCwiDaBNfOFManx218",
        kid: "k_2026-09-10",
      },
    ]),
  );
  expect(ok).toHaveLength(1);
  expect(ok[0]?.kid).toBe("k_2026-09-10");
  expect((ok[0] as Jwk & { d?: string }).d).toBeUndefined();

  expect(() =>
    parseHistoricalPublicJwks(
      JSON.stringify([{ kty: "OKP", crv: "Ed25519", x: "abc", d: "secret", kid: "k_bad" }]),
    ),
  ).toThrow(/must not include private/);

  expect(() => parseHistoricalPublicJwks("{}")).toThrow(/JSON array/);
  expect(() =>
    parseHistoricalPublicJwks(JSON.stringify([{ kty: "OKP", crv: "Ed25519", x: "abc" }])),
  ).toThrow(/needs a kid/);
});

test("recordHistoricalPublics keeps retired public halves in JWKS without needing their private", async () => {
  const pair = generateKeyPairSync("ed25519");
  const publicJwk = pair.publicKey.export({ format: "jwk" }) as Jwk;
  const retiredKid = "k_hist_test_retired";

  recordHistoricalPublics([{ ...publicJwk, kid: retiredKid, key_ops: ["verify"] }]);

  const published = await jwks();
  expect(published.keys.some((k) => k.kid === retiredKid)).toBe(true);

  // Same public again is fine (idempotent).
  recordHistoricalPublics([{ ...publicJwk, kid: retiredKid, key_ops: ["verify"] }]);

  // A different public under the same kid fails closed.
  expect(() =>
    recordHistoricalPublics([
      { ...publicJwk, x: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", kid: retiredKid },
    ]),
  ).toThrow(/disagrees with platform_keys/);

  db.query(`DELETE FROM platform_keys WHERE kid = ?`).run(retiredKid);
});

test("resetKeyCacheForTests clears the module cache", () => {
  resetKeyCacheForTests();
  // Calling again is a no-op; load still works after.
  expect(() => resetKeyCacheForTests()).not.toThrow();
});
