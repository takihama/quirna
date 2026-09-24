import { beforeEach, expect, spyOn, test } from "bun:test";
import { checkRateLimit, resetRateLimits } from "./rate-limit";
import { resetDb } from "./test-support";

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

/* --------------------------------------------------------- ZUR-10: the log */

function captureWarnLines() {
  const saved = { level: Bun.env.QUIRNA_LOG_LEVEL, format: Bun.env.QUIRNA_LOG_FORMAT };
  Bun.env.QUIRNA_LOG_LEVEL = "warn";
  Bun.env.QUIRNA_LOG_FORMAT = "json";
  const lines: Record<string, unknown>[] = [];
  const err = spyOn(console, "error").mockImplementation((line: unknown) =>
    lines.push(JSON.parse(String(line)) as Record<string, unknown>),
  );
  return {
    lines,
    restore() {
      err.mockRestore();
      Bun.env.QUIRNA_LOG_LEVEL = saved.level;
      Bun.env.QUIRNA_LOG_FORMAT = saved.format;
      if (saved.level === undefined) delete Bun.env.QUIRNA_LOG_LEVEL;
      if (saved.format === undefined) delete Bun.env.QUIRNA_LOG_FORMAT;
    },
  };
}

test("a throttled caller is logged once per window, with its org and never its key", () => {
  const capture = captureWarnLines();
  try {
    expect(checkRateLimit("approvals:create", "sys_secret_1", 1, 60_000, "org_1").allowed).toBe(
      true,
    );
    // Three refusals in the same window are one line: a script that keeps
    // calling must not drown the log it exists to make readable.
    for (let i = 0; i < 3; i++) {
      expect(checkRateLimit("approvals:create", "sys_secret_1", 1, 60_000, "org_1").allowed).toBe(
        false,
      );
    }
  } finally {
    capture.restore();
  }
  expect(capture.lines).toHaveLength(1);
  expect(capture.lines[0]).toMatchObject({
    event: "rate_limited",
    level: "warn",
    bucket: "approvals:create",
    org_id: "org_1",
    limit: 1,
    window_seconds: 60,
  });
  expect(JSON.stringify(capture.lines[0])).not.toContain("sys_secret_1");
});

test("a caller with no org (keyed by client address) still logs the bucket, without the key", () => {
  const capture = captureWarnLines();
  try {
    checkRateLimit("waitlist:join", "203.0.113.7", 1, 60_000);
    expect(checkRateLimit("waitlist:join", "203.0.113.7", 1, 60_000).allowed).toBe(false);
  } finally {
    capture.restore();
  }
  expect(capture.lines).toHaveLength(1);
  expect(capture.lines[0]).toMatchObject({ event: "rate_limited", bucket: "waitlist:join" });
  expect("org_id" in capture.lines[0]!).toBe(false);
  expect(JSON.stringify(capture.lines[0])).not.toContain("203.0.113.7");
});

test("a new window logs again — the flag rides on the window, not the key", async () => {
  const capture = captureWarnLines();
  try {
    checkRateLimit("test", "key1", 1, 10);
    expect(checkRateLimit("test", "key1", 1, 10).allowed).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(checkRateLimit("test", "key1", 1, 10).allowed).toBe(true);
    expect(checkRateLimit("test", "key1", 1, 10).allowed).toBe(false);
  } finally {
    capture.restore();
  }
  expect(capture.lines).toHaveLength(2);
});

test("resetDb clears the windows too, so one test cannot throttle the next", () => {
  // The limiter is a process-wide Map and `bun test` shares one process
  // between files, so a suite that only emptied tables counted every sign-in
  // it ever made against one 20-request window. The 21st got a 429 and the
  // test after it failed on a 401 that named nothing. Every test file already
  // calls resetDb; that is why the reset belongs there.
  expect(checkRateLimit("suite", "anonymous", 1, 60_000).allowed).toBe(true);
  expect(checkRateLimit("suite", "anonymous", 1, 60_000).allowed).toBe(false);
  resetDb();
  expect(checkRateLimit("suite", "anonymous", 1, 60_000).allowed).toBe(true);
});
