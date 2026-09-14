import { afterEach, expect, spyOn, test } from "bun:test";
import { handle, router } from "./app";
import { formatLine, log } from "./log";

const saved = { level: Bun.env.QUIRNA_LOG_LEVEL, format: Bun.env.QUIRNA_LOG_FORMAT };

afterEach(() => {
  Bun.env.QUIRNA_LOG_LEVEL = saved.level;
  Bun.env.QUIRNA_LOG_FORMAT = saved.format;
  if (saved.level === undefined) delete Bun.env.QUIRNA_LOG_LEVEL;
  if (saved.format === undefined) delete Bun.env.QUIRNA_LOG_FORMAT;
});

function captureJsonLines(level = "debug") {
  Bun.env.QUIRNA_LOG_LEVEL = level;
  Bun.env.QUIRNA_LOG_FORMAT = "json";
  const lines: Record<string, unknown>[] = [];
  const push = (line: unknown) => lines.push(JSON.parse(String(line)));
  const out = spyOn(console, "log").mockImplementation(push);
  const err = spyOn(console, "error").mockImplementation(push);
  return {
    lines,
    restore() {
      out.mockRestore();
      err.mockRestore();
    },
  };
}

test("json lines carry ts, level, event and fields; errors are serialized with their stack", () => {
  const line = JSON.parse(
    formatLine(
      "error",
      "x.failed",
      { org_id: "org_1", skip: undefined, error: new Error("boom") },
      "json",
      new Date(0),
    ),
  );
  expect(line).toMatchObject({
    ts: "1970-01-01T00:00:00.000Z",
    level: "error",
    event: "x.failed",
    org_id: "org_1",
    error: { name: "Error", message: "boom" },
  });
  expect(line.error.stack).toContain("boom");
  expect("skip" in line).toBe(false);
});

test("lines below the configured level are dropped", () => {
  const capture = captureJsonLines("warn");
  try {
    log.info("quiet");
    log.warn("loud");
  } finally {
    capture.restore();
  }
  expect(capture.lines.map((l) => l.event)).toEqual(["loud"]);
});

test("every request gets one log line and an x-request-id, without the query string", async () => {
  const capture = captureJsonLines("info");
  let res: Response;
  try {
    res = await handle(new Request("http://quirna.test/v1/nope?token=secret"));
  } finally {
    capture.restore();
  }
  const requestId = res.headers.get("x-request-id");
  expect(requestId).toStartWith("req_");
  expect(capture.lines).toEqual([
    expect.objectContaining({
      event: "http.request",
      request_id: requestId,
      method: "GET",
      path: "/v1/nope",
      status: 404,
    }),
  ]);
  expect(JSON.stringify(capture.lines)).not.toContain("secret");
});

test("a sane incoming x-request-id is kept, a hostile one is replaced", async () => {
  const kept = await handle(
    new Request("http://quirna.test/health", { headers: { "x-request-id": "abc-123" } }),
  );
  expect(kept.headers.get("x-request-id")).toBe("abc-123");
  const replaced = await handle(
    new Request("http://quirna.test/health", { headers: { "x-request-id": 'a b"}{' } }),
  );
  expect(replaced.headers.get("x-request-id")).toStartWith("req_");
});

test("health is logged at debug only, so uptime checks stay out of info logs", async () => {
  const capture = captureJsonLines("info");
  let res: Response;
  try {
    res = await handle(new Request("http://quirna.test/health"));
  } finally {
    capture.restore();
  }
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  expect(capture.lines).toEqual([]);
});

test("an unexpected throw is logged with its stack and answered with a plain 500", async () => {
  router.get("/__test/throws", () => {
    throw new Error("kaboom");
  });
  const capture = captureJsonLines("info");
  let res: Response;
  try {
    res = await handle(new Request("http://quirna.test/__test/throws"));
  } finally {
    capture.restore();
  }
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: "internal error" });
  const requestId = res.headers.get("x-request-id");
  const [unhandled, request] = capture.lines;
  expect(unhandled).toMatchObject({
    level: "error",
    event: "http.unhandled",
    request_id: requestId,
  });
  expect(JSON.stringify(unhandled)).toContain("kaboom");
  expect(request).toMatchObject({ level: "error", event: "http.request", status: 500 });
});
