/* Export (the Record page's header button): a dialog that is not a
   create/edit form, so it lives here rather than in modal.js. "Your account"
   used to sit here too and is a page now — see render-account.js. */

import { canExport, store } from "./store.js";
import { esc } from "./ui.js";

const row = (l, n, control) =>
  `<div class="prow"><div class="srow-text"><div class="l">${esc(l)}</div><div class="n">${esc(n)}</div></div>${control}</div>`;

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
  host.innerHTML = store.exportOpen && canExport() ? exportHtml() : "";
}
