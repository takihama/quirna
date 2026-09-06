import { beforeEach, expect, test } from "bun:test";
import { checkRateLimit, resetRateLimits } from "./rate-limit";

beforeEach(() => {
  resetRateLimits();
});

test("allows up to the limit within the window", () => {
  for (let i = 0; i < 3; i++) {
    expect(checkRateLimit("test", "key1", 3, 60_000).allowed).toBe(true);
  }
  const fourth = checkRateLimit("test", "key1", 3, 60_000);
  expect(fourth.allowed).toBe(false);
  if (!fourth.allowed) expect(fourth.retryAfterSeconds).toBeGreaterThan(0);
});

test("tracks distinct keys independently", () => {
  checkRateLimit("test", "a", 1, 60_000);
  expect(checkRateLimit("test", "a", 1, 60_000).allowed).toBe(false);
  expect(checkRateLimit("test", "b", 1, 60_000).allowed).toBe(true);
});

test("tracks distinct buckets independently for the same key", () => {
  checkRateLimit("bucket-1", "shared", 1, 60_000);
  expect(checkRateLimit("bucket-1", "shared", 1, 60_000).allowed).toBe(false);
  expect(checkRateLimit("bucket-2", "shared", 1, 60_000).allowed).toBe(true);
});

test("resets after the window elapses", () => {
  checkRateLimit("test", "key1", 1, 10);
  expect(checkRateLimit("test", "key1", 1, 10).allowed).toBe(false);
  return new Promise<void>((resolve) => {
    setTimeout(() => {
      expect(checkRateLimit("test", "key1", 1, 10).allowed).toBe(true);
      resolve();
    }, 20);
  });
});
