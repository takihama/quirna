/* The Record area (the "Dark New" canvas): every Approval Request the org
   has seen, newest first, with its outcome and who signed — and the drawer
   that opens on a row. Read-only for every role: the Console never decides
   anything (ADR-0002), it only shows what the phones did. */

import { TIERS } from "./config.js";
import { store } from "./store.js";
import { esc, label } from "./ui.js";

export const OUTCOME_TABS = ["All", "Pending", "Approved", "Rejected", "Expired"];

/** The API's status, in the words and colours the canvas uses. */
export function outcomeOf(status) {
  switch (status) {
    case "pending":
      return { key: "pending", label: "Pending", cls: "c-warn" };
    case "approved":
      return { key: "approved", label: "Approved", cls: "c-ok" };
    case "rejected":
      return { key: "rejected", label: "Rejected", cls: "c-crit" };
    case "timed_out":
      return { key: "expired", label: "Expired", cls: "c-muted" };
    default:
      return { key: "cancelled", label: "Cancelled", cls: "c-muted" };
  }
}

/** "Today 11:04", "Yesterday 17:30", "Mon 16:40", "Sep 3 16:40": always with the time. */
export function stamp(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const time = date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(date)) / 86400000);
  if (diff === 0) return `Today ${time}`;
  if (diff === 1) return `Yesterday ${time}`;
  if (diff > 1 && diff < 7)
    return `${date.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
}

/** Signatures collected against the quorum — a rejection is a signature too. */
function signatures(a) {
  if (a.auto_approved) return "—";
  return `${a.decisions.length} of ${a.required_approvals}`;
}

export function recordRowsFor() {
  const all = store.records ?? [];
  const q = store.query.trim().toLowerCase();
  const tab = store.outcomeTab.toLowerCase();
  const list = all
    .filter((a) => tab === "all" || outcomeOf(a.status).key === tab)
    .filter(
      (a) =>
        !q ||
        [
          a.id,
          a.message,
          a.kind,
          a.requester_name,
          a.policy_name,
          ...a.decisions.map((d) => d.name),
        ]
          .join(" ")
          .toLowerCase()
          .includes(q),
    );
  return {
    list,
    // The API sends the newest hundred; say so rather than implying it is everything.
    count: `Showing ${list.length} of ${all.length} ${all.length >= 100 ? "most recent " : ""}requests`,
    empty: q ? `No requests match “${store.query}”` : `Nothing ${tab}`,
    none: "No requests yet. They show up here the moment a system asks.",
  };
}

export function recordRowHtml(a) {
  const o = outcomeOf(a.status);
  return [
    `<div class="name">${esc(a.message || a.kind)}</div><div class="name-sub">${esc(a.id)} · ${esc(a.kind)}</div>`,
    `<div class="dot-cell ${o.cls}"><span class="dot"></span><span class="${o.key === "approved" || o.key === "rejected" ? "c-soft" : ""}">${esc(o.label)}</span></div>`,
    `<div class="text">${esc(a.requester_name || a.requester_id)}</div>`,
    `<div class="text">${esc(a.policy_name)}</div>`,
    `<div class="mono-cell right">${esc(signatures(a))}</div>`,
    `<div class="mono-cell right">${esc(stamp(a.created_at))}</div>`,
  ];
}

/* ---------------------------------------------------------- drawer */

function signerRows(a) {
  if (a.auto_approved) {
    return [
      {
        mark: "✓",
        cls: "c-ok",
        who: "Approved without asking",
        how: "The policy’s condition did not match, so nobody was asked.",
        at: stamp(a.decided_at ?? a.created_at),
      },
    ];
  }
  const rows = a.decisions.map((d) => ({
    mark: d.decision === "approved" ? "✓" : "×",
    cls: d.decision === "approved" ? "c-ok" : "c-crit",
    who: d.name || d.email,
    how: `${d.decision === "approved" ? "Approved" : "Rejected"} on their phone${d.kid ? ` · signed with ${d.kid}` : ""}`,
    at: stamp(d.created_at),
  }));
  if (a.status === "pending") {
    const missing = Math.max(0, a.required_approvals - a.approved_count);
    rows.push({
      mark: "",
      cls: "c-muted",
      who: a.group_name ? `Waiting on ${a.group_name}` : "Waiting",
      how: `${missing} more signature${missing === 1 ? "" : "s"} needed`,
      at: "",
      waiting: true,
    });
  } else if (!rows.length) {
    rows.push({
      mark: "",
      cls: "c-muted",
      who: "Nobody signed",
      how:
        a.status === "timed_out"
          ? `Window closed ${stamp(a.timeout_at)}`
          : "Closed before anyone decided",
      at: "",
      waiting: true,
    });
  }
  return rows;
}

function facts(a) {
  const params = Object.entries(a.identifiers ?? {}).map(([k, v]) => [k, String(v), true]);
  return [
    ...params,
    ["Environment", a.environment || "—"],
    ["Expiry", stamp(a.timeout_at)],
    ["Policy", `${a.policy_name} · ${label(TIERS, a.tier, a.tier)}`],
  ];
}

export function recordDetailHtml() {
  const a = (store.records ?? []).find((x) => x.id === store.detail);
  if (!a) return "";
  const o = outcomeOf(a.status);
  const sigs = signerRows(a)
    .map(
      (g) => `<div class="sig">
        <span class="sig-mark ${g.cls}">${esc(g.mark)}</span>
        <div class="sig-text"><div class="sig-who ${g.waiting ? "is-waiting" : ""}">${esc(g.who)}</div><div class="sig-how">${esc(g.how)}</div></div>
        <div class="sig-at">${esc(g.at)}</div>
      </div>`,
    )
    .join("");
  const rows = facts(a)
    .map(
      ([k, v, param]) =>
        `<div class="fact"><div class="fact-k ${param ? "is-param" : ""}">${esc(k)}</div><div class="fact-v">${esc(v)}</div></div>`,
    )
    .join("");
  const note =
    a.status === "pending"
      ? "Still open. It can only be decided from an enrolled phone."
      : "Written down for good. Each decision is signed; the signed export lets anyone check it against Quirna’s public keys.";
  return `<div class="drawer-host">
    <div class="drawer-bg" data-act="record-close"></div>
    <aside class="drawer" aria-label="Request ${esc(a.id)}">
      <div class="drawer-head">
        <div class="drawer-top"><span class="dot-cell ${o.cls}"><span class="dot"></span><span>${esc(o.label)}</span></span><span class="drawer-id">${esc(a.id)}</span></div>
        <div class="drawer-title">${esc(a.message || a.kind)}</div>
        <div class="drawer-sub">${esc([a.requester_name || a.requester_id, a.kind, stamp(a.created_at)].join(" · "))}</div>
      </div>
      <div class="drawer-body">
        <div><div class="drawer-label">Signatures</div><div class="sigs">${sigs}</div></div>
        <div><div class="drawer-label">Evidence</div><div class="facts">${rows}</div></div>
        <div class="drawer-note">${esc(note)}</div>
      </div>
      <div class="drawer-foot">
        <button type="button" class="btn-outline" data-act="record-copy">Copy record JSON</button>
        <button type="button" class="btn-ghost" data-act="record-close">Close</button>
      </div>
    </aside>
  </div>`;
}

export function renderRecordDetail() {
  const host = document.getElementById("drawer-host");
  if (host) host.innerHTML = recordDetailHtml();
}
