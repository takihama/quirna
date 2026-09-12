import { afterEach, beforeEach, expect, test } from "bun:test";
import { createOrg } from "./admin";
import { createInvite } from "./auth";
import { db } from "./db";
import { __resetGoogleKeysCacheForTests } from "./google";
import { resetRateLimits } from "./rate-limit";
import { handle } from "./routes";

const GOOGLE_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
const GOOGLE_KID = "test-kid";

function b64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

async function makeGoogleKeyPair() {
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const publicJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  return {
    privateKey: keyPair.privateKey,
    jwk: { ...publicJwk, kid: GOOGLE_KID, alg: "RS256", use: "sig" },
  };
}

async function makeGoogleToken(
  privateKey: CryptoKey,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const header = { alg: "RS256", kid: GOOGLE_KID, typ: "JWT" };
  const payload = {
    iss: "https://accounts.google.com",
    aud: GOOGLE_CLIENT_ID,
    email: "person@example.com",
    email_verified: true,
    sub: "1234567890",
    name: "Person Example",
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...overrides,
  };
  const signingInput = `${b64url(header)}.${b64url(payload)}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${Buffer.from(signature).toString("base64url")}`;
}

function stubGoogleJwks(jwk: object) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("https://www.googleapis.com/oauth2/v3/certs")) {
      return new Response(JSON.stringify({ keys: [jwk] }), {
        headers: { "content-type": "application/json" },
      });
    }
    return original(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

beforeEach(() => {
  resetRateLimits();
});

afterEach(() => {
  db.exec(`
    DELETE FROM decisions;
    DELETE FROM decide_challenges;
    DELETE FROM approval_requests;
    DELETE FROM audit_events;
    DELETE FROM group_memberships;
    DELETE FROM kind_policies;
    DELETE FROM org_default_policies;
    DELETE FROM endpoint_allowlist;
    DELETE FROM groups;
    DELETE FROM sessions;
    DELETE FROM devices;
    DELETE FROM invites;
    DELETE FROM otps;
    DELETE FROM api_keys;
    DELETE FROM magic_links;
    DELETE FROM users;
    DELETE FROM orgs;
  `);
});

test("claim invite returns a session", async () => {
  const org = createOrg("Claim");
  const invite = createInvite(org.id, "bob@claim.test");
  const res = await handle(
    new Request("http://quirna.test/v1/auth/invite/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "bob@claim.test",
        invite_token: invite.inviteToken,
      }),
    }),
  );
  expect(res.status).toBe(200);
  const data = (await res.json()) as {
    token?: string;
    user?: { email: string };
  };
  expect(data.token).toBeTruthy();
  expect(data.user?.email).toBe("bob@claim.test");
});

test("claim invite for another email is 401", async () => {
  const org = createOrg("Claim");
  const invite = createInvite(org.id, "alice@claim.test");
  const res = await handle(
    new Request("http://quirna.test/v1/auth/invite/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "bob@claim.test",
        invite_token: invite.inviteToken,
      }),
    }),
  );
  expect(res.status).toBe(401);
});

