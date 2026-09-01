import type { Approval } from "@/utils/api";

export function money(identifiers: Record<string, string>): string | null {
  const amount = identifiers.amount;
  if (!amount) return null;
  if (amount.startsWith("$") || amount.startsWith("€")) return amount;
  const currency = identifiers.currency;
  if (!currency || currency === "USD") return `$${amount}`;
  return `${amount} ${currency}`;
}

export function approvalTitle(approval: Pick<Approval, "kind" | "identifiers">): string {
  const kind = approval.kind.replace(/[_-]+/g, " ").trim();
  const labeled = kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "Request";
  const amount = money(approval.identifiers);
  return amount ? `${labeled} ${amount}` : labeled;
}

export function relatedObject(identifiers: Record<string, string>): string | null {
  return (
    identifiers.refund_id ??
    identifiers.payment_id ??
    identifiers.payout_id ??
    identifiers.customer_id ??
    identifiers.user_id ??
    null
  );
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

export function consequence(approval: Pick<Approval, "kind" | "identifiers" | "message">): string {
  const amount = money(approval.identifiers);
  const related = relatedObject(approval.identifiers);
  if (approval.kind === "refund" && amount) {
    return related
      ? `Approving refunds ${amount} to the original payment method for ${related}.`
      : `Approving refunds ${amount} to the original payment method.`;
  }
  return approval.message;
}
