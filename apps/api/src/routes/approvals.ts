import type { CreateApprovalInput, DecisionValue } from "@quirna/shared";
import {
  activityFor,
  applyDecision,
  cancelApproval,
  consumeChallenge,
  createApproval,
  createChallenge,
  getApproval,
  inboxFor,
} from "../approvals";
import { requireApiKey, requireSession, systemForKey, touchApiKey } from "../auth";
import { deliverCallback, notifyPush } from "../callbacks";
import { config } from "../config";
import { error, json, readJson } from "../http/respond";
import type { Router } from "../http/router";
import { rateLimitOrError } from "../rate-limit";
import { notifySlack, updateSlackMessage } from "../slack";

/**
 * The approval loop over HTTP. A System (API key) creates and reads; a
 * signed-in User (phone) lists, challenges, decides and cancels. Side
 * effects after a state change — push, Slack, webhook — are fired and
 * forgotten here so the response never waits on a third party.
 */
export function registerApprovalRoutes(router: Router): void {
  router.post("/v1/approvals", ({ req }) => create(req));
  router.get("/v1/approvals", ({ req }) => inbox(req));
  router.get("/v1/activity", ({ req }) => activity(req));
  router.post("/v1/approvals/:id/challenge", ({ req, params }) =>
    challengeApproval(req, params.id!),
  );
  router.post("/v1/approvals/:id/decide", ({ req, params }) => decideApproval(req, params.id!));
  router.post("/v1/approvals/:id/cancel", ({ req, params }) =>
    cancelApprovalRoute(req, params.id!),
  );
  router.get("/v1/approvals/:id", ({ req, params }) => readOne(req, params.id!));
}

async function create(req: Request): Promise<Response> {
  const auth = requireApiKey(req);
  if (!auth) return error("unauthorized", 401);
  const limited = rateLimitOrError(
    "approvals:create",
    auth.apiKeyId,
    config.apiKeyRateLimit,
    config.apiKeyRateWindowMs,
    auth.orgId,
  );
  if (limited) return limited;
  const body = (await readJson(req)) as CreateApprovalInput | null;
  if (!body) return error("invalid json", 400);
  // A System registered with an explicit "May request" list is held to it.
  const system = systemForKey(auth.apiKeyId);
  const allowedKinds = system ? (JSON.parse(system.kinds || "[]") as string[]) : [];
  if (
    allowedKinds.length &&
    typeof body.kind === "string" &&
    !allowedKinds.includes(body.kind.trim())
  ) {
    return error(`this system may not request ${body.kind.trim()}`, 403);
  }
  const result = createApproval(auth.orgId, body, { apiKeyId: auth.apiKeyId });
  if ("error" in result) return error(result.error, result.status);
  touchApiKey(auth.keyId);
  void notifySlack(result.approval); // no-op unless the request carries Slack identifiers
  if (result.approval.auto_approved) {
    void deliverCallback(result.approval);
  } else {
    void notifyPush(result.approval);
  }
  return json(result.approval, 201);
}

async function readOne(req: Request, approvalId: string): Promise<Response> {
  const key = requireApiKey(req);
  const session = requireSession(req);
  const orgId = key?.orgId ?? session?.user.org_id;
  if (!orgId) return error("unauthorized", 401);
  const approval = getApproval(orgId, approvalId);
  if (!approval) return error("not found", 404);
  return json(approval);
}

async function inbox(req: Request): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  return json({ approvals: inboxFor(session.user) });
}

async function activity(req: Request): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  return json({ items: activityFor(session.user) });
}

async function challengeApproval(req: Request, approvalId: string): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  const result = createChallenge(session.user, approvalId);
  if ("error" in result) return error(result.error, result.status);
  return json(result);
}

/**
 * Decide a request. **The caller is the phone. It is always the phone.**
 *
 * Read the checks below and you will notice that nothing here is specific to
 * a device: any eligible user session with a live challenge nonce can decide,
 * which makes a "decide from the Console" screen look like a small, obvious
 * addition. It is not on the table — ADR-0002, reaffirmed 2026-09-20. Deciding
 * out-of-band from the calling system, on the approver's own device, is what
 * the product *is*; a browser tab next to the one that configured the policy
 * is a button in a chat window with extra steps.
 *
 * The permissiveness is an accident of implementation, not permission. It
 * exists because the biometric ceremony happens in the app: the phone asks for
 * Face ID, then exchanges the challenge. The server verifies that the nonce was
 * issued to this user for this approval, not that a human was present — so if
 * server-verified presence is ever wanted, that is a WebAuthn-shaped change on
 * the phone, not a reason to open a second surface.
 */
async function decideApproval(req: Request, approvalId: string): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  const body = (await readJson(req)) as {
    decision?: DecisionValue;
    nonce?: string;
  } | null;
  if (body?.decision !== "approved" && body?.decision !== "rejected") {
    return error("decision must be approved or rejected", 400);
  }
  if (!body.nonce || !consumeChallenge(session.user.id, approvalId, body.nonce)) {
    return error("biometric challenge missing or expired", 403);
  }
  const result = applyDecision(session.user, approvalId, body.decision);
  if ("error" in result) return error(result.error, result.status);
  void updateSlackMessage(result.approval); // no-op unless this request has a Slack message
  if (result.becameTerminal) {
    void deliverCallback(result.approval);
  } else {
    // Still pending (for example 1 of 2): tell the remaining approvers.
    void notifyPush(result.approval);
  }
  return json(result.approval);
}

async function cancelApprovalRoute(req: Request, approvalId: string): Promise<Response> {
  const session = requireSession(req);
  if (!session) return error("unauthorized", 401);
  const result = cancelApproval(session.user.org_id, approvalId, session.user.id);
  if ("error" in result) return error(result.error, result.status);
  void updateSlackMessage(result.approval);
  void deliverCallback(result.approval);
  return json(result.approval);
}
