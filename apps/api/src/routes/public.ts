import { config } from "../config";
import { clientIp, error, json, readJson } from "../http/respond";
import type { Router } from "../http/router";
import { jwks } from "../keys";
import { rateLimitOrError } from "../rate-limit";
import { joinWaitlist, notifyWaitlist } from "../waitlist";

/** Unauthenticated endpoints: liveness, the webhook-verification JWKS, the site's waitlist. */
export function registerPublicRoutes(router: Router): void {
  router.get("/health", () => json({ ok: true }));
  router.get("/v1/.well-known/jwks.json", async () => json(await jwks()));
  router.post("/v1/waitlist", ({ req }) => waitlist(req));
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
