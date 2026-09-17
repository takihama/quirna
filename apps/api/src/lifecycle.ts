/**
 * How the process dies: never mid-request if we can help it.
 *
 * Two things end the API. A redeploy (Coolify sends SIGTERM, then SIGKILL)
 * and an `uncaughtException` — a synchronous throw that escaped every
 * handler, which leaves the process in a state nobody can reason about.
 *
 * Both used to be instant: `process.exit(1)` with in-flight requests still
 * open, so a caller waiting on `POST /v1/approvals` got a dropped socket
 * instead of a request id, and the retry it then made could ask a second
 * human to approve the same action. Draining fixes that — stop accepting new
 * connections, let what is already running finish, then exit.
 *
 * Why exit at all on an uncaught throw rather than logging and staying up:
 * `bun:sqlite` is synchronous and we write inside transactions, so an
 * uncaught throw can land between two statements that were meant to be one.
 * A process that keeps serving from there hands out inconsistent data and
 * looks healthy while doing it. A few seconds of downtime while the
 * container restarts is the cheaper failure.
 *
 * Note what is *not* here: a tenant's request cannot reach this code. A throw
 * inside a handler is caught in `app.ts`; a rejected promise fired with `void`
 * lands on `unhandledRejection`, which logs and keeps serving. `uncaughtException`
 * is reachable only out of band, and `lifecycle.test.ts` keeps it that way by
 * failing if any module outside this one schedules a timer.
 */

import { log } from "./log";

/** How long in-flight requests get to finish before we stop waiting. */
export const DRAIN_GRACE_MS = 5_000;

export type DrainOptions = {
  /** Why we are going down — `signal.sigterm`, `process.uncaught_exception`. */
  reason: string;
  /** Exit code: 0 for an asked-for shutdown, 1 for a crash. */
  code: number;
  /** Stops accepting connections and resolves once the open ones close (Bun's `server.stop`). */
  stop: () => Promise<void> | void;
  /** Injected so tests do not have to end the test runner to assert an exit. */
  exit: (code: number) => void;
  graceMs?: number;
  /** Injected so a test does not have to wait out the real grace period. */
  wait?: (ms: number) => Promise<void>;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let draining = false;

/** Exported for tests only — the flag is process-wide by design. */
export function resetDrainState(): void {
  draining = false;
}

/**
 * Stop accepting new work, wait for the in-flight requests, then exit.
 *
 * Idempotent: a second signal (or a second throw *while* draining, which is
 * exactly when one is most likely) is logged and ignored rather than
 * restarting the drain or racing a second exit.
 */
export async function drainAndExit(options: DrainOptions): Promise<void> {
  const { reason, code, stop, exit, graceMs = DRAIN_GRACE_MS, wait = sleep } = options;

  if (draining) {
    log.warn("shutdown.already_draining", { reason });
    return;
  }
  draining = true;
  log.info("shutdown.draining", { reason, code, grace_ms: graceMs });

  // `stop()` is what closes the listening socket, so it has to run even if it
  // then rejects — otherwise we would keep taking requests while shutting down.
  const drained = (async () => {
    await stop();
  })();

  try {
    // Whichever comes first: the last request finishing, or the deadline.
    // A hung request must not hold the container open until SIGKILL.
    await Promise.race([
      drained.then(() => "drained" as const),
      wait(graceMs).then(() => "timeout" as const),
    ]).then((outcome) => {
      if (outcome === "timeout") log.warn("shutdown.grace_expired", { reason, grace_ms: graceMs });
      else log.info("shutdown.drained", { reason });
    });
  } catch (err) {
    // Nothing left to salvage — we are exiting either way, so record it and go.
    log.error("shutdown.drain_failed", { reason, error: err });
  }

  // Swallowed on purpose: an unhandled rejection from `stop()` after we have
  // already stopped waiting would otherwise print a second, confusing error.
  drained.catch(() => {});

  exit(code);
}

/**
 * Wires the process-level handlers. Called once from `index.ts`, after the
 * server is listening, because draining needs something to stop.
 */
export function installLifecycleHandlers(stop: () => Promise<void> | void): void {
  // Third-party side effects are fired with `void` (docs/architecture.md §3.1),
  // so a rejection nobody awaited lands here. It means one webhook or one Slack
  // card failed, not that the process is unsound: log it and keep serving.
  process.on("unhandledRejection", (reason) => {
    log.error("process.unhandled_rejection", { error: reason });
  });

  process.on("uncaughtException", (err) => {
    log.error("process.uncaught_exception", { error: err });
    void drainAndExit({ reason: "process.uncaught_exception", code: 1, stop, exit: process.exit });
  });

  // Coolify's redeploy path. Exit 0 — this shutdown was asked for, and a
  // non-zero code here would read as a crash in the deploy logs.
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => {
      void drainAndExit({
        reason: `signal.${signal.toLowerCase()}`,
        code: 0,
        stop,
        exit: process.exit,
      });
    });
  }
}
