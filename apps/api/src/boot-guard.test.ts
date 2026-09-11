import { expect, test } from "bun:test";
import { isProductionEnv, productionBootError } from "./boot-guard";

test("boots normally outside production, dev flags or not", () => {
  expect(productionBootError({})).toBeNull();
  expect(productionBootError({ QUIRNA_DEV: "1" })).toBeNull();
  expect(productionBootError({ NODE_ENV: "development", QUIRNA_DEV: "1" })).toBeNull();
  expect(productionBootError({ NODE_ENV: "test", QUIRNA_DEV_OTP: "1" })).toBeNull();
});

test("boots normally in production when no dev flag is set", () => {
  expect(productionBootError({ NODE_ENV: "production" })).toBeNull();
  expect(productionBootError({ NODE_ENV: "production", QUIRNA_DEV: "0" })).toBeNull();
  expect(productionBootError({ NODE_ENV: "production", QUIRNA_DEV: "" })).toBeNull();
});

test("refuses to boot in production with QUIRNA_DEV=1", () => {
  const error = productionBootError({ NODE_ENV: "production", QUIRNA_DEV: "1" });
  expect(error).toContain("refusing to start");
  expect(error).toContain("QUIRNA_DEV=1");
});

test("refuses to boot in production with QUIRNA_DEV_OTP=1", () => {
  const error = productionBootError({ NODE_ENV: "production", QUIRNA_DEV_OTP: "1" });
  expect(error).toContain("QUIRNA_DEV_OTP=1");
});

test("names every offending flag when several are set", () => {
  const error = productionBootError({
    NODE_ENV: "production",
    QUIRNA_DEV: "1",
    QUIRNA_DEV_OTP: "1",
  });
  expect(error).toContain("QUIRNA_DEV=1");
  expect(error).toContain("QUIRNA_DEV_OTP=1");
});

test("only the exact value 1 counts as set, matching config.flag", () => {
  expect(productionBootError({ NODE_ENV: "production", QUIRNA_DEV: "true" })).toBeNull();
  expect(productionBootError({ NODE_ENV: "production", QUIRNA_DEV: "yes" })).toBeNull();
});

test("isProductionEnv only recognises NODE_ENV=production", () => {
  expect(isProductionEnv({ NODE_ENV: "production" })).toBe(true);
  expect(isProductionEnv({ NODE_ENV: "Production" })).toBe(false);
  expect(isProductionEnv({})).toBe(false);
});
