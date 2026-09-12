// In-memory fixed-window rate limiter. The API runs as a single Bun process
// (one sqlite file, no worker pool), so a process-local map is sufficient —
// no shared store needed unless we ever go multi-instance.

import { error } from "./http/respond";

type Window = { count: number; resetAt: number };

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
 */
export function checkRateLimit(
  bucket: string,
  key: string,
  limit: number,
  windowMs: number,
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
    return { allowed: false, retryAfterSeconds: Math.ceil((existing.resetAt - now) / 1000) };
  }

  existing.count += 1;
  return { allowed: true };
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
): Response | null {
  const limited = checkRateLimit(bucket, key, limit, windowMs);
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
