/* The two read-mostly dialogs the canvas adds: "Your account" (from the
   account menu) and Export (the Record page's header button). Neither is a
   create/edit form, so they live here rather than in modal.js. */

import { ROLES, THEMES } from "./config.js";
import { canExport, isOwner, store } from "./store.js";
import { attr, esc, label } from "./ui.js";

const row = (l, n, control) =>
  `<div class="prow"><div class="srow-text"><div class="l">${esc(l)}</div><div class="n">${esc(n)}</div></div>${control}</div>`;

const value = (text, dot = "") =>
  `<div class="svalue">${dot ? `<span class="dot ${dot}"></span>` : ""}${esc(text)}</div>`;

function panel(title, sub, rows, foot) {
  return `<div class="overlay">
    <div class="overlay-bg" data-act="panel-close"></div>
    <div class="modal w520">
      <div class="modal-head"><div class="modal-title">${esc(title)}</div>${sub ? `<div class="modal-sub">${esc(sub)}</div>` : ""}</div>
      <div class="panel-body">${rows.join("")}</div>
      <div class="modal-foot">${foot}</div>
    </div>
  </div>`;
}

/**
 * "Your account": who you are here, which phone signs for you, how this
 * console looks — and leaving, which is everyone's right (ADR-0025) except
 * the Owner's while they hold the org (ADR-0028).
 */
function accountHtml() {
  const o = store.overview ?? {};
  const me = o.me ?? {};
  const self = (o.users ?? []).find((u) => u.id === me.id);
  const device = self?.device ?? { label: "—", state: "missing" };
  const deviceDot =
    device.state === "enrolled" ? "c-ok" : device.state === "missing" ? "c-warn" : "c-muted";
  const role = label(ROLES, me.role, me.role);
  const days = o.deletion?.grace_days ?? 30;
  const pending = o.deletion?.account;
  const theme = `<div class="choices">${THEMES.map(
    ([v, l]) =>
      `<button type="button" class="choice ${store.theme === v ? "is-active" : ""}" data-act="theme" data-arg="${attr({ key: "theme", value: v })}">${esc(l)}</button>`,
  ).join("")}</div>`;
  const leave = pending
    ? `<button type="button" class="saction is-quiet" data-act="deletion-cancel" data-arg="account">Cancel deletion</button>`
    : `<button type="button" class="saction is-danger" data-act="account-delete" ${isOwner() ? "disabled" : ""}>Delete account</button>`;
  return panel(
    "Your account",
    "Only affects you.",
    [
      row("Email", "Where sign-in codes go.", value(me.email ?? "")),
      row(
        "Role",
        me.is_owner
          ? "You own this organization: billing and closing it are yours."
          : me.role === "admin"
            ? "You can change organization settings."
            : "Ask an org admin to change settings.",
        value(me.is_owner ? `${role} · Owner` : role),
      ),
      row("Approval device", "The phone that signs for you.", value(device.label, deviceDot)),
      row("Theme", "This console only.", theme),
      row(
        "Delete my account",
        isOwner()
          ? "You own this organization. Transfer ownership in Settings first, or delete the organization."
          : `You stop being an approver here. Past decisions keep your name, because they are signed. Nothing happens for ${days} days.`,
        leave,
      ),
    ],
    `<div class="modal-note"></div><button type="button" class="btn-ghost" data-act="panel-close">Close</button>`,
  );
}

/**
 * Evidence export (ADR-0017), moved from Settings to the Record header where
 * the canvas puts it. Every plan downloads the record; only plans with
 * `signed_export` get signatures, and the copy says which one this org gets.
 */
function exportHtml() {
  const o = store.overview ?? {};
  const signed = Boolean(o.plan?.limits?.signed_export);
  const range = store.exportRange;
  const busy = store.exporting ? "disabled" : "";
  const dates = `<div class="export-dates">
      <input type="date" class="export-date" data-export="from" value="${esc(range.from)}" max="${esc(range.to)}" aria-label="From" />
      <span>to</span>
      <input type="date" class="export-date" data-export="to" value="${esc(range.to)}" min="${esc(range.from)}" aria-label="To" />
    </div>`;
  const download = (format) =>
    `<button type="button" class="saction" data-act="export" data-arg="${format}" ${busy}>Download</button>`;
  return panel(
    "Export the record",
    "Every approval, decision and audit event in a range — up to 366 days per file.",
    [
      row("Range", "Requests created in these days, inclusive.", dates),
      row(
        signed ? "Signed evidence (JSON Lines)" : "Evidence (JSON Lines, unsigned)",
        signed
          ? "Signed with Quirna’s platform key. Anyone can check it against the public JWKS with verifyExport from @quirna/sdk."
          : "The full record, without signatures. Signed, third-party-verifiable exports are included in Team.",
        download("jsonl"),
      ),
      row(
        "Spreadsheet (CSV)",
        "One row per request, for reading. Not evidence: a CSV can be edited without a trace.",
        download("csv"),
      ),
    ],
    `<div class="modal-note"></div><button type="button" class="btn-ghost" data-act="panel-close">Close</button>`,
  );
}

export function renderPanels() {
  const host = document.getElementById("panel-host");
  if (!host) return;
  host.innerHTML = store.accountOpen
    ? accountHtml()
    : store.exportOpen && canExport()
      ? exportHtml()
      : "";
}
