import type { Approval } from "@quirna/sdk";

/**
 * Turning an Approval into what the model reads.
 *
 * This module is the safety surface of the package. Everything else moves
 * bytes; this decides what an agent believes it is allowed to do next, and
 * the only reader is a language model that will act on the text.
 *
 * One rule governs all of it: **the tool succeeds only when the action is
 * authorized.** `approved` returns a normal result; `rejected`, `timed_out`,
 * `cancelled` and "still pending" all return `isError: true`.
 *
 * That is not a category mistake — a rejection is the product working, not a
 * failure. It is fail-closed, the same posture the API already takes when a
 * Policy condition is missing or incomparable (a human is asked) and when an
 * org runs past its plan ceiling (the request is created, never auto-approved).
 * An agent loop that treats a non-error result as "carry on" is the failure
 * mode with real consequences here, and `isError` is the one signal every MCP
 * client surfaces to the model. A wrongly-loud rejection costs a retry; a
 * quietly-successful one costs whatever the agent was about to do.
 */

export type ToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent: Record<string, unknown>;
  isError: boolean;
};

/** The machine-readable half, identical across every outcome. */
function structured(approval: Approval, authorized: boolean): Record<string, unknown> {
  return {
    approval_id: approval.id,
    status: approval.status,
    authorized,
    kind: approval.kind,
    message: approval.message,
    tier: approval.tier,
    environment: approval.environment,
    auto_approved: approval.auto_approved ?? false,
    decided_by: approval.decided_by,
    decided_at: approval.decided_at,
    approved_count: approval.approved_count,
    policy: approval.policy.name,
    timeout_at: approval.timeout_at,
  };
}

function result(approval: Approval, authorized: boolean, text: string): ToolResult {
  return {
    content: [{ type: "text", text }],
    structuredContent: structured(approval, authorized),
    isError: !authorized,
  };
}

/** The line every non-approval ends with, phrased for a model about to act. */
const DO_NOT_PROCEED =
  "Do NOT perform the action. Report this outcome to the user instead of working around it.";

/**
 * The outcome of a settled — or still-pending — Approval Request.
 *
 * `pending` reaches here only because *we* stopped waiting, never because the
 * request is over: the human can still decide on their phone, and the id in
 * the text is how the agent picks the answer back up.
 */
export function describe(approval: Approval): ToolResult {
  switch (approval.status) {
    case "approved": {
      if (approval.auto_approved) {
        return result(
          approval,
          true,
          `APPROVED automatically (${approval.id}). The "${approval.policy.name}" policy's ` +
            "condition did not match this request, so no human was asked. You may proceed.",
        );
      }
      const who = approval.decided_by ? ` by ${approval.decided_by}` : "";
      const when = approval.decided_at ? ` at ${approval.decided_at}` : "";
      return result(
        approval,
        true,
        `APPROVED (${approval.id}). Authorized${who}${when} under the ` +
          `"${approval.policy.name}" policy. You may proceed with: ${approval.message}`,
      );
    }

    case "rejected": {
      const who = approval.decided_by ? ` by ${approval.decided_by}` : "";
      return result(
        approval,
        false,
        `REJECTED (${approval.id}). A human explicitly denied this${who}. ${DO_NOT_PROCEED}`,
      );
    }

    case "timed_out":
      return result(
        approval,
        false,
        `TIMED OUT (${approval.id}). Nobody decided before the request expired at ` +
          `${approval.timeout_at}, so it was never authorized. ${DO_NOT_PROCEED}`,
      );

    case "cancelled":
      return result(
        approval,
        false,
        `CANCELLED (${approval.id}). The request was withdrawn before anyone decided ` +
          `it, so it was never authorized. ${DO_NOT_PROCEED}`,
      );

    case "pending":
      return result(
        approval,
        false,
        `NOT DECIDED YET (${approval.id}). The request is live and waiting on a human; ` +
          `it expires at ${approval.timeout_at}. ${DO_NOT_PROCEED} ` +
          `To pick the answer back up, call check_approval with approval_id "${approval.id}".`,
      );
  }
}
