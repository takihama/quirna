// In-memory fixed-window rate limiter. The API runs as a single Bun process
// (one sqlite file, no worker pool), so a process-local map is sufficient —
// no shared store needed unless we ever go multi-instance.

import { error } from "./http/respond";
import { log } from "./log";

type Window = {
  count: number;
  resetAt: number;
  /** Whether this window already wrote its `rate_limited` line — see `note`. */
  noted?: boolean;
};

const windows = new Map<string, Window>();

// Bound how much memory a burst of distinct keys (e.g. one per Slack team or
// API key) can hold. Oldest windows are evicted first; a legitimate caller
// just gets a fresh window, which is the same as being under the limit.
const MAX_TRACKED_KEYS = 10_000;

export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/**
 * Fixed-window limiter: `limit` requests per `windowMs` per `key`. Buckets
 * are namespaced by `bucket` so callers can't collide keys across endpoints
 * (an API key id and a Slack team id are both plain strings).
 *
 * `orgId` is only for the log line: pass it wherever the caller is known to
 * belong to an Organization, so a throttled customer can be found by org and
 * not by guessing which key id was theirs.
 */
export function checkRateLimit(
  bucket: string,
  key: string,
  limit: number,
  windowMs: number,
  orgId?: string,
): RateLimitResult {
  const now = Date.now();
  const mapKey = `${bucket}:${key}`;
  const existing = windows.get(mapKey);

  if (!existing || existing.resetAt <= now) {
    if (!existing && windows.size >= MAX_TRACKED_KEYS) evictOldest();
    windows.set(mapKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true };
  }

  if (existing.count >= limit) {
    const retryAfterSeconds = Math.ceil((existing.resetAt - now) / 1000);
    note(existing, bucket, limit, windowMs, retryAfterSeconds, orgId);
    return { allowed: false, retryAfterSeconds };
  }

  existing.count += 1;
  return { allowed: true };
}

/**
 * Being throttled is invisible today: the caller gets a 429 and nobody here
 * ever finds out (ZUR-10). One `warn` line per window says who hit which
 * limit, which is what an operator needs to tell "a customer's pipeline is
 * stuck" apart from "someone is scraping us".
 *
 * Once per window, not once per refused request: a script that keeps calling
 * would otherwise write a line per attempt and drown the log it exists to
 * make readable. The window object is the natural place to remember that —
 * a new window is a new object, so the flag resets with it.
 *
 * The key itself is never logged. For the org-scoped buckets `org_id` is the
 * useful identifier anyway, and the rest are keyed by client address, which
 * is not something to write to stdout for every bot that finds the waitlist
 * form (ADR-0018: ids and counts only).
 */
function note(
  window: Window,
  bucket: string,
  limit: number,
  windowMs: number,
  retryAfterSeconds: number,
  orgId?: string,
): void {
  if (window.noted) return;
  window.noted = true;
  log.warn("rate_limited", {
    bucket,
    org_id: orgId,
    limit,
    window_seconds: Math.round(windowMs / 1000),
    retry_after_seconds: retryAfterSeconds,
  });
}

/**
 * Same check as `checkRateLimit`, collapsed to the one thing every route
 * does with the result: pass through on `null`, or return the 429 with a
 * `retry-after` header. One place for that response shape so routes don't
 * each reinvent it — each caller still owns its own `bucket`/`key`/`limit`,
 * i.e. its own counter.
 */
export function rateLimitOrError(
  bucket: string,
  key: string,
  limit: number,
  windowMs: number,
  orgId?: string,
): Response | null {
  const limited = checkRateLimit(bucket, key, limit, windowMs, orgId);
  if (limited.allowed) return null;
  return error("rate limit exceeded", 429, {
    "retry-after": String(limited.retryAfterSeconds),
  });
}

function evictOldest(): void {
  let oldestKey: string | undefined;
  let oldestReset = Infinity;
  for (const [k, w] of windows) {
    if (w.resetAt < oldestReset) {
      oldestReset = w.resetAt;
      oldestKey = k;
    }
  }
  if (oldestKey) windows.delete(oldestKey);
}

/** Test-only: clear all tracked windows between test cases. */
export function resetRateLimits(): void {
  windows.clear();
}
