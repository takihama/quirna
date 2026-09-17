/**
 * The four signals ADR-0013 declared for choosing an ICP, read straight from
 * the database (ZUR-55).
 *
 *   bun run scripts/gtm-signals.ts [--db data/quirna.sqlite] [--exclude org_a,org_b] [--json]
 *
 * ADR-0013 named its own risk: "el riesgo real de este ADR no es elegir mal el
 * ICP, es llegar a la fecha sin haber medido". This is the measuring. It is a
 * script and not a dashboard on purpose — ADR-0018 deferred every observability
 * vendor until after GTM, and the decision this feeds is made by hand, once.
 *
 * Read-only: it opens the database `readonly` and never writes. Safe to run
 * against the live file while the API is serving, and safer still against a
 * snapshot from `scripts/backup.ts`.
 *
 * The four questions, and what answers them here:
 *
 *   1. What size of team does this serve?  Approvers on the org in its first
 *      7 days — seats, counted the way `plans.ts` counts them (roles that may
 *      decide), so this number and the plan meter never disagree.
 *   2. What do they use it for first?      The `kind` of the org's first
 *      Approval Request, and whether a Kind Policy matched it or it fell to
 *      the default.
 *   3. Where does the ceiling bite?        The earliest `plan_limit_reached`
 *      audit event per meter.
 *   4. Who pays?                           `plan` / `plan_status`, so the
 *      three above can be read separately for the orgs that converted.
 *
 * A fifth number rides along, for ADR-0009 rather than ADR-0013: **requests
 * per approver** over the rolling 30-day window. The price is per approver and
 * the delivery is per request, and nothing so far measured how the two move
 * together — if a seat carries 20 requests a month the ladder is roughly fair,
 * and if it carries 5.000 the price is attached to the wrong axis. The orgs
 * that passed the unmetered fair-use mark (`fair_use_notice_at`, plans.ts) are
 * flagged, since those are the accounts that conversation is meant to reach.
 *
 * ADR-0013 also fixed when the decision gets made: 30 orgs with at least one
 * real Approval Request, or 2026-12-31, whichever comes first. The summary
 * prints that count, because it is the trigger and not a vanity number.
 */
import { Database } from "bun:sqlite";

const DECISION_THRESHOLD_ORGS = 30;
const DECISION_DEADLINE = "2026-12-31";
const FIRST_WEEK_DAYS = 7;

/** Roles that may decide, and so take a seat — mirrors `canApprove` in shared. */
const DECIDING_ROLES = ["admin", "policy_admin", "approver"];

function arg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
}

