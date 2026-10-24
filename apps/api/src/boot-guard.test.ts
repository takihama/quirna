import { expect, test } from "bun:test";
import { isProductionEnv, productionBootError } from "./boot-guard";

const prodSigning = {
  NODE_ENV: "production",
  QUIRNA_SIGNING_PRIVATE_JWK: '{"kty":"OKP","crv":"Ed25519","d":"x","x":"y"}',
  QUIRNA_SIGNING_KID: "k_2026-10-24",
} as const;

test("boots normally outside production, dev flags or not", () => {
  expect(productionBootError({})).toBeNull();
  expect(productionBootError({ QUIRNA_DEV: "1" })).toBeNull();
  expect(productionBootError({ NODE_ENV: "development", QUIRNA_DEV: "1" })).toBeNull();
  expect(productionBootError({ NODE_ENV: "test", QUIRNA_DEV_OTP: "1" })).toBeNull();
});

test("boots normally in production when signing is pinned and no dev flag is set", () => {
  expect(productionBootError({ ...prodSigning })).toBeNull();
  expect(productionBootError({ ...prodSigning, QUIRNA_DEV: "0" })).toBeNull();
  expect(productionBootError({ ...prodSigning, QUIRNA_DEV: "" })).toBeNull();
});

test("refuses to boot in production without QUIRNA_SIGNING_PRIVATE_JWK", () => {
  const error = productionBootError({
    NODE_ENV: "production",
    QUIRNA_SIGNING_KID: "k_2026-10-24",
  });
  expect(error).toContain("refusing to start");
  expect(error).toContain("QUIRNA_SIGNING_PRIVATE_JWK");
});

test("refuses to boot in production with default or missing QUIRNA_SIGNING_KID", () => {
  const missing = productionBootError({
    NODE_ENV: "production",
    QUIRNA_SIGNING_PRIVATE_JWK: prodSigning.QUIRNA_SIGNING_PRIVATE_JWK,
  });
  expect(missing).toContain("QUIRNA_SIGNING_KID");

  const envDefault = productionBootError({
    NODE_ENV: "production",
    QUIRNA_SIGNING_PRIVATE_JWK: prodSigning.QUIRNA_SIGNING_PRIVATE_JWK,
    QUIRNA_SIGNING_KID: "env",
  });
  expect(envDefault).toContain('"env"');
});

test("refuses to boot in production with QUIRNA_DEV=1", () => {
  const error = productionBootError({ ...prodSigning, QUIRNA_DEV: "1" });
  expect(error).toContain("refusing to start");
  expect(error).toContain("QUIRNA_DEV=1");
});

test("refuses to boot in production with QUIRNA_DEV_OTP=1", () => {
  const error = productionBootError({ ...prodSigning, QUIRNA_DEV_OTP: "1" });
  expect(error).toContain("QUIRNA_DEV_OTP=1");
});

test("names every offending flag when several are set", () => {
  const error = productionBootError({
    ...prodSigning,
    QUIRNA_DEV: "1",
    QUIRNA_DEV_OTP: "1",
  });
  expect(error).toContain("QUIRNA_DEV=1");
  expect(error).toContain("QUIRNA_DEV_OTP=1");
});

test("only the exact value 1 counts as set, matching config.flag", () => {
  expect(productionBootError({ ...prodSigning, QUIRNA_DEV: "true" })).toBeNull();
  expect(productionBootError({ ...prodSigning, QUIRNA_DEV: "yes" })).toBeNull();
});

test("isProductionEnv only recognises NODE_ENV=production", () => {
  expect(isProductionEnv({ NODE_ENV: "production" })).toBe(true);
  expect(isProductionEnv({ NODE_ENV: "Production" })).toBe(false);
  expect(isProductionEnv({})).toBe(false);
});
