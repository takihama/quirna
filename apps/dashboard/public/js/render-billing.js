/* The Billing area (ZUR-29): the plan, what it costs, usage against the
   ceilings, and the way to pay. Display only — the API decides every limit
   and reports it here; Polar hosts invoices, the card and cancellation, so
   none of that is rebuilt. */

import { group, row, value } from "./render-settings.js";
import { isAdmin, store } from "./store.js";
import { esc } from "./ui.js";

function day(iso) {
  const ms = Date.parse(iso ?? "");
  if (Number.isNaN(ms)) return "";
  return new Date(ms).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function usd(amount) {
  return `USD ${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

/** What the plan row says under its name: renewal, cancellation or trouble. */
function statusLine(plan) {
  if (plan.effective === "free") {
    return plan.id === "team" && plan.plan_ends_at
      ? `Team ended ${day(plan.plan_ends_at)}. The Free plan’s limits apply.`
      : "3 approvers, 2 kind policies and 100 requests per rolling 30 days.";
  }
  if (plan.status === "past_due") {
    return "The last payment failed and is being retried. Nothing is limited meanwhile.";
  }
  if (plan.status === "canceled") {
    return `Canceled. Team stays on until ${day(plan.plan_ends_at)}, then the Free plan’s limits apply.`;
  }
  if (plan.status === "trialing" && plan.trial_ends_at) {
    return `Trial until ${day(plan.trial_ends_at)}.`;
  }
  return plan.plan_ends_at ? `Renews ${day(plan.plan_ends_at)}.` : "Active.";
}

function meter(u) {
  if (!u) return "—";
  return u.limit === null ? `${u.used}` : `${u.used} of ${u.limit}`;
}

function button(act, text, { disabled = false, quiet = false } = {}) {
  // The upgrade is the one amber button on the page, as the canvas draws it.
  const cls = act === "billing-checkout" ? "btn-solid" : `saction ${quiet ? "is-quiet" : ""}`;
  return `<button type="button" class="${cls}" data-act="${act}" ${disabled || store.busy ? "disabled" : ""}>${esc(text)}</button>`;
}

export function billingHtml() {
  const o = store.overview ?? {};
  const plan = o.plan;
  const billing = o.billing;
  const usage = o.usage ?? {};
  if (!plan || !billing) return "";
  const admin = isAdmin();
  const onTeam = plan.effective === "team";
  const price = billing.price_usd_per_seat_month;

  const planRows = [row(plan.effective === "team" ? "Team" : "Free", statusLine(plan), "")];
  if (onTeam && billing.seats > 0) {
    planRows.push(
      row(
        "Approvers billed",
        billing.seats === billing.approvers
          ? "One seat per person who can approve. Requesters, viewers and systems are free."
          : `${billing.approvers} people can approve now; the subscription is being updated to match.`,
        value(`${billing.seats} × ${usd(price)} = ${usd(billing.seats * price)} / month`),
      ),
    );
  }

  const usageRows = [
    row("Approvers", "People who can approve requests.", value(meter(usage.approvers))),
    row("Kind policies", "Besides the default policy.", value(meter(usage.policies))),
    row("Requests", "Created in the last 30 days.", value(meter(usage.requests))),
  ];

  return `<div class="settings">
    ${group("Plan", "What this organization is on.", planRows)}
    ${group("Usage", onTeam ? "No limits on Team." : "Against the plan’s limits.", usageRows)}
    ${paymentGroup(plan, billing, admin, onTeam, price)}
  </div>`;
}

function paymentGroup(plan, billing, admin, onTeam, price) {
  const title = "Payment";
  const note = "Processed by Polar, our merchant of record.";
  if (!admin) {
    return group(title, note, [
      row("Managed by admins", "Only an admin of this organization can change the plan.", ""),
    ]);
  }
  if (!billing.configured) {
    return group(title, note, [
      row(
        "Upgrade to Team",
        "This Quirna instance has no billing configured.",
        button("billing-checkout", "Upgrade to Team", { disabled: true }),
      ),
    ]);
  }
  const rows = [];
  if (!onTeam) {
    const seats = Math.max(1, billing.approvers);
    rows.push(
      row(
        "Upgrade to Team",
        `${usd(price)} per approver per month — ${seats} today, ${usd(seats * price)} / month. Unlimited approvers, policies and requests, and signed evidence export. Cancel anytime.`,
        button("billing-checkout", "Upgrade to Team"),
      ),
    );
  }
  if (billing.has_portal) {
    rows.push(
      row(
        plan.status === "past_due" ? "Update the card" : "Invoices and payment method",
        "Polar hosts every invoice, the card on file and cancellation.",
        button("billing-portal", "Open billing portal", { quiet: !(plan.status === "past_due") }),
      ),
    );
  } else if (onTeam) {
    rows.push(row("Team", "Set up by Quirna directly, without a subscription to manage here.", ""));
  }
  return group(title, note, rows);
}
