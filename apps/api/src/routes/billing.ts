import { handlePolarWebhook } from "../billing";
import { json } from "../http/respond";
import type { Router } from "../http/router";

/**
 * Polar's inbound calls (ZUR-29). The handler verifies Polar's signature
 * itself, like the Slack routes. The Console's own billing actions
 * (checkout, portal) are dashboard routes, behind a session.
 *
 * Not rate limited per IP, unlike other unauthenticated routes: every
 * delivery comes from Polar's few addresses, and ten refused deliveries in a
 * row make Polar disable the endpoint for every org. The signature check is
 * one HMAC, which is cheaper than the limiter would save.
 */
export function registerBillingRoutes(router: Router): void {
  router.post("/v1/billing/polar/webhook", async ({ req }) => {
    const result = await handlePolarWebhook(req);
    return json(result.body, result.status);
  });
}
