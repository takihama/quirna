/* The Settings area: org identity, Slack, approval defaults, evidence
   export and appearance. */

import { SETTING_EXPIRIES, THEMES } from "./config.js";
import { isAdmin, isOwner, store } from "./store.js";
import { attr, esc, when } from "./ui.js";

/* The label/card layout Settings and Billing share. */
export const value = (text, copy) =>
  `<div class="svalue">${esc(text)}${copy ? `<button type="button" class="copy" data-act="copy" data-arg="${esc(copy)}">Copy</button>` : ""}</div>`;
export const row = (l, n, control) =>
  `<div class="srow"><div class="srow-text"><div class="l">${esc(l)}</div><div class="n">${esc(n)}</div></div>${control}</div>`;
export const group = (l, d, rows) =>
  `<div class="sgroup"><div class="sgroup-label"><div class="l">${esc(l)}</div><div class="d">${esc(d)}</div></div><div class="scard">${rows.join("")}</div></div>`;

export function settingsHtml() {
  const o = store.overview ?? {};
  const s = o.settings ?? {};
  const admin = isAdmin();
  const toggle = (key) =>
    `<button type="button" class="toggle ${s[key] ? "on" : ""}" data-act="setting-toggle" data-arg="${key}" ${admin ? "" : "disabled"}><i></i></button>`;
  const choice = (key, list, current, act = "setting-choice") =>
    `<div class="choices">${list
      .map(
        ([v, l]) =>
          `<button type="button" class="choice ${String(current) === String(v) ? "is-active" : ""}" data-act="${act}" data-arg="${attr({ key, value: v })}" ${admin || act === "theme" ? "" : "disabled"}>${esc(l)}</button>`,
      )
      .join("")}</div>`;
  return `<div class="settings">
    ${group("Organization", "How approvers see your org.", [
      row("Name", "Shown on every request.", value(o.org?.name ?? "")),
      ownerRowHtml(row, value),
      row(
        "Organization ID",
        "Systems pass this as QUIRNA_ORG_ID next to their signing key.",
        value(o.org?.id ?? "", o.org?.id ?? ""),
      ),
      row(
        "Environments",
        "Requests are tagged with the environment they affect.",
        value((s.environments ?? []).map((e) => e.toLowerCase()).join(" · ")),
      ),
    ])}
    ${slackGroup(group, row, value)}
    ${group("Approval defaults", "Fallbacks for policies that don’t say otherwise.", [
      row(
        "Default expiry",
        "For policies without their own window.",
        choice("default_expiry_seconds", SETTING_EXPIRIES, s.default_expiry_seconds),
      ),
      row("Remind outstanding approvers", "One reminder, halfway through.", toggle("remind_half")),
    ])}
    ${group("Notifications", "When people get reached.", [
      row(
        "Critical requests ignore quiet hours",
        "Critical-tier requests always notify, even at night.",
        toggle("critical_ignore_quiet"),
      ),
    ])}
    ${group("Appearance", "Your account on this console.", [
      row("Theme", "Only affects your account.", choice("theme", THEMES, store.theme, "theme")),
    ])}
    ${exportGroupHtml(group, row)}
    ${deletionGroupHtml(group, row)}
  </div>`;
}

/** Who owns the org, and — for the owner only — the way to hand it on (ADR-0028). */
function ownerName() {
  const o = store.overview ?? {};
  const owner = (o.users ?? []).find((u) => u.id === o.owner_user_id);
  return owner ? owner.name || owner.email : "";
}

function ownerRowHtml(row, value) {
  const name = ownerName();
  if (!name) return "";
  if (!isOwner()) {
    return row("Owner", "Holds billing and can close the organization.", value(name));
  }
  return row(
    "Owner",
    "You. Billing and closing the organization are yours; hand them to another Org admin here.",
    `<div class="srow-actions">${value(name)}<button type="button" class="saction is-quiet" data-act="owner-transfer">Transfer</button></div>`,
  );
}

/**
 * Deleting (ADR-0025). Leaving is offered to everyone — that is the whole
 * requirement — and closing the organization only to admins. Both ask for a
 * confirmation from the mailbox before anything is scheduled, and both leave
 * thirty days to change your mind, which the copy says here rather than
 * making someone find out from the email.
 */
export function deletionGroupHtml(group, row) {
  const d = store.overview?.deletion;
  if (!d) return "";
  const days = d.grace_days ?? 30;
  const action = (act, label, pending) =>
    pending
      ? `<button type="button" class="saction is-quiet" data-act="deletion-cancel" data-arg="${act === "account-delete" ? "account" : "org"}">Cancel deletion</button>`
      : `<button type="button" class="saction is-danger" data-act="${act}">${esc(label)}</button>`;

  // The owner cannot leave while holding the org (ADR-0028); say so rather
  // than let the API refuse after a confirm.
  const rows = [
    isOwner()
      ? row(
          "Delete my account",
          "You own this organization. Transfer ownership to another Org admin first, or delete the organization.",
          `<button type="button" class="saction is-danger" disabled>Delete account</button>`,
        )
      : row(
          "Delete my account",
          `You stop being an approver here. Past decisions keep your name, because they are signed. Nothing happens for ${days} days.`,
          action("account-delete", "Delete account", d.account),
        ),
  ];
  // Any admin can stop a pending closure; only the owner can start one.
  if (d.organization !== null && (isOwner() || d.organization)) {
    rows.push(
      row(
        "Delete this organization",
        `Everything goes: people, policies, systems and the whole approval record. The subscription stops renewing. Export the evidence first — after ${days} days there is nothing left to export.`,
        action("org-delete", "Delete organization", d.organization),
      ),
    );
  }
  return group("Deleting", "Leaving, and closing the account for good.", rows);
}

