/* The Settings area — admins only, as the canvas draws it: org identity and
   ownership, Slack, approval defaults, notifications, and closing the org.
   Theme and leaving are per person, so they live in "Your account"; the
   evidence export sits on the Record page. */

import { SETTING_EXPIRIES } from "./config.js";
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
          `<button type="button" class="choice ${String(current) === String(v) ? "is-active" : ""}" data-act="${act}" data-arg="${attr({ key, value: v })}" ${admin ? "" : "disabled"}>${esc(l)}</button>`,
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
 * Closing the organization (ADR-0025): only the Owner may start it
 * (ADR-0028); any admin may stop a pending one. It asks for a confirmation
 * from the mailbox before anything is scheduled, and leaves thirty days to
 * change your mind, which the copy says here rather than in the email only.
 */
export function deletionGroupHtml(group, row) {
  const d = store.overview?.deletion;
  if (!d || d.organization === null) return "";
  if (!isOwner() && !d.organization) return "";
  const days = d.grace_days ?? 30;
  const control = d.organization
    ? `<button type="button" class="saction is-quiet" data-act="deletion-cancel" data-arg="org">Cancel deletion</button>`
    : `<button type="button" class="saction is-danger" data-act="org-delete">Delete organization</button>`;
  return group("Closing", "Ending the account for good.", [
    row(
      "Delete this organization",
      `Everything goes: people, policies, systems and the whole approval record. The subscription stops renewing. Export the evidence first — after ${days} days there is nothing left to export.`,
      control,
    ),
  ]);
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
