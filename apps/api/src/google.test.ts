import { beforeEach, expect, test } from "bun:test";
import { __resetGoogleKeysCacheForTests, verifyGoogleIdToken } from "./google";

const CLIENT_ID = "test-client-id.apps.googleusercontent.com";
const KID = "test-kid";

function b64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

async function makeKeyPair() {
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
    jwk: { ...publicJwk, kid: KID, alg: "RS256", use: "sig" },
  };
}

async function signToken(
  privateKey: CryptoKey,
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: "RS256", kid: KID, typ: "JWT" },
): Promise<string> {
  const signingInput = `${b64url(header)}.${b64url(payload)}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${Buffer.from(signature).toString("base64url")}`;
}

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    email: "Person@Example.com",
    email_verified: true,
    sub: "1234567890",
    name: "Person Example",
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...overrides,
  };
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
  process.env.QUIRNA_GOOGLE_CLIENT_ID = CLIENT_ID;
  __resetGoogleKeysCacheForTests();
});

test("accepts a validly signed token and normalizes the email", async () => {
  const { privateKey, jwk } = await makeKeyPair();
  const restore = stubGoogleJwks(jwk);
  try {
    const token = await signToken(privateKey, validPayload());
    const identity = await verifyGoogleIdToken(token);
    expect(identity).toEqual({
      email: "person@example.com",
      sub: "1234567890",
      name: "Person Example",
    });
  } finally {
    restore();
  }
});

test("rejects a token signed by a key Google never published", async () => {
  const { jwk } = await makeKeyPair();
  const forged = await makeKeyPair(); // different private key, same kid claimed
  const restore = stubGoogleJwks(jwk);
  try {
    const token = await signToken(forged.privateKey, validPayload());
    expect(await verifyGoogleIdToken(token)).toBeNull();
  } finally {
    restore();
  }
});

test("rejects an expired token", async () => {
  const { privateKey, jwk } = await makeKeyPair();
  const restore = stubGoogleJwks(jwk);
  try {
    const token = await signToken(
      privateKey,
      validPayload({ exp: Math.floor(Date.now() / 1000) - 10 }),
    );
    expect(await verifyGoogleIdToken(token)).toBeNull();
  } finally {
    restore();
  }
});

test("rejects a token minted for a different OAuth client", async () => {
  const { privateKey, jwk } = await makeKeyPair();
  const restore = stubGoogleJwks(jwk);
  try {
    const token = await signToken(privateKey, validPayload({ aud: "someone-elses-client-id" }));
    expect(await verifyGoogleIdToken(token)).toBeNull();
  } finally {
    restore();
  }
});

test("rejects a token from an unexpected issuer", async () => {
  const { privateKey, jwk } = await makeKeyPair();
  const restore = stubGoogleJwks(jwk);
  try {
    const token = await signToken(privateKey, validPayload({ iss: "https://evil.example" }));
    expect(await verifyGoogleIdToken(token)).toBeNull();
  } finally {
    restore();
  }
});

test("rejects an unverified email", async () => {
  const { privateKey, jwk } = await makeKeyPair();
  const restore = stubGoogleJwks(jwk);
  try {
    const token = await signToken(privateKey, validPayload({ email_verified: false }));
    expect(await verifyGoogleIdToken(token)).toBeNull();
  } finally {
    restore();
  }
});

test("returns null when Google sign-in isn't configured", async () => {
  delete process.env.QUIRNA_GOOGLE_CLIENT_ID;
  const { privateKey, jwk } = await makeKeyPair();
  const restore = stubGoogleJwks(jwk);
  try {
    const token = await signToken(privateKey, validPayload());
    expect(await verifyGoogleIdToken(token)).toBeNull();
  } finally {
    restore();
    process.env.QUIRNA_GOOGLE_CLIENT_ID = CLIENT_ID;
  }
});
