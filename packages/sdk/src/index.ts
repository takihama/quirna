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

export type WaitOptions = {
  intervalMs?: number;
  timeoutMs?: number;
};

export class CheckpointError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "CheckpointError";
  }
}

export class Checkpoint {
  constructor(private readonly options: CheckpointClientOptions) {}

  get approvals() {
    return {
      create: (input: CreateApprovalInput) => this.create(input),
      get: (id: string) => this.get(id),
      wait: (id: string, options?: WaitOptions) => this.wait(id, options),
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

  async wait(id: string, options: WaitOptions = {}): Promise<Approval> {
    const intervalMs = options.intervalMs ?? 2000;
    const timeoutMs = options.timeoutMs ?? 15 * 60 * 1000;
    const started = Date.now();
    for (;;) {
      const approval = await this.get(id);
      if (approval.status !== "pending") return approval;
      if (Date.now() - started >= timeoutMs) {
        throw new CheckpointError("wait timed out", 408, "wait_timeout");
      }
      const remaining = timeoutMs - (Date.now() - started);
      await sleep(Math.min(intervalMs, Math.max(remaining, 0)));
    }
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
    const data = (await res.json()) as T & { error?: string; code?: string };
    if (!res.ok) {
      throw new CheckpointError(
        data.error ?? `checkpoint request failed: ${res.status}`,
        res.status,
        data.code,
      );
    }
    return data;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type Jwks = { keys: JsonWebKey[] };

export async function fetchJwks(baseUrl: string): Promise<Jwks> {
  const res = await fetch(new URL("/v1/.well-known/jwks.json", baseUrl));
  if (!res.ok) throw new CheckpointError("failed to fetch JWKS", res.status);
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
    throw new CheckpointError(
      "missing checkpoint signature headers",
      401,
      "missing_signature",
    );
  }

  const ts = Date.parse(timestamp);
  if (Number.isNaN(ts) || Math.abs(Date.now() - ts) > TIMESTAMP_SKEW_MS) {
    throw new CheckpointError(
      "callback timestamp outside allowed window",
      401,
      "timestamp_skew",
    );
  }

  const jwks =
    typeof jwksOrUrl === "string" ? await fetchJwks(jwksOrUrl) : jwksOrUrl;
  const jwk = jwks.keys.find((k) => k.kid === kid);
  if (!jwk) {
    throw new CheckpointError("unknown signing key", 401, "unknown_key");
  }

  const key = await crypto.subtle.importKey("jwk", jwk, "Ed25519", true, [
    "verify",
  ]);
  const ok = await crypto.subtle.verify(
    "Ed25519",
    key,
    Buffer.from(signature, "base64url"),
    new TextEncoder().encode(`${timestamp}.${eventId}.${rawBody}`),
  );
  if (!ok) {
    throw new CheckpointError("invalid callback signature", 401, "bad_signature");
  }

  const body = JSON.parse(rawBody) as WebhookBody;
  if (body.event_id !== eventId) {
    throw new CheckpointError("event_id mismatch", 401, "event_mismatch");
  }
  if (body.timestamp !== timestamp) {
    throw new CheckpointError("timestamp mismatch", 401, "timestamp_mismatch");
  }
  return body;
}

export type { Approval, CreateApprovalInput, WebhookBody };
