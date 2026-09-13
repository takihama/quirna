/**
 * Evidence export (ADR-0017). Builds the JSON Lines file whose format is
 * defined in `@quirna/sdk` (`ExportLine`), plus a CSV for people who want to
 * read it in a spreadsheet — the CSV carries no proof and says so.
 *
 * Retention is unlimited (ADR-0014); what is bounded is one download: a range
 * of at most `MAX_EXPORT_DAYS`, and a per-org rate limit at the route.
 */
import {
  type ApprovalStatus,
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ExportApproval,
  type ExportAuditEventLine,
  type ExportDecisionLine,
  type ExportHeaderLine,
  type ExportLine,
  type ExportManifest,
  type Identifiers,
} from "@quirna/shared";
import { pathsOf } from "./approvals";
import type { ApprovalRow } from "./db";
import { db } from "./db";
import { canonicalJson } from "./decision-records";
import { sha256Hex } from "./ids";
import { signBytesSync } from "./keys";

/** A year plus a leap day: one SOC 2 audit period fits in one file. */
export const MAX_EXPORT_DAYS = 366;
const DAY_MS = 24 * 3600 * 1000;
const DEFAULT_EXPORT_DAYS = 30;

export type ExportRange = { from: string; to: string };

/**
 * `from` inclusive, `to` exclusive. A bare date (`2026-09-01`) means UTC
 * midnight, and a bare `to` date is taken as the whole day, so
 * `from=2026-01-01&to=2026-12-31` covers the full year. Both default: `to`
 * to now, `from` to 30 days before `to`.
 */
