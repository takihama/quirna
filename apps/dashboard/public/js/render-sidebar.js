/* The left rail: navigation with counts, and the account menu. */

import { store } from "./store.js";
import { esc, initials } from "./ui.js";

export function renderSidebar() {
  const el = document.getElementById("side");
  if (el) el.outerHTML = sidebarHtml();
}

export function sidebarHtml() {
  const o = store.overview ?? {};
  const counts = {
    policies: (o.kindPolicies ?? []).length,
    groups: (o.groups ?? []).length,
    users: (o.users ?? []).length + (o.systems ?? []).length,
    settings: "",
  };
  const nav = [
    ["policies", "Policies"],
    ["groups", "Groups"],
    ["users", "Users"],
    ["settings", "Settings"],
  ];
  const me = o.me ?? {};
  const name = me.name || me.email || "";
  return `<aside class="side" id="side">
    <div class="brand"><span class="mark"></span><span class="brand-name">Quirna</span></div>
    <nav class="nav">${nav
      .map(
        ([key, text]) =>
          `<button type="button" class="nav-item ${store.area === key ? "is-active" : ""}" data-act="nav" data-arg="${key}"><span>${text}</span><span class="nav-count">${esc(String(counts[key]))}</span></button>`,
      )
      .join("")}</nav>
    <div class="acct">
      ${
        store.acctOpen
          ? `<div class="scrim" data-act="acct-close"></div>
             <div class="acct-menu">
               <div class="acct-menu-head"><div class="n">${esc(name)}</div><div class="e">${esc(me.email ?? "")}</div></div>
               <div class="menu-sep"></div>
               <button type="button" class="menu-item" data-act="acct-settings">Account settings</button>
               <button type="button" class="menu-item" data-act="acct-switch">Switch organization</button>
               <button type="button" class="menu-item danger" data-act="acct-signout">Sign out</button>
             </div>`
          : ""
      }
      <button type="button" class="acct-btn ${store.acctOpen ? "is-open" : ""}" data-act="acct-toggle">
        <span class="avatar">${esc(initials(name) || "?")}</span>
        <span style="min-width:0;flex:1"><div class="acct-name">${esc(name)}</div><div class="acct-org">${esc(o.org?.name ?? "")}</div></span>
        <span class="acct-caret">▾</span>
      </button>
    </div>
  </aside>`;
}
