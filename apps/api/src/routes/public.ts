import { config } from "../config";
import { databaseReachable } from "../db";
import { confirmDeletion } from "../deletion";
import { clientIp, error, json, readJson } from "../http/respond";
import type { Router } from "../http/router";
import { jwks } from "../keys";
import { rateLimitOrError } from "../rate-limit";
import { joinWaitlist, notifyWaitlist } from "../waitlist";

/** Unauthenticated endpoints: liveness, the webhook-verification JWKS, the site's waitlist. */
export function registerPublicRoutes(router: Router): void {
  router.get("/health", () => health());
  router.get("/v1/.well-known/jwks.json", async () => json(await jwks()));
  router.post("/v1/waitlist", ({ req }) => waitlist(req));
  router.get("/v1/deletion/confirm", ({ url }) => confirmRoute(url));
}

/**
 * The link mailed to confirm a deletion (ADR-0025). Public on purpose: it
 * proves the mailbox, which a Console session does not, so requiring a
 * session here would test the wrong thing. The token is single-use, expires
 * in a day, and only ever starts a thirty-day clock that the Console can
 * stop — so the worst a leaked link does is schedule something visible and
 * reversible.
 *
 * Answers a redirect rather than JSON: a person is reading this in a browser.
 */
async function confirmRoute(url: URL): Promise<Response> {
  const token = url.searchParams.get("token") ?? "";
  const origin = config.dashboardOrigins[0] ?? "http://localhost:3001";
  if (!token) return Response.redirect(`${origin}/?deletion=invalid`, 302);
  const result = await confirmDeletion(token);
  const query =
    "error" in result ? "deletion=invalid" : `deletion=scheduled&subject=${result.subject}`;
  return Response.redirect(`${origin}/?${query}`, 302);
}

/**
 * Liveness for uptime checks. Touches SQLite so "process up, volume gone"
 * reads as down instead of a cheerful 200.
 */
function health(): Response {
  if (!databaseReachable()) return error("database unavailable", 503);
  return json({ ok: true });
}

/**
 * The site's "Join the waitlist" form. Rate limited per client address
 * (behind Coolify's proxy that is X-Forwarded-For) so a script cannot fill
 * the table; the body itself is capped in joinWaitlist.
 */
async function waitlist(req: Request): Promise<Response> {
  const limited = rateLimitOrError(
    "waitlist:join",
    clientIp(req),
    config.waitlistRateLimit,
    config.waitlistRateWindowMs,
  );
  if (limited) return limited;
  const body = (await readJson(req)) as Record<string, unknown> | null;
  if (!body) return error("invalid json", 400);
  const result = joinWaitlist(body);
  if ("error" in result) return error(result.error, result.status);
  if (result.created) void notifyWaitlist(result.entry);
  return json({ ok: true }, result.created ? 201 : 200);
}
