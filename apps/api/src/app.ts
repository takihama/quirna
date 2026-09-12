import { error, withCors } from "./http/respond";
import { Router } from "./http/router";
import { handleAdmin } from "./routes/admin";
import { registerApprovalRoutes } from "./routes/approvals";
import { registerAuthRoutes } from "./routes/auth";
import { handleDashboard } from "./routes/dashboard";
import { registerPublicRoutes } from "./routes/public";
import { registerSlackRoutes } from "./routes/slack";

/**
 * Composition root for the HTTP API. Every endpoint is registered here and
 * nowhere else; `handle` is what Bun.serve (index.ts) and the tests call.
 *
 * Order matters only for the two prefix mounts, which run first, and for the
 * literal-vs-param overlap inside a route module (a module registers its
 * literal paths before its `:id` paths).
 */
export const router = new Router()
  .mount("/v1/admin/", handleAdmin)
  .mount("/v1/dashboard/", handleDashboard);

registerPublicRoutes(router);
registerAuthRoutes(router);
registerApprovalRoutes(router);
registerSlackRoutes(router);

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return withCors(new Response(null, { status: 204 }), req);
  }
  const url = new URL(req.url);
  const response = (await router.dispatch(req, url)) ?? error("not found", 404);
  return withCors(response, req);
}