const dbPath = arg("db", Bun.env.QUIRNA_DB_PATH ?? "data/quirna.sqlite");
const excluded = new Set(
  arg("exclude", "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
);
const asJson = process.argv.includes("--json");

const db = new Database(dbPath, { readonly: true });

type OrgRow = {
  id: string;
  name: string;
  created_at: string;
  plan: string;
  plan_status: string;
  fair_use_notice_at: string;
};

type OrgSignals = {
  org_id: string;
  name: string;
  created_at: string;
  /** Signal 1 */
  approvers_first_week: number;
  approvers_now: number;
  /** Signal 2 */
  first_request_kind: string | null;
  first_request_at: string | null;
  first_request_had_policy: boolean | null;
  days_to_first_request: number | null;
  requests_total: number;
  /** Signal 3 */
  first_ceiling: string | null;
  first_ceiling_at: string | null;
  /** Signal 4 */
  plan: string;
  plan_status: string;
  /** Signal 5 (ADR-0009): the ratio the pricing axis turns on. */
  requests_30d: number;
  requests_per_approver_30d: number | null;
  fair_use_tripped_at: string | null;
};

const orgs = (
  db
    .query(
      `SELECT id, name, created_at, plan, plan_status, fair_use_notice_at
       FROM orgs ORDER BY created_at`,
    )
    .all() as OrgRow[]
).filter((org) => !excluded.has(org.id));

const placeholders = DECIDING_ROLES.map(() => "?").join(",");

const signals: OrgSignals[] = orgs.map((org) => {
  const weekEnd = new Date(
    Date.parse(org.created_at) + FIRST_WEEK_DAYS * 24 * 3600_000,
  ).toISOString();

  const approversFirstWeek = (
    db
      .query(
        `SELECT COUNT(*) AS n FROM users
         WHERE org_id = ? AND role IN (${placeholders}) AND created_at <= ?`,
      )
      .get(org.id, ...DECIDING_ROLES, weekEnd) as { n: number }
  ).n;

  const approversNow = (
    db
      .query(`SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND role IN (${placeholders})`)
      .get(org.id, ...DECIDING_ROLES) as { n: number }
  ).n;

  const firstRequest = db
    .query(
      `SELECT kind, created_at FROM approval_requests
       WHERE org_id = ? ORDER BY created_at LIMIT 1`,
    )
    .get(org.id) as { kind: string; created_at: string } | undefined;

  // Whether the first request's kind had a Kind Policy of its own says more
  // than the kind alone: a kind with no policy resolved to the org default,
  // so it is what they *called* it, not a path they had configured.
  const hadPolicy = firstRequest
    ? !!db
        .query(`SELECT 1 FROM kind_policies WHERE org_id = ? AND kind = ? LIMIT 1`)
        .get(org.id, firstRequest.kind)
    : null;

  const requestsTotal = (
    db.query(`SELECT COUNT(*) AS n FROM approval_requests WHERE org_id = ?`).get(org.id) as {
      n: number;
    }
  ).n;

  // The same rolling window plans.ts meters on, so this number and the plan
  // meter never disagree — and the ratio below is per month by construction.
  const windowStart = new Date(Date.now() - 30 * 24 * 3600_000).toISOString();
  const requests30d = (
    db
      .query(`SELECT COUNT(*) AS n FROM approval_requests WHERE org_id = ? AND created_at >= ?`)
      .get(org.id, windowStart) as { n: number }
  ).n;

  const ceiling = db
    .query(
      `SELECT json_extract(payload, '$.meter') AS meter, created_at
       FROM audit_events
       WHERE org_id = ? AND type = 'plan_limit_reached'
       ORDER BY created_at LIMIT 1`,
    )
    .get(org.id) as { meter: string | null; created_at: string } | undefined;

  return {
    org_id: org.id,
    name: org.name,
    created_at: org.created_at,
    approvers_first_week: approversFirstWeek,
    approvers_now: approversNow,
    first_request_kind: firstRequest?.kind ?? null,
    first_request_at: firstRequest?.created_at ?? null,
    first_request_had_policy: hadPolicy,
    days_to_first_request: firstRequest
      ? Math.round(
          ((Date.parse(firstRequest.created_at) - Date.parse(org.created_at)) / 86_400_000) * 10,
        ) / 10
      : null,
    requests_total: requestsTotal,
    first_ceiling: ceiling?.meter ?? null,
    first_ceiling_at: ceiling?.created_at ?? null,
    plan: org.plan,
    plan_status: org.plan_status,
    requests_30d: requests30d,
    requests_per_approver_30d:
      approversNow > 0 ? Math.round((requests30d / approversNow) * 10) / 10 : null,
    fair_use_tripped_at: org.fair_use_notice_at || null,
  };
});

db.close();

const activated = signals.filter((s) => s.requests_total > 0);
const paying = signals.filter((s) => s.plan !== "free" && s.plan_status !== "canceled");

function tally(values: (string | null)[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const value of values) {
    const key = value ?? "—";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

const summary = {
  orgs_total: signals.length,
  /** ADR-0013's trigger: 30 of these, or 2026-12-31, whichever comes first. */
  orgs_activated: activated.length,
  orgs_to_decision: Math.max(0, DECISION_THRESHOLD_ORGS - activated.length),
  decision_deadline: DECISION_DEADLINE,
  paying_orgs: paying.length,
  median_approvers_first_week: median(activated.map((s) => s.approvers_first_week)),
  first_kinds: tally(activated.map((s) => s.first_request_kind)),
  first_ceilings: tally(signals.filter((s) => s.first_ceiling).map((s) => s.first_ceiling)),
  /** Signal 5 (ADR-0009). Activated orgs only: a zero would drag it to nothing. */
  median_requests_per_approver_30d: median(
    activated
      .map((s) => s.requests_per_approver_30d)
      .filter((value): value is number => value !== null),
  ),
  fair_use_tripped: signals.filter((s) => s.fair_use_tripped_at).length,
};

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

if (asJson) {
  console.log(JSON.stringify({ summary, orgs: signals }, null, 2));
} else {
  const pad = (value: string | number | null, width: number) => String(value ?? "—").padEnd(width);
  console.log(`ADR-0013 signals — ${dbPath}\n`);
  console.log(
    pad("ORG", 22) +
      pad("CREATED", 12) +
      pad("APPR 7d", 9) +
      pad("NOW", 5) +
      pad("FIRST KIND", 20) +
      pad("DAYS", 6) +
      pad("REQS", 6) +
      pad("30d", 6) +
      pad("R/APPR", 8) +
      pad("CEILING", 11) +
      "PLAN",
  );
  for (const s of signals) {
    // `*` marks a kind with no Kind Policy of its own: it resolved to the org
    // default, so it is what they called the request, not a path they set up.
    const kind =
      s.first_request_kind === null
        ? "—"
        : `${s.first_request_kind.slice(0, 18)}${s.first_request_had_policy ? "" : "*"}`;
    console.log(
      pad(s.name.slice(0, 20), 22) +
        pad(s.created_at.slice(0, 10), 12) +
        pad(s.approvers_first_week, 9) +
        pad(s.approvers_now, 5) +
        pad(kind, 20) +
        pad(s.days_to_first_request, 6) +
        pad(s.requests_total, 6) +
        pad(s.requests_30d, 6) +
        // `!` marks an org that passed the unmetered fair-use mark: the
        // account ADR-0009 says to go have a conversation with.
        pad(
          s.requests_per_approver_30d === null
            ? "—"
            : `${s.requests_per_approver_30d}${s.fair_use_tripped_at ? "!" : ""}`,
          8,
        ) +
        pad(s.first_ceiling, 11) +
        `${s.plan}/${s.plan_status}`,
    );
  }
  console.log(`\n* the first request's kind had no Kind Policy — it resolved to the org default.`);
  console.log(
    `\n${summary.orgs_activated} of ${summary.orgs_total} orgs have created a real request.`,
  );
  console.log(
    summary.orgs_to_decision > 0
      ? `${summary.orgs_to_decision} more reach ADR-0013's threshold of ${DECISION_THRESHOLD_ORGS}; the deadline is ${DECISION_DEADLINE} either way.`
      : `Threshold of ${DECISION_THRESHOLD_ORGS} reached — ADR-0013 says write the ICP ADR now.`,
  );
  console.log(`Paying orgs: ${summary.paying_orgs}`);
  console.log(
    `Median approvers in the first week (activated orgs): ${summary.median_approvers_first_week ?? "—"}`,
  );
  console.log(`First kinds: ${summary.first_kinds.map(([k, n]) => `${k}×${n}`).join(", ") || "—"}`);
  console.log(
    `First ceiling hit: ${summary.first_ceilings.map(([k, n]) => `${k}×${n}`).join(", ") || "— (nobody has hit one)"}`,
  );
  console.log(
    `Median requests per approver (30d, activated orgs): ${summary.median_requests_per_approver_30d ?? "—"}`,
  );
  console.log(
    summary.fair_use_tripped > 0
      ? `! ${summary.fair_use_tripped} org(s) passed the unmetered fair-use mark — ADR-0009 says go talk to them.`
      : `No org has passed the unmetered fair-use mark.`,
  );
}
