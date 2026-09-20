/* The two overlays that interrupt: "are you sure" and the one-time secret
   a mint or rotation hands back. */

import { store } from "./store.js";
import { esc } from "./ui.js";

/* A key on its own is a dead end: the Console used to hand back a secret and
   say nothing about what asks with it. `snippet` is set on a first mint only
   — a rotation means the system is already integrated — and turns the overlay
   into the shortest path from key to first call. The full guide stays in the
   package README on npm (ADR-0012); this links there rather than restating
   it, so there is one copy to keep true. */
const NPM_URL = "https://www.npmjs.com/package/@quirna/sdk";

function codeRow(text, block) {
  return `<div class="code-row">
    <${block ? "pre" : "code"} class="code mono">${esc(text)}</${block ? "pre" : "code"}>
    <button type="button" class="copy" data-act="copy" data-arg="${esc(text)}">Copy</button>
  </div>`;
}

function nextStepsHtml(snippet) {
  if (!snippet) return "";
  return `<div class="secret-next">
    <div class="secret-next-head">Next — make this system ask</div>
    <div class="secret-step">1 · Install the client</div>
    ${codeRow("npm i @quirna/sdk", false)}
    <div class="secret-step">2 · Ask before it acts</div>
    ${codeRow(snippet, true)}
    <a class="secret-link" href="${NPM_URL}" target="_blank" rel="noreferrer noopener">Webhooks, retries and the rest of the API on npm ↗</a>
  </div>`;
}

export function renderConfirm() {
  const host = document.getElementById("confirm-host");
  if (!host) return;
  if (store.secret) {
    const s = store.secret;
    host.innerHTML = `<div class="overlay confirm ${s.snippet ? "is-tall" : ""}">
      <div class="overlay-bg"></div>
      <div class="confirm-card ${s.snippet ? "is-wide" : ""}">
        <div class="confirm-body">
          <div class="confirm-title">${esc(s.title)}</div>
          <div class="confirm-text">${esc(s.body)}</div>
          <div class="secret">${esc(s.token)}</div>
          ${nextStepsHtml(s.snippet)}
        </div>
        <div class="confirm-actions">
          <button type="button" class="btn-ghost" data-act="copy" data-arg="${esc(s.token)}">Copy</button>
          <button type="button" class="btn-fill" data-act="secret-close">I stored it</button>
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
        <button type="button" class="btn-fill ${c.danger ? "btn-danger" : ""}" data-act="confirm-go" ${store.busy ? "disabled" : ""}>${esc(c.cta)}</button>
      </div>
    </div>
  </div>`;
}
