import { expireTimeouts } from "./approvals";
import { deliverCallback } from "./callbacks";
import { handle } from "./routes";
import { getPlatformKey } from "./keys";

const port = Number(process.env.PORT ?? 3000);

await getPlatformKey();

setInterval(() => {
  const expired = expireTimeouts();
  for (const approval of expired) {
    void deliverCallback(approval);
  }
}, 10_000);

Bun.serve({
  port,
  hostname: "0.0.0.0",
  fetch: handle,
});

console.log(`checkpoint api listening on http://0.0.0.0:${port}`);