async function postGoogle(body: Record<string, unknown>) {
  return handle(
    new Request("http://quirna.test/v1/auth/google", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

// One keypair for the whole file: Google itself never reuses a `kid` for two
// different keys, and our JWKS cache is process-lifetime, so a fresh keypair
// per test would just verify against a stale cached (wrong) public key.
const googleKeyPair = await makeGoogleKeyPair();
let restoreGoogleJwks: () => void;

beforeEach(() => {
  process.env.QUIRNA_GOOGLE_CLIENT_ID = GOOGLE_CLIENT_ID;
  __resetGoogleKeysCacheForTests();
  restoreGoogleJwks = stubGoogleJwks(googleKeyPair.jwk);
});

afterEach(() => {
  restoreGoogleJwks();
});

test("google sign-in: unknown email offers signup", async () => {
  const credential = await makeGoogleToken(googleKeyPair.privateKey, {
    email: "new-google-user@example.com",
  });
  const res = await postGoogle({ credential });
  expect(res.status).toBe(200);
  const data = (await res.json()) as { can_signup?: boolean };
  expect(data.can_signup).toBe(true);
});

test("google sign-in: org_name completes signup and issues a session + api key", async () => {
  const credential = await makeGoogleToken(googleKeyPair.privateKey, {
    email: "founder@example.com",
    name: "Ada Founder",
  });
  const res = await postGoogle({ credential, org_name: "Ada's Org" });
  expect(res.status).toBe(200);
  const data = (await res.json()) as {
    token?: string;
    api_key?: string;
    user?: { email: string; name: string };
  };
  expect(data.token).toBeTruthy();
  expect(data.api_key).toBeTruthy();
  expect(data.user?.email).toBe("founder@example.com");
  expect(data.user?.name).toBe("Ada Founder");
});

test("google sign-in: existing single-org user is signed in directly", async () => {
  const org = createOrg("Google Existing");
  createInvite(org.id, "member@example.com");
  const credential = await makeGoogleToken(googleKeyPair.privateKey, {
    email: "member@example.com",
  });
  const res = await postGoogle({ credential });
  expect(res.status).toBe(200);
  const data = (await res.json()) as { token?: string; user?: { email: string } };
  expect(data.token).toBeTruthy();
  expect(data.user?.email).toBe("member@example.com");
});

test("google sign-in: email spanning multiple orgs asks to disambiguate", async () => {
  const orgA = createOrg("Google Org A");
  const orgB = createOrg("Google Org B");
  createInvite(orgA.id, "shared@example.com");
  createInvite(orgB.id, "shared@example.com");
  const credential = await makeGoogleToken(googleKeyPair.privateKey, {
    email: "shared@example.com",
  });
  const first = await postGoogle({ credential });
  expect(first.status).toBe(200);
  const firstData = (await first.json()) as { orgs?: { id: string; name: string }[] };
  expect(firstData.orgs?.length).toBe(2);

  const chosen = firstData.orgs![0]!;
  const second = await postGoogle({ credential, org_id: chosen.id });
  expect(second.status).toBe(200);
  const secondData = (await second.json()) as { token?: string; user?: { org_id: string } };
  expect(secondData.token).toBeTruthy();
  expect(secondData.user?.org_id).toBe(chosen.id);
});

test("google sign-in: rejects an invalid credential", async () => {
  const res = await postGoogle({ credential: "not-a-jwt" });
  expect(res.status).toBe(401);
});

function postJson(
  path: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  return handle(
    new Request(`http://quirna.test${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

test("rate limits otp/request per client address", async () => {
  process.env.QUIRNA_AUTH_RATE_LIMIT = "3";
  const limited = { "x-forwarded-for": "10.1.0.1" };
  for (let i = 0; i < 3; i++) {
    const res = await postJson("/v1/auth/otp/request", { email: `p${i}@example.com` }, limited);
    expect(res.status).toBe(200);
  }
  const blocked = await postJson("/v1/auth/otp/request", { email: "late@example.com" }, limited);
  expect(blocked.status).toBe(429);
  expect(blocked.headers.get("retry-after")).toBeTruthy();
  delete process.env.QUIRNA_AUTH_RATE_LIMIT;
});

test("otp/request and otp verify are rate limited independently, per bucket", async () => {
  process.env.QUIRNA_AUTH_RATE_LIMIT = "1";
  const from = { "x-forwarded-for": "10.1.0.2" };
  expect((await postJson("/v1/auth/otp/request", { email: "a@example.com" }, from)).status).toBe(
    200,
  );
  expect((await postJson("/v1/auth/otp/request", { email: "b@example.com" }, from)).status).toBe(
    429,
  );
  // Same IP, different bucket (verify vs request) — its own counter, not shared.
  expect(
    (await postJson("/v1/auth/otp", { email: "a@example.com", code: "000000" }, from)).status,
  ).not.toBe(429);
  delete process.env.QUIRNA_AUTH_RATE_LIMIT;
});
