import { auth } from "./auth";

const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://127.0.0.1:3000";

export type Approval = {
  id: string;
  kind: string;
  identifiers: Record<string, string>;
  message: string;
  requester_id: string;
  status: "pending" | "approved" | "rejected" | "timed_out";
  created_at: string;
  timeout_at: string;
};

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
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
    throw new ApiError(data.error ?? "Request failed", response.status);
  }
  return data;
}

export const api = {
  claimInvite: (email: string, invite_token: string) =>
    request<{ ok: true; otp?: string }>("/v1/auth/invite/claim", {
      method: "POST",
      body: JSON.stringify({ email, invite_token }),
    }),
  verifyOtp: (email: string, code: string, push_token?: string) =>
    request<{ token: string; user: { id: string; email: string } }>(
      "/v1/auth/otp",
      {
        method: "POST",
        body: JSON.stringify({ email, code, push_token }),
      },
    ),
  me: () =>
    request<{
      user: { id: string; email: string; org_id: string };
      org: { id: string; name: string } | null;
    }>("/v1/me"),
  inbox: () => request<{ approvals: Approval[] }>("/v1/approvals"),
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
  registerPush: (push_token: string) =>
    request<{ ok: true }>("/v1/devices", {
      method: "POST",
      body: JSON.stringify({ push_token }),
    }),
};
