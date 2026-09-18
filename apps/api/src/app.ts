import { error, withCors } from "./http/respond";
import { Router } from "./http/router";
import { id } from "./ids";
import { log } from "./log";
import { registerAdminRoutes } from "./routes/admin";
import { registerApprovalRoutes } from "./routes/approvals";
import { registerAuthRoutes } from "./routes/auth";
import { registerBillingRoutes } from "./routes/billing";
import { registerDashboardRoutes } from "./routes/dashboard";
import { registerPublicRoutes } from "./routes/public";
import { registerSlackRoutes } from "./routes/slack";

/**
 * Composition root for the HTTP API. Every endpoint is registered here and
 * nowhere else; `handle` is what Bun.serve (index.ts) and the tests call.
 *
 * Order matters only for the literal-vs-param overlap inside a route module
 * (a module registers its literal paths before its `:id` paths).
 */
export const router = new Router();

registerPublicRoutes(router);
registerAuthRoutes(router);
registerApprovalRoutes(router);
registerSlackRoutes(router);
registerBillingRoutes(router);
registerAdminRoutes(router);
registerDashboardRoutes(router);

/** Echo a caller-supplied id only when it is short and boring; otherwise mint one. */
function requestIdFor(req: Request): string {
  const incoming = req.headers.get("x-request-id");
  return incoming && /^[A-Za-z0-9._-]{1,64}$/.test(incoming) ? incoming : id("req");
}

function withRequestId(response: Response, requestId: string): Response {
  // Rebuilt rather than mutated: a Response's headers can be immutable.
  const headers = new Headers(response.headers);
  headers.set("x-request-id", requestId);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Every request goes through here: one log line when it finishes, an
 * `x-request-id` header to match what a caller saw with that line, and a
 * last-resort catch so an unexpected throw is logged with its stack and the
 * caller gets a plain 500 instead of Bun's default error page.
 *
 * The line carries the path but never the query string or body — both can
 * hold tokens or Approval Request content.
 */
export async function handle(req: Request): Promise<Response> {
  const started = performance.now();
  const requestId = requestIdFor(req);
  const url = new URL(req.url);
  let response: Response;
  try {
    response =
      req.method === "OPTIONS"
        ? new Response(null, { status: 204 })
        : ((await router.dispatch(req, url)) ?? error("not found", 404));
  } catch (err) {
    log.error("http.unhandled", {
      request_id: requestId,
      method: req.method,
      path: url.pathname,
      error: err,
    });
    response = error("internal error", 500);
  }
  response = withRequestId(withCors(response, req), requestId);

  const fields = {
    request_id: requestId,
    method: req.method,
    path: url.pathname,
    status: response.status,
    duration_ms: Math.round(performance.now() - started),
  };
  // Uptime checks hit /health every few minutes; keep them out of the default level.
  if (url.pathname === "/health" && response.status === 200) log.debug("http.request", fields);
  else if (response.status >= 500) log.error("http.request", fields);
  else log.info("http.request", fields);
  return response;
}
