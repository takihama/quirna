import { handle } from "./app";
import { dueReminders, expireTimeouts } from "./approvals";
import { assertSafeToBoot } from "./boot-guard";
import { deliverCallback, dueCallbackRetries, notifyPush } from "./callbacks";
import { config } from "./config";
import { getPlatformKey } from "./keys";
import { log } from "./log";
import { updateSlackMessage } from "./slack";

// Before opening the DB or minting keys: a production deploy carrying a
// local-dev flag must crash here, not serve OTPs in response bodies.
assertSafeToBoot(Bun.env);

const port = config.port;

await getPlatformKey();

// Third-party side effects are fired with `void` (docs/architecture.md §3.1),
// so a rejection nobody awaited lands here. Log it instead of losing it.
process.on("unhandledRejection", (reason) => {
  log.error("process.unhandled_rejection", { error: reason });
});
// A synchronous throw that escaped everything leaves the process in an unknown
// state: log it and exit so Coolify restarts the container.
process.on("uncaughtException", (err) => {
  log.error("process.uncaught_exception", { error: err });
  process.exit(1);
});

setInterval(() => {
  try {
    tick();
  } catch (err) {
    log.error("timers.tick_failed", { error: err });
  }
}, 10_000);

function tick(): void {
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
}

Bun.serve({
  port,
  hostname: "0.0.0.0",
  fetch: handle,
});

log.info("api.listening", { port, url: `http://0.0.0.0:${port}` });
