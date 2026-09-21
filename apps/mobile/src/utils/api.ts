import { auth } from "./auth";

const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://127.0.0.1:3000";

export type Tier = "routine" | "elevated" | "critical";
export type Status = "pending" | "approved" | "rejected" | "timed_out";

export type Approval = {
  id: string;
  kind: string;
  identifiers: Record<string, string>;
  message: string;
  requester_id: string;
  requester_name: string;
  environment: string | null;
  tier: Tier;
  status: Status;
  created_at: string;
  timeout_at: string;
  decided_at: string | null;
  approved_count: number;
  policy: {
    group_id: string;
    name: string;
    tier: Tier;
    required_approvals: number;
    requester_can_approve: boolean;
    timeout_seconds: number;
  };
};

/**
 * `status: "pending"` isn't terminal — it means the caller already decided
 * (`my_decision` set) but the request is still open, awaiting other
 * approvers. Deliberate deviation from the design canvas; see
 * docs/mobile-design.md.
 */
export type ActivityItem = {
  id: string;
  kind: string;
  message: string;
  requester_name: string;
  environment: string | null;
  tier: Tier;
  status: Status;
  decided_at: string;
  my_decision: "approved" | "rejected" | null;
};

export type Me = {
  user: {
    id: string;
    org_id: string;
    email: string;
    name: string;
    role: "admin" | "approver";
  };
  org: { id: string; name: string } | null;
  device: { id: string; push_enabled: boolean; push_registered: boolean };
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;

/**
 * Called when the API rejects a token this phone actually sent — the session
 * was signed out somewhere else, or the User was removed from the
 * Organization. `AuthProvider` registers it and ends the local session there;
 * without it a dead token left the inbox showing an error forever, with no way
 * back to Sign in but the Settings screen.
 */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await auth.getToken();
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  const data = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok) {
    // `/v1/auth/*` answers 401 to a wrong code or a spent enroll link, which
    // says nothing about the session — only a rejected `authorization` header
    // does.
    if (response.status === 401 && token && !path.startsWith("/v1/auth/")) onUnauthorized?.();
    throw new ApiError(data.error ?? "Request failed", response.status);
  }
  return data;
}

export const api = {
  requestOtp: (email: string, org_id?: string) =>
    request<{
      ok: true;
      code_sent?: boolean;
      can_signup?: boolean;
      dev_otp?: string;
      orgs?: { id: string; name: string }[];
    }>("/v1/auth/otp/request", {
      method: "POST",
      body: JSON.stringify({ email, org_id }),
    }),
  verifyOtp: (email: string, code: string, org_id?: string, push_token?: string) =>
    request<{ token: string; user: { id: string; email: string } }>("/v1/auth/otp", {
      method: "POST",
      body: JSON.stringify({ email, code, org_id, push_token }),
    }),
  claimMagic: (token: string, push_token?: string) =>
    request<{ token: string; user: { id: string; email: string } }>("/v1/auth/magic", {
      method: "POST",
      body: JSON.stringify({ token, push_token }),
    }),
  signOut: () => request<{ ok: true }>("/v1/auth/signout", { method: "POST" }),
  me: () => request<Me>("/v1/me"),
  inbox: () => request<{ approvals: Approval[] }>("/v1/approvals"),
  activity: () => request<{ items: ActivityItem[] }>("/v1/activity"),
  get: (id: string) => request<Approval>(`/v1/approvals/${id}`),
  challenge: (id: string) =>
    request<{ nonce: string }>(`/v1/approvals/${id}/challenge`, {
      method: "POST",
    }),
  decide: (id: string, decision: "approved" | "rejected", nonce: string) =>
    request<Approval>(`/v1/approvals/${id}/decide`, {
      method: "POST",
      body: JSON.stringify({ decision, nonce }),
    }),
  registerDevice: (body: {
    platform?: "mobile";
    push_token?: string | null;
    push_enabled?: boolean;
  }) =>
    request<{ ok: true; push_enabled: boolean; push_registered: boolean }>("/v1/devices", {
      method: "POST",
      body: JSON.stringify(body),
    }),
};
