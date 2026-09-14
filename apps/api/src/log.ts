import { config } from "./config";

/**
 * Technical logs: one line per event on stdout, which Coolify already keeps
 * per container. JSON in production so a line can be grepped or piped into
 * `jq`; a short human line in dev. No vendor, no dependency (ADR-0018).
 *
 * This is not the audit trail. `audit()` records what happened to an
 * Organization's data and is evidence; these lines are for the operator and
 * can be lost. Never log secrets, full tokens, request bodies or Approval
 * Request payloads — ids and counts only.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

const RANK: Record<LogLevel | "silent", number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

function serializeError(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) return { message: String(err) };
  const status = (err as { status?: unknown }).status;
  return {
    name: err.name,
    message: err.message,
    stack: err.stack,
    ...(typeof status === "number" ? { status } : {}),
  };
}

function normalize(fields: LogFields): LogFields {
  const out: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    out[key] = value instanceof Error ? serializeError(value) : value;
  }
  return out;
}

/** Pure formatter, exported for tests. */
export function formatLine(
  level: LogLevel,
  event: string,
  fields: LogFields,
  format: "json" | "pretty",
  now = new Date(),
): string {
  const clean = normalize(fields);
  if (format === "json") {
    return JSON.stringify({ ts: now.toISOString(), level, event, ...clean });
  }
  const { error, ...rest } = clean;
  const pairs = Object.entries(rest).map(
    ([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`,
  );
  let line = `[quirna] ${level.toUpperCase()} ${event}${pairs.length ? ` ${pairs.join(" ")}` : ""}`;
  if (error && typeof error === "object") {
    const e = error as { message?: string; stack?: string };
    line += `\n${e.stack ?? e.message ?? ""}`;
  }
  return line;
}

function write(level: LogLevel, event: string, fields: LogFields = {}): void {
  if (RANK[level] < RANK[config.logLevel]) return;
  const line = formatLine(level, event, fields, config.logFormat);
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}

export const log = {
  debug: (event: string, fields?: LogFields) => write("debug", event, fields),
  info: (event: string, fields?: LogFields) => write("info", event, fields),
  warn: (event: string, fields?: LogFields) => write("warn", event, fields),
  error: (event: string, fields?: LogFields) => write("error", event, fields),
};
