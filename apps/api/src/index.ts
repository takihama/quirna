import { dueReminders, expireTimeouts } from "./approvals";
import { assertSafeToBoot } from "./boot-guard";
import { deliverCallback, dueCallbackRetries, notifyPush } from "./callbacks";
import { config } from "./config";
import { getPlatformKey } from "./keys";
import { handle } from "./routes";
import { updateSlackMessage } from "./slack";

// Before opening the DB or minting keys: a production deploy carrying a
// local-dev flag must crash here, not serve OTPs in response bodies.
assertSafeToBoot(Bun.env);

const port = config.port;

await getPlatformKey();

setInterval(() => {
  const expired = expireTimeouts();
  for (const approval of expired) {
    void updateSlackMessage(approval);
    void deliverCallback(approval);
  }
  // "Remind outstanding approvers": one more push at half of the window.
  for (const approval of dueReminders()) {
    void notifyPush(approval);
  }
  // Webhooks that failed earlier and are due for another go.
  for (const approval of dueCallbackRetries()) {
    void deliverCallback(approval);
  }
}, 10_000);

Bun.serve({
  port,
  hostname: "0.0.0.0",
  fetch: handle,
});

console.log(`quirna api listening on http://0.0.0.0:${port}`);
