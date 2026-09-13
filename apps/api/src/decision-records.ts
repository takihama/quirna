/**
 * Signed decision records (ADR-0016). Each decision is signed with the
 * platform key at the moment it is written, over a canonical JSON payload
 * that carries what an auditor needs without joining anything else.
 *
 * Verification needs only the public JWKS: find the key by `kid`, then
 * Ed25519-verify `signature` (base64url) over the UTF-8 bytes of
 * `signed_payload`. Nothing Quirna-specific is required to check it.
 */
import type { DecisionValue, Identifiers, PolicyPath } from "@quirna/shared";
import { signBytesSync } from "./keys";

export const DECISION_RECORD_TYPE = "quirna.decision";
export const DECISION_RECORD_VERSION = 1;

export type DecisionRecordPayload = {
  type: typeof DECISION_RECORD_TYPE;
  v: typeof DECISION_RECORD_VERSION;
  decision_id: string;
  org_id: string;
  approval_id: string;
  decision: DecisionValue;
  decided_at: string;
  decided_by: { user_id: string; email: string };
  request: {
    kind: string;
    identifiers: Identifiers;
    message: string;
    requester_id: string;
    environment: string;
    tier: string;
    created_at: string;
  };
  policy: { name: string; paths: PolicyPath[] };
  /** Request status right after this decision: still pending, or terminal. */
  outcome: string;
  /** Index into `policy.paths` that this decision completed, or null. */
  satisfied_path: number | null;
};

/**
 * JSON with object keys sorted at every level and no whitespace. For the
 * value types a payload holds (strings, integers, booleans, null, arrays,
 * plain objects) this matches RFC 8785, so any JCS library reproduces it.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error("canonicalJson: only safe integers");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  throw new Error(`canonicalJson: unsupported ${typeof value}`);
}

export function signDecisionRecord(payload: DecisionRecordPayload): {
  signed_payload: string;
  signature: string;
  kid: string;
} {
  const signed_payload = canonicalJson(payload);
  const { kid, signature } = signBytesSync(new TextEncoder().encode(signed_payload));
  return { signed_payload, signature, kid };
}
