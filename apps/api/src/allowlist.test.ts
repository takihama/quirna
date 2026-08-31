import { expect, test } from "bun:test";
import { isPrivateHost, validateCallbackUrl } from "./allowlist";

test("private hosts", () => {
  expect(isPrivateHost("localhost")).toBe(true);
  expect(isPrivateHost("127.0.0.1")).toBe(true);
  expect(isPrivateHost("10.0.0.4")).toBe(true);
  expect(isPrivateHost("192.168.1.9")).toBe(true);
  expect(isPrivateHost("example.com")).toBe(false);
});

test("allowlist requires https unless insecure", () => {
  const prefixes = ["https://payments.example/hooks/"];
  const bad = validateCallbackUrl(
    "http://payments.example/hooks/checkpoint",
    prefixes,
    false,
  );
  expect(bad.ok).toBe(false);

  const good = validateCallbackUrl(
    "https://payments.example/hooks/checkpoint",
    prefixes,
    false,
  );
  expect(good.ok).toBe(true);
});

test("per-request url must match prefix", () => {
  const prefixes = ["https://payments.example/hooks/"];
  const miss = validateCallbackUrl(
    "https://evil.example/hooks/checkpoint",
    prefixes,
    false,
  );
  expect(miss.ok).toBe(false);
});

test("localhost allowed only when insecure", () => {
  const prefixes = ["http://127.0.0.1:8787/"];
  const blocked = validateCallbackUrl(
    "http://127.0.0.1:8787/hooks/checkpoint",
    prefixes,
    false,
  );
  expect(blocked.ok).toBe(false);
  const allowed = validateCallbackUrl(
    "http://127.0.0.1:8787/hooks/checkpoint",
    prefixes,
    true,
  );
  expect(allowed.ok).toBe(true);
});
