import {
  type ConditionOp,
  canApprove,
  type Identifiers,
  isConditionOp,
  isTier,
  type PolicyCondition,
  type PolicyPath,
  type PolicySnapshot,
  type Tier,
} from "@quirna/shared";
import { db, type PolicyRow } from "./db";

export function tierOf(value: unknown): Tier {
  return isTier(value) ? value : "routine";
}

export function conditionOpOf(value: unknown): ConditionOp {
  return isConditionOp(value) ? value : "always";
}

/** `timeout_seconds = 0` means "No expiry": the request waits a century. */
export const NO_EXPIRY_SECONDS = 0;
const CENTURY_SECONDS = 100 * 365 * 24 * 3600;

export function effectiveTimeoutSeconds(timeoutSeconds: number): number {
  return timeoutSeconds > 0 ? timeoutSeconds : CENTURY_SECONDS;
}

/* ------------------------------------------------------------------ paths */

/** Parse the stored JSON; falls back to the legacy single group + count. */
export function parsePaths(
  raw: string | null | undefined,
  fallback: { group_id: string; required_approvals: number },
): PolicyPath[] {
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      const paths = normalizePaths(parsed);
      if (paths.length) return paths;
    } catch {
      // fall through to legacy
    }
  }
  return [[{ group_id: fallback.group_id, n: Math.max(1, fallback.required_approvals) }]];
}

/** Drop empty paths and invalid lines; clamp counts to >= 1. */
export function normalizePaths(value: unknown): PolicyPath[] {
  if (!Array.isArray(value)) return [];
  const paths: PolicyPath[] = [];
  for (const path of value) {
    if (!Array.isArray(path)) continue;
    const lines: PolicyPath = [];
    for (const line of path) {
      if (!line || typeof line !== "object") continue;
      const groupId = String((line as { group_id?: unknown }).group_id ?? "").trim();
      const n = Math.max(1, Math.floor(Number((line as { n?: unknown }).n ?? 1)) || 1);
      if (!groupId) continue;
      if (lines.some((l) => l.group_id === groupId)) continue;
      lines.push({ group_id: groupId, n });
    }
    if (lines.length) paths.push(lines);
  }
  return paths;
}

/** Every group any path names, deduplicated. */
export function pathGroupIds(paths: PolicyPath[]): string[] {
  return [...new Set(paths.flatMap((path) => path.map((line) => line.group_id)))];
}

/** Smallest total of approvals that can satisfy the rule (for "N of M" copy). */
export function smallestQuorum(paths: PolicyPath[]): number {
  if (!paths.length) return 1;
  return Math.min(...paths.map((path) => path.reduce((sum, line) => sum + line.n, 0)));
}

/**
 * True when some path is fully satisfied by `approvedUserIds`. A user who is
 * in two groups of the same path counts toward both lines.
 */
/** Index of the first quorum path the approvals satisfy, or -1 when none is. */
export function satisfiedPathIndex(paths: PolicyPath[], approvedUserIds: string[]): number {
  if (!approvedUserIds.length) return -1;
  const placeholders = approvedUserIds.map(() => "?").join(",");
  return paths.findIndex((path) =>
    path.every((line) => {
      const row = db
        .query(
          `SELECT COUNT(*) AS n FROM group_memberships
           WHERE group_id = ? AND user_id IN (${placeholders})`,
        )
        .get(line.group_id, ...approvedUserIds) as { n: number };
      return row.n >= line.n;
    }),
  );
}

/* -------------------------------------------------------------- condition */

