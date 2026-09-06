import type { Language, Strings } from "@/i18n/strings";
import { LOCALES } from "@/i18n/strings";
import type { ActivityItem, Approval } from "@/utils/api";

/** Milliseconds until the request expires. Infinity when it never does. */
export function msLeft(approval: Pick<Approval, "timeout_at">, now = Date.now()): number {
  const at = Date.parse(approval.timeout_at);
  if (Number.isNaN(at)) return Infinity;
  return at - now;
}

/** "1h 05m", "27m 12s", "No expiry" or "expired", as in the design. */
export function formatCountdown(ms: number, t: Strings): string {
  if (!Number.isFinite(ms)) return t.noExpiry;
  if (ms <= 0) return t.expired;
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m ${String(ss).padStart(2, "0")}s`;
}

/** Fraction of the approval window still open, 0..1. */
export function windowFraction(
  approval: Pick<Approval, "created_at" | "timeout_at">,
  now = Date.now(),
): number {
  const start = Date.parse(approval.created_at);
  const end = Date.parse(approval.timeout_at);
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return 1;
  return Math.max(0, Math.min(1, (end - now) / (end - start)));
}

/** "treasury.withdraw" → "Treasury withdraw". */
export function humanKind(kind: string): string {
  const words = kind.replace(/[._\-/]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

/** "refund_id" → "Refund id", "estNetworkFee" → "Est network fee". */
export function humanKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[._\-/]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

/**
 * Values that read as identifiers, hashes, addresses or amounts get the
 * monospace treatment; prose stays proportional.
 */
export function looksMono(key: string, value: string): boolean {
  const k = key.toLowerCase();
  if (/(_id|id$|hash|address|nonce|key|token|ref|sha|hex|txid|tx$)/.test(k)) return true;
  if (/^0x[0-9a-f]+$/i.test(value)) return true;
  if (/^[0-9][0-9.,]*(\s?[A-Z]{2,5})?$/.test(value)) return true;
  if (!value.includes(" ") && value.length >= 16 && /[0-9]/.test(value)) return true;
  return false;
}

export type ParamRow = { label: string; value: string; mono: boolean };

/** Identifiers plus the policy/environment/expiry rows the design appends. */
export function parameterRows(
  approval: Approval,
  t: Strings,
  now = Date.now(),
): ParamRow[] {
  const rows: ParamRow[] = Object.entries(approval.identifiers)
    .filter(([, value]) => value.trim().length > 0)
    .map(([key, value]) => ({
      label: humanKey(key),
      value,
      mono: looksMono(key, value),
    }));
  if (approval.environment) {
    rows.push({ label: t.environment, value: approval.environment, mono: false });
  }
  rows.push({
    label: t.approvals,
    value: `${approval.approved_count} / ${approval.policy.required_approvals}`,
    mono: false,
  });
  rows.push({ label: t.policy, value: approval.policy.name, mono: false });
  rows.push({
    label: t.expiresIn,
    value: formatCountdown(msLeft(approval, now), t),
    mono: true,
  });
  return rows;
}

/** "Treasury Agent" → "TA"; "alice@x" → "AL". */
export function initials(name: string): string {
  const words = name
    .replace(/@.*$/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[words.length - 1]![0]!).toUpperCase();
}

/** Card by-line: "Treasury Agent · Treasury withdraw". */
export function byLine(approval: Pick<Approval, "requester_name" | "kind">): string {
  const kind = humanKind(approval.kind);
  return kind ? `${approval.requester_name} · ${kind}` : approval.requester_name;
}

/** Activity meta: "Treasury Agent · Production · no decision". */
export function activityMeta(item: ActivityItem, t: Strings): string {
  const parts = [item.requester_name];
  if (item.environment) parts.push(item.environment);
  if (item.status === "timed_out") parts.push(t.noDecision);
  else if (item.my_decision === "approved") parts.push(t.youApproved);
  else if (item.my_decision === "rejected") parts.push(t.youRejected);
  // Still open overall (other approvers haven't decided yet); see ActivityItem.
  if (item.status === "pending") parts.push(t.awaitingOthers);
  return parts.join(" · ");
}

export function timeOfDay(iso: string, lang: Language): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  return new Date(ms).toLocaleTimeString(LOCALES[lang], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** "09:41:26 · 12 Sep 2026" as on the receipt screen. */
export function receiptStamp(iso: string, lang: Language): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const date = new Date(ms);
  const time = date.toLocaleTimeString(LOCALES[lang], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const day = date.toLocaleDateString(LOCALES[lang], {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return `${time} · ${day}`;
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Group label for the Activity screen: Today / Yesterday / "10 September". */
export function dayLabel(iso: string, t: Strings, lang: Language, now = Date.now()): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const today = startOfDay(now);
  const day = startOfDay(ms);
  const diff = Math.round((today - day) / 86_400_000);
  if (diff <= 0) return t.today;
  if (diff === 1) return t.yesterday;
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
  return new Date(ms).toLocaleDateString(LOCALES[lang], {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

export function groupByDay<T extends { decided_at: string }>(
  items: T[],
  t: Strings,
  lang: Language,
  now = Date.now(),
): { label: string; items: T[] }[] {
  const groups: { label: string; items: T[] }[] = [];
  for (const item of items) {
    const label = dayLabel(item.decided_at, t, lang, now);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}
