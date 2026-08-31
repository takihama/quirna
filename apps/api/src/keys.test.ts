import { expect, test } from "bun:test";
import { signWebhook, verifyWebhookSignature } from "./keys";

test("round-trip webhook signature", async () => {
  const timestamp = new Date().toISOString();
  const eventId = "evt_test";
  const body = JSON.stringify({ ok: true });
  const { signature, kid } = await signWebhook(timestamp, eventId, body);
  expect(kid.length).toBeGreaterThan(0);

  const { getPlatformKey } = await import("./keys");
  const key = await getPlatformKey();
  const ok = await verifyWebhookSignature(
    key.publicJwk,
    timestamp,
    eventId,
    body,
    signature,
  );
  expect(ok).toBe(true);

  const bad = await verifyWebhookSignature(
    key.publicJwk,
    timestamp,
    eventId,
    '{"ok":false}',
    signature,
  );
  expect(bad).toBe(false);
});
