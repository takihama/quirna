import {
  type Approval,
  type CreateApprovalInput,
  type Jwk,
  TIMESTAMP_SKEW_MS,
  WEBHOOK_HEADERS,
  type WebhookBody,
} from "./types";

const DEFAULT_BASE_URL = "https://api.quirna.com";

export type QuirnaClientOptions = {
  /**
   * Your Quirna API key. Required and explicit: where it comes from is the
   * integrator's decision, not ours — reading an env var of our choosing
   * behind their back would be one more invisible thing to get wrong.
   */
  apiKey: string;
  /** Defaults to `QUIRNA_BASE_URL`, then to Quirna's production API. */
  baseUrl?: string;
};

export type WaitOptions = {
  intervalMs?: number;
  timeoutMs?: number;
};

export class QuirnaError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "QuirnaError";
  }
}

/** Read an env var without assuming `process` exists (browsers, workers). */
function env(name: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[name];
}

export class Quirna {
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(options: QuirnaClientOptions) {
    // An empty string is the shape a missing env var takes at the call site
    // (`process.env.QUIRNA_API_KEY ?? ""`), so catch it here rather than
    // letting it become a 401 on the first request.
    if (!options.apiKey) {
      throw new QuirnaError("missing API key: pass { apiKey }", 401, "missing_api_key");
    }
    this.apiKey = options.apiKey;
    this.baseUrl = options.baseUrl ?? env("QUIRNA_BASE_URL") ?? DEFAULT_BASE_URL;
  }

  get approvals() {
    return {
      create: (input: CreateApprovalInput) => this.create(input),
      get: (id: string) => this.get(id),
      wait: (id: string, options?: WaitOptions) => this.wait(id, options),
      require: (input: CreateApprovalInput, options?: WaitOptions) => this.require(input, options),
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
        throw new QuirnaError("wait timed out", 408, "wait_timeout");
      }
      const remaining = timeoutMs - (Date.now() - started);
      await sleep(Math.min(intervalMs, Math.max(remaining, 0)));
    }
  }

  /**
   * Create a request and block until it is decided — `create` + `wait` in one
   * call. Returns immediately when a Policy auto-approved the request without
   * asking anyone.
   *
   * This holds the calling code for as long as it takes a human to answer (up
   * to `timeoutMs`, 15 minutes by default). Good for scripts, jobs and agents.
   * For a request with a user waiting on the other end, prefer `create` with a
   * `callback_url` and let the webhook resume the work.
   */
  async require(input: CreateApprovalInput, options?: WaitOptions): Promise<Approval> {
    const approval = await this.create(input);
    if (approval.status !== "pending") return approval;
    return this.wait(approval.id, options);
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(new URL(path, this.baseUrl), {
      ...init,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
        ...init.headers,
      },
    });
    const data = (await res.json()) as T & { error?: string; code?: string };
    if (!res.ok) {
      throw new QuirnaError(
        data.error ?? `quirna request failed: ${res.status}`,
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

export type Jwks = { keys: Jwk[] };

function defaultBaseUrl(): string {
  return env("QUIRNA_BASE_URL") ?? DEFAULT_BASE_URL;
}

export async function fetchJwks(baseUrl: string = defaultBaseUrl()): Promise<Jwks> {
  const res = await fetch(new URL("/v1/.well-known/jwks.json", baseUrl));
  if (!res.ok) throw new QuirnaError("failed to fetch JWKS", res.status);
  return (await res.json()) as Jwks;
}

/**
 * JWKS by base URL. Callbacks arrive one per decision, and the signing keys
 * change only on rotation, so fetching the set on every callback would be a
 * network round-trip per webhook for a value that is almost always identical.
 */
const jwksCache = new Map<string, Jwks>();

/** Resolve the JWKS for a base URL, refetching when `kid` isn't in the cache. */
async function jwksFor(baseUrl: string, kid: string): Promise<Jwks> {
  const cached = jwksCache.get(baseUrl);
  if (cached?.keys.some((k) => k.kid === kid)) return cached;
  // Either nothing cached, or a key we've never seen — which is what a
  // rotation looks like from here. Refetch before deciding it's unknown.
  const fresh = await fetchJwks(baseUrl);
  jwksCache.set(baseUrl, fresh);
  return fresh;
}

function header(headers: Headers, name: string): string | null {
  return headers.get(name) ?? headers.get(name.toLowerCase());
}

/** Decode base64url without `Buffer`, which only exists on Node and Bun. */
function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Verify a callback's signature and return its body, or throw.
 *
 * `jwksOrUrl` is an escape hatch — pass a base URL to verify against a
 * self-hosted or staging API, or a `Jwks` you already hold to skip the fetch
 * entirely (tests do this). Left out, it uses the same API the client does.
 */
export async function verifyCallback(
  rawBody: string,
  headers: Headers,
  jwksOrUrl?: Jwks | string,
): Promise<WebhookBody> {
  const timestamp = header(headers, WEBHOOK_HEADERS.timestamp);
  const eventId = header(headers, WEBHOOK_HEADERS.eventId);
  const kid = header(headers, WEBHOOK_HEADERS.keyId);
  const signature = header(headers, WEBHOOK_HEADERS.signature);
  if (!timestamp || !eventId || !kid || !signature) {
    throw new QuirnaError("missing quirna signature headers", 401, "missing_signature");
  }

  const ts = Date.parse(timestamp);
  if (Number.isNaN(ts) || Math.abs(Date.now() - ts) > TIMESTAMP_SKEW_MS) {
    throw new QuirnaError("callback timestamp outside allowed window", 401, "timestamp_skew");
  }

  const jwks =
    typeof jwksOrUrl === "object" ? jwksOrUrl : await jwksFor(jwksOrUrl ?? defaultBaseUrl(), kid);
  const jwk = jwks.keys.find((k) => k.kid === kid);
  if (!jwk) {
    throw new QuirnaError("unknown signing key", 401, "unknown_key");
  }

  const key = await crypto.subtle.importKey("jwk", jwk, "Ed25519", true, ["verify"]);
  const ok = await crypto.subtle.verify(
    "Ed25519",
    key,
    base64UrlToBytes(signature),
    new TextEncoder().encode(`${timestamp}.${eventId}.${rawBody}`),
  );
  if (!ok) {
    throw new QuirnaError("invalid callback signature", 401, "bad_signature");
  }

  const body = JSON.parse(rawBody) as WebhookBody;
  if (body.event_id !== eventId) {
    throw new QuirnaError("event_id mismatch", 401, "event_mismatch");
  }
  if (body.timestamp !== timestamp) {
    throw new QuirnaError("timestamp mismatch", 401, "timestamp_mismatch");
  }
  return body;
}

export type {
  Approval,
  ApprovalStatus,
  CreateApprovalInput,
  DecisionValue,
  Identifiers,
  Jwk,
  PolicyPath,
  PolicyRequirement,
  PolicySnapshot,
  Tier,
  WebhookBody,
} from "./types";
// Re-exported by name, not with `export *`: this module imports several of
// these for its own use, and `export *` silently drops any name that is also
// bound locally — leaving consumers unable to import `Approval` at all.
export {
  APPROVAL_STATUSES,
  DECISIONS,
  TIERS,
  TIMESTAMP_SKEW_MS,
  WEBHOOK_HEADERS,
} from "./types";
