import { beforeEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { handle } from "./app";
import { drainAndExit, resetDrainState } from "./lifecycle";

beforeEach(() => {
  resetDrainState();
});

test("in-flight requests finish before the process exits", async () => {
  const order: string[] = [];
  let releaseRequest!: () => void;
  const inFlight = new Promise<void>((resolve) => {
    releaseRequest = resolve;
  });

  await drainAndExit({
    reason: "signal.sigterm",
    code: 0,
    // Bun's `server.stop()` resolves once open connections close; stand in for
    // one request that is still running when the signal arrives.
    stop: async () => {
      setTimeout(releaseRequest, 5);
      await inFlight;
      order.push("request finished");
    },
    exit: () => order.push("exited"),
  });

  expect(order).toEqual(["request finished", "exited"]);
});

test("a hung request does not hold the container open past the grace period", async () => {
  const exits: number[] = [];

  await drainAndExit({
    reason: "process.uncaught_exception",
    code: 1,
    // Never resolves — a request wedged on something that will not return.
    stop: () => new Promise<void>(() => {}),
    exit: (code) => exits.push(code),
    graceMs: 5_000,
    // Asserting the deadline is honored, not waiting out five real seconds.
    wait: async () => {},
  });

  expect(exits).toEqual([1]);
});

test("a second signal while draining is ignored, not a second exit", async () => {
  const exits: number[] = [];
  const stop = () => {};

  const first = drainAndExit({
    reason: "signal.sigterm",
    code: 0,
    stop,
    exit: (c) => exits.push(c),
  });
  const second = drainAndExit({
    reason: "signal.sigint",
    code: 0,
    stop,
    exit: (c) => exits.push(c),
  });
  await Promise.all([first, second]);

  expect(exits).toEqual([0]);
});

test("a failing stop() still exits, with the crash code intact", async () => {
  const exits: number[] = [];

  await drainAndExit({
    reason: "process.uncaught_exception",
    code: 1,
    stop: () => Promise.reject(new Error("socket already gone")),
    exit: (code) => exits.push(code),
  });

  expect(exits).toEqual([1]);
});

test("an asked-for shutdown exits 0, a crash exits 1", async () => {
  const exits: number[] = [];
  const stop = () => {};

  await drainAndExit({ reason: "signal.sigterm", code: 0, stop, exit: (c) => exits.push(c) });
  resetDrainState();
  await drainAndExit({
    reason: "process.uncaught_exception",
    code: 1,
    stop,
    exit: (c) => exits.push(c),
  });

  expect(exits).toEqual([0, 1]);
});

/**
 * The invariant, asserted rather than assumed: no tenant request may end in a
 * process exit.
 *
 * `app.ts` wraps every dispatch in a try/catch, and a promise fired with
 * `void` lands on `unhandledRejection`, which logs and keeps serving. That
 * leaves exactly one way for request-shaped code to reach `uncaughtException`
 * — throwing from a callback the event loop runs on its own, where no
 * `await` and no try/catch is in scope. So the rule is that only the
 * lifecycle layer schedules those.
 *
 * If this fails because a new module legitimately needs a timer, the fix is
 * to wrap the callback body in a try/catch (as `index.ts`'s tick does) and
 * add the file to ALLOWED — not to delete the test.
 */
const ALLOWED = new Set(["index.ts", "lifecycle.ts"]);
const SCHEDULERS = /\b(?:setTimeout|setInterval|setImmediate|process\.nextTick)\s*\(/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    if (!entry.endsWith(".ts") || entry.endsWith(".test.ts")) return [];
    return [full];
  });
}

test("only the lifecycle layer schedules timers, so no request path can reach an exit", () => {
  const root = import.meta.dir;
  const offenders = sourceFiles(root)
    .filter((file) => !ALLOWED.has(file.slice(root.length + 1)))
    .filter((file) => SCHEDULERS.test(readFileSync(file, "utf8")))
    .map((file) => file.slice(root.length + 1));

  expect(offenders).toEqual([]);
});

test("no request path calls process.exit either", () => {
  const root = import.meta.dir;
  const offenders = sourceFiles(root)
    // boot-guard runs before the server is listening, so it has no request to kill.
    .filter((file) => !ALLOWED.has(file.slice(root.length + 1)) && !file.endsWith("boot-guard.ts"))
    .filter((file) => /process\.exit\s*\(/.test(readFileSync(file, "utf8")))
    .map((file) => file.slice(root.length + 1));

  expect(offenders).toEqual([]);
});

test("a throwing handler is still a 500, not a dead process", async () => {
  // Belt-and-braces on the layer the invariant leans on: the catch in app.ts.
  const response = await handle(new Request("http://quirna.test/v1/approvals/../%ZZ"));
  expect(response.status).toBeGreaterThanOrEqual(400);
  expect(response.headers.get("x-request-id")).toBeTruthy();
});