export function parseExportRange(
  fromRaw: string | null,
  toRaw: string | null,
  now: Date = new Date(),
): ExportRange | { error: string; status: 400 } {
  const bareDate = /^\d{4}-\d{2}-\d{2}$/;
  const to = toRaw
    ? Date.parse(bareDate.test(toRaw) ? `${toRaw}T00:00:00.000Z` : toRaw) +
      (bareDate.test(toRaw) ? DAY_MS : 0)
    : now.getTime();
  const from = fromRaw
    ? Date.parse(bareDate.test(fromRaw) ? `${fromRaw}T00:00:00.000Z` : fromRaw)
    : to - DEFAULT_EXPORT_DAYS * DAY_MS;
  if (Number.isNaN(from) || Number.isNaN(to)) {
    return { error: "from and to must be ISO dates", status: 400 };
  }
  if (from >= to) return { error: "from must be before to", status: 400 };
  if (to - from > MAX_EXPORT_DAYS * DAY_MS) {
    return {
      error: `an export covers at most ${MAX_EXPORT_DAYS} days; split the range`,
      status: 400,
    };
  }
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

type DecisionRow = {
  id: string;
  approval_id: string;
  user_id: string;
  decision: string;
  created_at: string;
  signed_payload: string | null;
  signature: string | null;
  kid: string | null;
};

type AuditRow = {
  id: string;
  approval_id: string | null;
  type: string;
  payload: string;
  created_at: string;
};

type Evidence = {
  org: { id: string; name: string };
  approvals: { row: ApprovalRow; decisions: DecisionRow[]; events: AuditRow[] }[];
  orgEvents: AuditRow[];
};

function collect(orgId: string, range: ExportRange): Evidence {
  const org = db.query(`SELECT id, name FROM orgs WHERE id = ?`).get(orgId) as {
    id: string;
    name: string;
  };
  const rows = db
    .query(
      `SELECT * FROM approval_requests
       WHERE org_id = ? AND created_at >= ? AND created_at < ?
       ORDER BY created_at, rowid`,
    )
    .all(orgId, range.from, range.to) as ApprovalRow[];
  const decisionsFor = db.query(
    `SELECT id, approval_id, user_id, decision, created_at, signed_payload, signature, kid
     FROM decisions WHERE approval_id = ? ORDER BY created_at, rowid`,
  );
  const eventsFor = db.query(
    `SELECT id, approval_id, type, payload, created_at FROM audit_events
     WHERE org_id = ? AND approval_id = ? ORDER BY created_at, rowid`,
  );
  const orgEvents = db
    .query(
      `SELECT id, approval_id, type, payload, created_at FROM audit_events
       WHERE org_id = ? AND approval_id IS NULL AND created_at >= ? AND created_at < ?
       ORDER BY created_at, rowid`,
    )
    .all(orgId, range.from, range.to) as AuditRow[];
  return {
    org,
    approvals: rows.map((row) => ({
      row,
      decisions: decisionsFor.all(row.id) as DecisionRow[],
      events: eventsFor.all(orgId, row.id) as AuditRow[],
    })),
    orgEvents,
  };
}

function approvalOf(row: ApprovalRow): ExportApproval {
  return {
    id: row.id,
    kind: row.kind,
    identifiers: JSON.parse(row.identifiers) as Identifiers,
    message: row.message,
    requester_id: row.requester_id,
    requester_name: row.requester_name,
    environment: row.environment,
    tier: row.tier,
    status: row.status as ApprovalStatus,
    auto_approved: row.auto_approved === 1,
    policy: { name: row.policy_name, paths: pathsOf(row) },
    created_at: row.created_at,
    timeout_at: row.timeout_at,
    decided_at: row.decided_at,
    decided_by: row.decided_by,
  };
}

function eventLine(row: AuditRow): ExportAuditEventLine {
  return {
    type: "audit_event",
    id: row.id,
    approval_id: row.approval_id,
    event: row.type,
    payload: JSON.parse(row.payload) as Record<string, unknown>,
    created_at: row.created_at,
  };
}

/**
 * The JSON Lines export. `signed` is the plan's `signed_export`: when false
 * every `signature`/`kid` is nulled, including on decisions that were signed
 * at write time — upgrading later exports the same history, signed.
 */
export function buildJsonlExport(
  orgId: string,
  range: ExportRange,
  signed: boolean,
  now: Date = new Date(),
): string {
  const evidence = collect(orgId, range);
  const generatedAt = now.toISOString();
  const lines: ExportLine[] = [];
  const header: ExportHeaderLine = {
    type: "header",
    format: EXPORT_FORMAT,
    v: EXPORT_VERSION,
    org_id: evidence.org.id,
    org_name: evidence.org.name,
    from: range.from,
    to: range.to,
    generated_at: generatedAt,
    signed,
  };
  lines.push(header);

  let decisions = 0;
  let events = 0;
  for (const { row, decisions: decided, events: rowEvents } of evidence.approvals) {
    lines.push({ type: "approval", approval: approvalOf(row) });
    for (const d of decided) {
      const line: ExportDecisionLine = {
        type: "decision",
        decision_id: d.id,
        approval_id: d.approval_id,
        signed_payload: d.signed_payload,
        signature: signed ? d.signature : null,
        kid: signed ? d.kid : null,
      };
      lines.push(line);
      decisions += 1;
    }
    for (const e of rowEvents) {
      lines.push(eventLine(e));
      events += 1;
    }
  }
  for (const e of evidence.orgEvents) {
    lines.push(eventLine(e));
    events += 1;
  }

  const body = lines.map((line) => `${JSON.stringify(line)}\n`).join("");
  const manifest: ExportManifest = {
    type: "quirna.export.manifest",
    v: EXPORT_VERSION,
    org_id: evidence.org.id,
    from: range.from,
    to: range.to,
    generated_at: generatedAt,
    lines: lines.length,
    sha256: sha256Hex(body),
    counts: { approvals: evidence.approvals.length, decisions, audit_events: events },
  };
  const signedPayload = canonicalJson(manifest);
  const signature = signed ? signBytesSync(new TextEncoder().encode(signedPayload)) : null;
  const manifestLine = {
    type: "manifest",
    signed_payload: signedPayload,
    signature: signature?.signature ?? null,
    kid: signature?.kid ?? null,
  };
  return `${body}${JSON.stringify(manifestLine)}\n`;
}

const CSV_COLUMNS = [
  "approval_id",
  "created_at",
  "kind",
  "environment",
  "tier",
  "status",
  "auto_approved",
  "requester",
  "policy",
  "approved_by",
  "rejected_by",
  "decided_at",
  "message",
  "identifiers",
] as const;

/**
 * Quote every cell, and defuse spreadsheet formulas: a cell starting with
 * = + - @ (or a tab/CR) is prefixed with `'` so opening the file in Excel
 * cannot execute a requester-controlled message.
 */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** One row per approval, for humans. Not evidence: no signatures, trivially editable. */
export function buildCsvExport(orgId: string, range: ExportRange): string {
  const evidence = collect(orgId, range);
  const emailOf = db.query(`SELECT email FROM users WHERE id = ?`);
  const who = (d: DecisionRow): string => {
    if (d.signed_payload) {
      const email = (JSON.parse(d.signed_payload) as { decided_by?: { email?: string } }).decided_by
        ?.email;
      if (email) return email;
    }
    return (emailOf.get(d.user_id) as { email: string } | undefined)?.email ?? d.user_id;
  };
  const out = [CSV_COLUMNS.map(csvCell).join(",")];
  for (const { row, decisions } of evidence.approvals) {
    const cells: Record<(typeof CSV_COLUMNS)[number], string> = {
      approval_id: row.id,
      created_at: row.created_at,
      kind: row.kind,
      environment: row.environment,
      tier: row.tier,
      status: row.status,
      auto_approved: row.auto_approved === 1 ? "yes" : "no",
      requester: row.requester_name || row.requester_id,
      policy: row.policy_name,
      approved_by: decisions
        .filter((d) => d.decision === "approved")
        .map(who)
        .join("; "),
      rejected_by: decisions
        .filter((d) => d.decision === "rejected")
        .map(who)
        .join("; "),
      decided_at: row.decided_at ?? "",
      message: row.message,
      identifiers: row.identifiers,
    };
    out.push(CSV_COLUMNS.map((c) => csvCell(cells[c])).join(","));
  }
  return `${out.join("\r\n")}\r\n`;
}