function numberOf(value: string): number | null {
  const cleaned = value.replace(/[^0-9.-]/g, "");
  if (!cleaned || cleaned === "-" || cleaned === ".") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Does this request need a human? `always` → yes. Otherwise compare the
 * named identifier; anything missing or incomparable → yes (fail closed).
 */
export function conditionRequiresApproval(
  condition: PolicyCondition,
  identifiers: Identifiers,
): boolean {
  if (condition.op === "always") return true;
  const subject = condition.subject.trim();
  if (!subject) return true;
  const actual = identifiers[subject];
  if (actual === undefined) return true;
  const expected = condition.value.trim();
  if (condition.op === "gt" || condition.op === "gte") {
    const left = numberOf(actual);
    const right = numberOf(expected);
    if (left === null || right === null) return true;
    return condition.op === "gt" ? left > right : left >= right;
  }
  const actualNorm = actual.trim().toLowerCase();
  if (condition.op === "is") return actualNorm === expected.toLowerCase();
  // `in`: the value names a comma-separated set. The identifier may carry
  // several things at once ("customers.profile · pii"), so match whole
  // tokens of it, never a bare substring: `dan` must not catch `jordan`.
  const items = expected
    .split(/[,\n]/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (!items.length) return true;
  const tokens = new Set([actualNorm, ...actualNorm.split(/[\s,;|·]+/).filter(Boolean)]);
  return items.some((item) => tokens.has(item));
}

/* ------------------------------------------------------------- resolution */

export type ResolvedPolicy = PolicySnapshot & {
  paths: PolicyPath[];
  condition: PolicyCondition;
};

/**
 * Whether a typed `kind` matches no Kind Policy the org actually defines.
 *
 * `resolvePolicy` falls back to the org default for a kind it doesn't know,
 * which is right for the API — a System sends whatever kind it wants — and
 * wrong for a person typing into the Slack modal, where a typo would silently
 * resolve to the default tier and take the reason requirement with it. Only
 * that path asks.
 *
 * An org with no Kind Policies at all has nothing to mistype against: every
 * kind legitimately resolves to the default, so nothing is unknown there.
 */
export function isUnknownKind(orgId: string, kind: string, environment = ""): boolean {
  if (!kind.trim()) return false;
  const defined = db
    .query(`SELECT 1 FROM kind_policies WHERE org_id = ? LIMIT 1`)
    .get(orgId) as unknown;
  if (!defined) return false;
  const env = environment.trim().toLowerCase();
  const match = db
    .query(
      `SELECT 1 FROM kind_policies
       WHERE org_id = ? AND kind = ? AND (lower(environment) = ? OR environment = '')
       LIMIT 1`,
    )
    .get(orgId, kind, env) as unknown;
  return !match;
}

/**
 * Kind Policy for (kind, environment) → Kind Policy for (kind, any
 * environment) → org default. Environment match is case-insensitive.
 */
export function resolvePolicy(
  orgId: string,
  kind: string,
  environment = "",
): ResolvedPolicy | { error: string } {
  const env = environment.trim().toLowerCase();
  const kindPolicy = db
    .query(
      `SELECT id, kind, environment, group_id, name, tier, required_approvals, requester_can_approve,
              timeout_seconds, paths, condition_subject, condition_op, condition_value
       FROM kind_policies
       WHERE org_id = ? AND kind = ? AND (lower(environment) = ? OR environment = '')
       ORDER BY CASE WHEN environment = '' THEN 1 ELSE 0 END
       LIMIT 1`,
    )
    .get(orgId, kind, env) as PolicyRow | undefined;

  const row =
    kindPolicy ??
    (db
      .query(
        `SELECT group_id, 'Default policy' AS name, tier, required_approvals, requester_can_approve, timeout_seconds
         FROM org_default_policies WHERE org_id = ?`,
      )
      .get(orgId) as PolicyRow | undefined);

  if (!row) {
    return { error: "org has no default policy group; refuse to page nobody" };
  }

  const paths = parsePaths(row.paths, row);
  for (const groupId of pathGroupIds(paths)) {
    const group = db.query(`SELECT id FROM groups WHERE id = ? AND org_id = ?`).get(groupId, orgId);
    if (!group) return { error: "policy group does not exist" };
  }
  const members = (
    db
      .query(
        `SELECT COUNT(DISTINCT m.user_id) AS n FROM group_memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.group_id IN (${pathGroupIds(paths)
           .map(() => "?")
           .join(",")})
           AND u.role NOT IN ('viewer', 'auditor')`,
      )
      .get(...pathGroupIds(paths)) as { n: number }
  ).n;
  if (members < 1) {
    return { error: "policy group has no members; refuse to page nobody" };
  }

  const primary = paths[0]![0]!;
  return {
    group_id: primary.group_id,
    name: row.name?.trim() || kind,
    tier: tierOf(row.tier),
    required_approvals: smallestQuorum(paths),
    requester_can_approve: row.requester_can_approve === 1,
    timeout_seconds: row.timeout_seconds,
    paths,
    condition: {
      subject: row.condition_subject ?? "",
      op: conditionOpOf(row.condition_op),
      value: row.condition_value ?? "",
    },
  };
}

export function isRequester(user: { id: string; email: string }, requesterId: string): boolean {
  return user.id === requesterId || user.email === requesterId;
}

/**
 * Nominated = member of any group the rule names, with a role that may
 * approve, and not the requester unless the Policy allows it.
 */
export function isEligible(
  user: { id: string; email: string; role?: string },
  requesterId: string,
  groupIds: string | string[],
  requesterCanApprove: boolean,
): boolean {
  if (!canApprove(user.role)) return false;
  const ids = Array.isArray(groupIds) ? groupIds : [groupIds];
  if (!ids.length) return false;
  const member = db
    .query(
      `SELECT 1 FROM group_memberships WHERE user_id = ? AND group_id IN (${ids
        .map(() => "?")
        .join(",")})`,
    )
    .get(user.id, ...ids);
  if (!member) return false;
  if (requesterCanApprove) return true;
  return !isRequester(user, requesterId);
}
