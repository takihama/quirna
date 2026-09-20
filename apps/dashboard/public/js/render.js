/* Composition: which of the render functions run, and in what order. The
   only module that writes to #root. */

import { renderConfirm } from "./confirm.js";
import { renderGoogleButton } from "./google.js";
import { renderModal } from "./modal.js";
import { accountHtml } from "./render-account.js";
import { billingHtml } from "./render-billing.js";
import { renderLogin } from "./render-login.js";
import { renderPanels } from "./render-panels.js";
import { renderRecordDetail } from "./render-record.js";
import { settingsHtml } from "./render-settings.js";
import { sidebarHtml } from "./render-sidebar.js";
import { headerHtml, tableHtml } from "./render-table.js";
import { isAdmin, isOwner, root, store } from "./store.js";
import { renderToast } from "./toast.js";

export function renderContent() {
  const el = document.getElementById("content");
  if (!el) return;
  el.innerHTML =
    store.area === "settings"
      ? settingsHtml()
      : store.area === "billing"
        ? billingHtml()
        : store.area === "account"
          ? accountHtml()
          : tableHtml();
}

export function renderMain() {
  // ?plan=team or a Polar return can land anyone on Billing; only the owner
  // stays (ADR-0028).
  if (store.area === "billing" && !isOwner()) store.area = "record";
  // Settings is the admins' page on the canvas; everyone else's part of it
  // (theme, leaving) is in "Your account".
  if ((store.area === "settings" || store.area === "webhooks") && !isAdmin()) {
    store.area = "record";
  }
  const el = document.getElementById("main");
  if (el)
    el.innerHTML = `${headerHtml()}<div class="content" id="content"></div><div class="frame-note">Approvals are signed on the approver’s phone, never here.</div>`;
  renderContent();
}

export function renderAll() {
  if (!store.token || !store.overview) {
    root.innerHTML = `${renderLogin()}<div id="confirm-host"></div><div id="toast-host"></div>`;
    renderConfirm();
    renderGoogleButton();
    document.getElementById("login-email")?.focus();
    document.getElementById("login-code")?.focus();
    document.getElementById("login-orgname")?.focus();
    return;
  }
  root.innerHTML = `<div class="frame">${sidebarHtml()}<div class="main" id="main"></div></div><div id="drawer-host"></div><div id="panel-host"></div><div id="modal-host"></div><div id="confirm-host"></div><div id="toast-host"></div>`;
  renderMain();
  renderRecordDetail();
  renderPanels();
  renderModal();
  renderConfirm();
  renderToast();
}