/**
 * Connecting a Slack workspace, from the Console (ADR-0015). The API sends
 * `slack: null` to anyone who is not an admin, so this renders nothing for
 * them. Quirna issues the install link, which is why there is no plain
 * "Add to Slack" button here: the link carries this org in its OAuth state.
 */
export const SLACK_MARK = `<svg class="slack-mark" viewBox="0 0 122 122" aria-hidden="true" focusable="false">
  <path fill="#E01E5A" d="M25.8 77c0 7.1-5.8 12.9-12.9 12.9S0 84.1 0 77s5.8-12.9 12.9-12.9h12.9V77zm6.5 0c0-7.1 5.8-12.9 12.9-12.9S58.1 69.9 58.1 77v32.3c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V77z"/>
  <path fill="#36C5F0" d="M45.2 25.8c-7.1 0-12.9-5.8-12.9-12.9S38.1 0 45.2 0s12.9 5.8 12.9 12.9v12.9H45.2zm0 6.5c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H12.9C5.8 58.1 0 52.3 0 45.2s5.8-12.9 12.9-12.9h32.3z"/>
  <path fill="#2EB67D" d="M96.3 45.2c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9-5.8 12.9-12.9 12.9H96.3V45.2zm-6.4 0c0 7.1-5.8 12.9-12.9 12.9S64.1 52.3 64.1 45.2V12.9C64.1 5.8 69.9 0 77 0s12.9 5.8 12.9 12.9v32.3z"/>
  <path fill="#ECB22E" d="M77 96.3c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9-12.9-5.8-12.9-12.9V96.3H77zm0-6.4c-7.1 0-12.9-5.8-12.9-12.9s5.8-12.9 12.9-12.9h32.3c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H77z"/>
</svg>`;

export function slackGroup(group, row, value) {
  const slack = store.overview?.slack;
  if (!slack) return "";
  const connect = (l, disabled) =>
    `<button type="button" class="saction" data-act="slack-connect" ${disabled ? "disabled" : ""}>${SLACK_MARK}${esc(l)}</button>`;
  const disconnect = (ws) =>
    `<button type="button" class="saction is-quiet" data-act="slack-disconnect" data-arg="${attr({ team_id: ws.team_id, team_name: ws.team_name })}">Disconnect</button>`;
  const rows = slack.workspaces.map((ws) =>
    row(
      ws.team_name || ws.team_id,
      ws.can_post
        ? `Connected ${when(ws.connected_at)} · requests with nothing to infer from come in as ${ws.default_kind}.`
        : `Connected ${when(ws.connected_at)} without a bot token, so Quirna can’t post or update messages. Connect it again to repair it.`,
      `<div class="srow-actions">${value(ws.team_id)}${disconnect(ws)}</div>`,
    ),
  );
  if (!slack.configured) {
    rows.push(
      row(
        "Connect a workspace",
        "This Quirna instance has no Slack app credentials configured.",
        connect("Connect Slack", true),
      ),
    );
  } else if (slack.workspaces.length) {
    rows.push(
      row(
        "Connect another workspace",
        "Each workspace is installed through a link Quirna issues for this organization.",
        connect("Connect Slack", false),
      ),
    );
  } else {
    rows.push(
      row(
        "Connect a workspace",
        "Opens Slack to install Quirna. Afterwards /quirna and @quirna create requests from any channel.",
        connect("Connect Slack", false),
      ),
    );
  }
  return group("Slack", "Where people ask for approval.", rows);
}

/**
 * Evidence export (ADR-0017). Admins and auditors only, like the API. Every
 * plan downloads the record; only plans with `signed_export` get signatures,
 * and the copy says which one this org gets rather than hiding the button.
 */
export function exportGroupHtml(group, row) {
  const o = store.overview ?? {};
  const role = o.me?.role;
  if (role !== "admin" && role !== "auditor") return "";
  const signed = Boolean(o.plan?.limits?.signed_export);
  const range = store.exportRange;
  const busy = store.exporting ? "disabled" : "";
  const dates = `<div class="export-dates">
      <input type="date" class="export-date" data-export="from" value="${esc(range.from)}" max="${esc(range.to)}" aria-label="From" />
      <span>to</span>
      <input type="date" class="export-date" data-export="to" value="${esc(range.to)}" min="${esc(range.from)}" aria-label="To" />
    </div>`;
  const download = (format, label) =>
    `<button type="button" class="btn-solid" data-act="export" data-arg="${format}" ${busy}>${esc(label)}</button>`;
  return group(
    "Evidence export",
    "Every approval, decision and audit event in a range — up to 366 days per file.",
    [
      row("Range", "Requests created in these days, inclusive.", dates),
      row(
        signed ? "Signed evidence (JSON Lines)" : "Evidence (JSON Lines, unsigned)",
        signed
          ? "Signed with Quirna’s platform key. Anyone can check it against the public JWKS with verifyExport from @quirna/sdk."
          : "The full record, without signatures. Signed, third-party-verifiable exports are included in Team.",
        download("jsonl", "Download"),
      ),
      row(
        "Spreadsheet (CSV)",
        "One row per request, for reading. Not evidence: a CSV can be edited without a trace.",
        download("csv", "Download"),
      ),
    ],
  );
}
