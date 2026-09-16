/* The two overlays that interrupt: "are you sure" and the one-time secret
   a mint or rotation hands back. */

import { store } from "./store.js";
import { esc } from "./ui.js";

export function renderConfirm() {
  const host = document.getElementById("confirm-host");
  if (!host) return;
  if (store.secret) {
    const s = store.secret;
    host.innerHTML = `<div class="overlay confirm">
      <div class="overlay-bg"></div>
      <div class="confirm-card">
        <div class="confirm-body">
          <div class="confirm-title">${esc(s.title)}</div>
          <div class="confirm-text">${esc(s.body)}</div>
          <div class="secret">${esc(s.token)}</div>
        </div>
        <div class="confirm-actions">
          <button type="button" class="btn-ghost" data-act="copy" data-arg="${esc(s.token)}">Copy</button>
          <button type="button" class="btn-solid" data-act="secret-close">I stored it</button>
        </div>
      </div>
    </div>`;
    return;
  }
  if (!store.confirm) {
    host.innerHTML = "";
    return;
  }
  const c = store.confirm;
  host.innerHTML = `<div class="overlay confirm">
    <div class="overlay-bg" data-act="confirm-cancel"></div>
    <div class="confirm-card">
      <div class="confirm-body">
        <div class="confirm-title">${esc(c.title)}</div>
        ${c.body ? `<div class="confirm-text">${esc(c.body)}</div>` : ""}
      </div>
      <div class="confirm-actions">
        <button type="button" class="btn-ghost" data-act="confirm-cancel">Cancel</button>
        <button type="button" class="btn-solid ${c.danger ? "btn-danger" : ""}" data-act="confirm-go" ${store.busy ? "disabled" : ""}>${esc(c.cta)}</button>
      </div>
    </div>
  </div>`;
}
