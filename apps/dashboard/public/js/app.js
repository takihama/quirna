/* Quirna console. Implements the Claude Design canvas
   "Quirna Desktop Dark New.dc.html" against the real API (ADR-0022). No build step and no
   framework: state + render functions, event delegation on #root, ES modules
   the browser loads directly. See docs/adr/0002-desktop-console.md.

   This file is the entry point and holds nothing else: what each module owns
   is in its own header. */

import { bindEvents } from "./actions.js";
import { renderConfirm } from "./confirm.js";
import { closeModal, renderModal } from "./modal.js";
import { renderContent } from "./render.js";
import { renderSidebar } from "./render-sidebar.js";
import { boot } from "./session.js";
import { applyTheme, store } from "./store.js";

window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (store.secret) return;
  if (store.confirm) {
    store.confirm = null;
    renderConfirm();
  } else if (store.openField) {
    store.openField = null;
    renderModal();
  } else if (store.modal) {
    closeModal();
  } else if (store.rowMenu || store.acctOpen) {
    store.rowMenu = null;
    store.acctOpen = false;
    renderContent();
    renderSidebar();
  }
});

bindEvents();
boot();
