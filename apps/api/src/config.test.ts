/**
 * The suite's own environment. Everything else in here tests the product;
 * this tests the conditions the rest of it runs under.
 */
import { expect, test } from "bun:test";
import { config } from "./config";

test("the .env scrub ran before any test file did", () => {
  // Checked through the marker rather than by reading the environment: by the
  // time this test runs, billing.test.ts and auth-http.test.ts have set their
  // own QUIRNA_ variables on purpose, so a clean environment is not something
  // that can be asserted after the fact. What matters is that whatever a
  // developer's .env carried was gone before the first file loaded.
  //
  // If this fails, the preload in bunfig.toml did not run — most likely
  // `bun test` was started somewhere other than the repo root.
  const marker = process.env.__QUIRNA_TEST_ENV__;
  expect(marker).toBeDefined();
  expect(() => JSON.parse(marker!)).not.toThrow();
});

test("a test run still knows it is one, and still counts as dev", () => {
  // isTest reads BUN_TEST and argv, never a QUIRNA_ variable, so scrubbing
  // cannot turn a test run into a production-shaped one.
  expect(config.isTest).toBe(true);
  expect(config.isDev).toBe(true);
  expect(config.dbPath).toBe(":memory:");
});
