/* "Your account": who you are here, which phone signs for you, how this
   console looks — and leaving, which is everyone's right (ADR-0025) except
   the Owner's while they hold the org (ADR-0028).

   A page and not a dialog: nothing here is a task with something to confirm,
   and deleting an account should not open a confirmation on top of one. */

import { ROLES, THEMES } from "./config.js";
import { group, row } from "./render-settings.js";
import { isOwner, store } from "./store.js";
import { attr, esc, label } from "./ui.js";

/* Settings' own `value` puts a Copy button in the slot; here the slot needs
   the device's status dot instead. */
const value = (text, dot = "") =>
  `<div class="svalue">${dot ? `<span class="dot ${dot}"></span>` : ""}${esc(text)}</div>`;

export function accountHtml() {
  const o = store.overview ?? {};
  const me = o.me ?? {};
  const self = (o.users ?? []).find((u) => u.id === me.id);
  const device = self?.device ?? { label: "—", state: "missing" };
  // push_off is enrolled-but-silent: still a warning, the phone has to be opened.
  const deviceDot =
    device.state === "enrolled" ? "c-ok" : device.state === "cannot_approve" ? "c-muted" : "c-warn";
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

  return `<div class="settings">
    ${group("You", "Only affects you.", [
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
    ])}
    ${group("Leaving", "Your account, not the organization.", [
      row(
        "Delete my account",
        isOwner()
          ? "You own this organization. Transfer ownership in Settings first, or delete the organization."
          : `You stop being an approver here. Past decisions keep your name, because they are signed. Nothing happens for ${days} days.`,
        leave,
      ),
    ])}
  </div>`;
}
