import type { Approval } from "@/utils/api";

export function approvalTitle(
  approval: Pick<Approval, "kind" | "identifiers" | "message">,
): string {
  const kind = approval.kind.replace(/[_-]+/g, " ").trim();
  const labeled = kind
    ? kind.charAt(0).toUpperCase() + kind.slice(1)
    : "Request";
  const related = relatedObject(approval.identifiers);
  return related ? `${labeled} · ${related}` : labeled;
}

export function relatedObject(identifiers: Record<string, string>): string | null {
  const idKey = Object.keys(identifiers).find((key) => key.endsWith("_id"));
  if (idKey && identifiers[idKey]) return identifiers[idKey]!;
  const first = Object.values(identifiers).find((value) => value.trim().length > 0);
  return first ?? null;
}

export function timeLeft(timeoutAt: string, now = Date.now()): string {
  const ms = Date.parse(timeoutAt) - now;
  if (Number.isNaN(ms) || ms <= 0) return "Expired";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${Math.max(minutes, 1)}m left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m left` : `${hours}h left`;
}

export function originatedAt(iso: string, now = Date.now()): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const date = new Date(ms);
  const sameDay =
    date.toDateString() === new Date(now).toDateString();
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(sameDay ? {} : { year: "numeric" }),
  });
}

export function quorumLabel(
  approval: Pick<Approval, "approved_count" | "policy" | "status">,
): string {
  const required = approval.policy?.required_approvals ?? 1;
  const have = approval.approved_count ?? 0;
  const count = `${have} of ${required}`;
  return approval.status === "pending" ? `${count} · waiting` : count;
}
