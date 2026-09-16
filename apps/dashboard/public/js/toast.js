/* The transient confirmation strip. Owns its own timer, so a second flash
   replaces the first instead of stacking. */

import { store } from "./store.js";
import { esc } from "./ui.js";

let toastTimer = 0;

export function flash(text, kind = "") {
  store.toast = { text, kind };
  renderToast();
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    store.toast = null;
    renderToast();
  }, 2600);
}

export function renderToast() {
  const host = document.getElementById("toast-host");
  if (!host) return;
  host.innerHTML = store.toast
    ? `<div class="toast-wrap"><div class="toast ${store.toast.kind}"><span class="tick">${store.toast.kind === "error" ? "!" : "✓"}</span><span>${esc(store.toast.text)}</span></div></div>`
    : "";
}
