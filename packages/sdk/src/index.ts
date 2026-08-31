import {
  TIMESTAMP_SKEW_MS,
  WEBHOOK_HEADERS,
  type Approval,
  type CreateApprovalInput,
  type WebhookBody,
} from "@checkpoint/shared";

export type CheckpointClientOptions = {
  apiKey: string;
  baseUrl: string;
};

export class Checkpoint {
  constructor(private readonly options: CheckpointClientOptions) {}

  get approvals() {
    return {
      create: (input: CreateApprovalInput) => this.create(input),
      get: (id: string) => this.get(id),
    };
  }

  async create(input: CreateApprovalInput): Promise<Approval> {
    return this.request<Approval>("/v1/approvals", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async get(id: string): Promise<Approval> {
    return this.request<Approval>(`/v1/approvals/${id}`);
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(new URL(path, this.options.baseUrl), {
      ...init,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.options.apiKey}`,
        ...init.headers,
      },
    });
    const data = (await res.json()) as T & { error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? `checkpoint request failed: ${res.status}`);
    }
    return data;
  }
}

export type Jwks = { keys: JsonWebKey[] };

export async function fetchJwks(baseUrl: string): Promise<Jwks> {
  const res = await fetch(new URL("/v1/.well-known/jwks.json", baseUrl));
  if (!res.ok) throw new Error("failed to fetch JWKS");
  return (await res.json()) as Jwks;
}

function header(headers: Headers, name: string): string | null {
  return headers.get(name) ?? headers.get(name.toLowerCase());
}

export async function verifyCallback(
  rawBody: string,
  headers: Headers,
  jwksOrUrl: Jwks | string,
): Promise<WebhookBody> {
  const timestamp = header(headers, WEBHOOK_HEADERS.timestamp);
  const eventId = header(headers, WEBHOOK_HEADERS.eventId);
  const kid = header(headers, WEBHOOK_HEADERS.keyId);
  const signature = header(headers, WEBHOOK_HEADERS.signature);
  if (!timestamp || !eventId || !kid || !signature) {
    throw new Error("missing checkpoint signature headers");
  }

  const ts = Date.parse(timestamp);
  if (Number.isNaN(ts) || Math.abs(Date.now() - ts) > TIMESTAMP_SKEW_MS) {
    throw new Error("callback timestamp outside allowed window");
  }

  const jwks =
    typeof jwksOrUrl === "string" ? await fetchJwks(jwksOrUrl) : jwksOrUrl;
  const jwk = jwks.keys.find((k) => k.kid === kid);
  if (!jwk) throw new Error("unknown signing key");

  const key = await crypto.subtle.importKey("jwk", jwk, "Ed25519", true, [
    "verify",
  ]);
  const ok = await crypto.subtle.verify(
    "Ed25519",
    key,
    Buffer.from(signature, "base64url"),
    new TextEncoder().encode(`${timestamp}.${eventId}.${rawBody}`),
  );
  if (!ok) throw new Error("invalid callback signature");

  const body = JSON.parse(rawBody) as WebhookBody;
  if (body.event_id !== eventId) throw new Error("event_id mismatch");
  if (body.timestamp !== timestamp) throw new Error("timestamp mismatch");
  return body;
}

export type { Approval, CreateApprovalInput, WebhookBody };
