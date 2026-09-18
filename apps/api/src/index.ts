import { handle } from "./app";
import { dueReminders, expireTimeouts } from "./approvals";
import { assertSafeToBoot } from "./boot-guard";
import { deliverCallback, dueCallbackRetries, notifyPush } from "./callbacks";
import { config } from "./config";
import { runDeletions } from "./deletion";
import { getPlatformKey, platformKeySource } from "./keys";
import { installLifecycleHandlers } from "./lifecycle";
import { log } from "./log";
import { updateSlackMessage } from "./slack";

// Before opening the DB or minting keys: a production deploy carrying a
// local-dev flag must crash here, not serve OTPs in response bodies.
assertSafeToBoot(Bun.env);

const port = config.port;

await getPlatformKey();

// The one timer in the codebase, and deliberately so: `lifecycle.test.ts`
// fails if any other module schedules one, which is what keeps a tenant's
// request from ever reaching `uncaughtException`.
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
  // Deletions whose thirty days have run out, and the reminders that go a
  // week before them (ADR-0025).
  runDeletions();
}

const server = Bun.serve({
  port,
  hostname: "0.0.0.0",
  fetch: handle,
});

// After `serve`, because draining needs a server to stop.
installLifecycleHandlers(() => server.stop());

log.info("api.listening", { port, url: `http://0.0.0.0:${port}` });
// Says out loud whether the signing secret is pinned in the environment or
// lives only in SQLite — see `platformKeySource` for why that distinction is
// worth a line in the log.
log.info("api.signing_key", platformKeySource());
