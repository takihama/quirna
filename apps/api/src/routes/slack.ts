import { json } from "../http/respond";
import type { Router } from "../http/router";
import {
  handleSlackCommand,
  handleSlackEvents,
  handleSlackInteractive,
  handleSlackOAuthCallback,
} from "../slack";

/**
 * Slack's inbound calls. Each handler verifies the Slack signature itself.
 * Slack creates Approval Requests, never decides them — docs/adr/0001.
 */
export function registerSlackRoutes(router: Router): void {
  router.post("/v1/slack/command", async ({ req }) => {
    const result = await handleSlackCommand(req);
    return json(result.body, result.status);
  });
  router.get("/v1/slack/oauth/callback", ({ req }) => handleSlackOAuthCallback(req));
  router.post("/v1/slack/events", ({ req }) => handleSlackEvents(req));
  router.post("/v1/slack/interactive", ({ req }) => handleSlackInteractive(req));
}
