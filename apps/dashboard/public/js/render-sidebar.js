/* The left rail: navigation, the store buttons, and the account menu. */

import { isAdmin, isOwner, store } from "./store.js";
import { esc, initials } from "./ui.js";

export function renderSidebar() {
  const el = document.getElementById("side");
  if (el) el.outerHTML = sidebarHtml();
}

/* The two store buttons at the foot of the rail. Approvals are signed on
   the phone, so the console says where. Neither app is in a store yet and
   the beta is closed (ADR-0033): a button asks for the TestFlight / Play
   invite instead of linking to a public build, then reads "Requested". When
   the listings go live they become plain store links. */
const APPLE_ICON = `<svg class="store-ico" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.37 12.7c.03 3 2.63 4 2.66 4.02-.02.07-.42 1.42-1.37 2.82-.83 1.21-1.68 2.41-3.03 2.44-1.33.02-1.75-.79-3.27-.79s-1.99.76-3.24.81c-1.3.05-2.3-1.31-3.13-2.51-1.71-2.46-3.01-6.96-1.26-10 .87-1.5 2.43-2.46 4.11-2.48 1.28-.03 2.49.86 3.27.86.78 0 2.25-1.07 3.79-.91.65.03 2.46.26 3.63 1.97-.09.06-2.17 1.27-2.16 3.77zM13.9 5.18c.7-.84 1.16-2.01 1.03-3.18-1 .04-2.21.67-2.93 1.51-.64.74-1.2 1.94-1.05 3.08 1.12.09 2.26-.57 2.95-1.41z"></path></svg>`;
const PLAY_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#00D7FE" d="M3.6 2.3c-.3.2-.5.6-.5 1.1v17.2c0 .5.2.9.5 1.1L13.3 12 3.6 2.3z"></path><path fill="#00F076" d="M16.7 8.6 5.9 2.3c-.4-.2-.7-.3-1-.3l8.4 8.4 3.4-1.8z"></path><path fill="#FF3A44" d="M13.3 13.6 4.9 22c.3 0 .7-.1 1-.3l10.8-6.2-3.4-1.9z"></path><path fill="#FFD500" d="M20.1 10.6 16.7 8.6 13.3 12l3.4 3.4 3.4-1.9c.9-.5.9-1.4 0-1.9z"></path></svg>`;

function storeButton(icon, platform, where) {
  const asked = (store.overview?.me?.beta_requested ?? []).includes(platform);
  const text = `<span class="store-text"><span class="store-pre">${asked ? "Beta requested ✓" : "Request beta access"}</span><span class="store-where">${where}</span></span>`;
  return asked
    ? `<div class="store-btn is-requested" title="We'll email you the invite">${icon}${text}</div>`
    : `<button type="button" class="store-btn" data-act="beta-request" data-arg="${platform}">${icon}${text}</button>`;
}

function storesHtml() {
  return `<div class="stores">${storeButton(APPLE_ICON, "ios", "iOS · TestFlight")}${storeButton(PLAY_ICON, "android", "Android · Play")}</div>`;
}

/* The plan rides on the Billing item: always visible, and one click from
   the only screen where it can be changed. Team is the accented one; Free
   is grey, so the difference reads without a word of explanation. */
function planChipHtml() {
  const plan = store.overview?.plan;
  if (!plan) return "";
  const team = plan.effective === "team";
  return `<span class="plan-chip ${team ? "is-team" : ""}">${team ? "Team" : "Free"}</span>`;
}

export function sidebarHtml() {
  const o = store.overview ?? {};
  const item = ([key, text]) =>
    `<button type="button" class="nav-item ${store.area === key ? "is-active" : ""}" data-act="nav" data-arg="${key}">${text}${key === "billing" ? planChipHtml() : ""}</button>`;
  const nav = [
    ["record", "Record"],
    ["policies", "Policies"],
    ["groups", "Groups"],
    ["users", "Users"],
  ];
  // Below the line: Billing is the Owner's (ADR-0028); Webhooks and Settings
  // the admins'.
  const org = [
    ...(isOwner() ? [["billing", "Billing"]] : []),
    ...(isAdmin()
      ? [
          ["webhooks", "Webhooks"],
          ["settings", "Settings"],
        ]
      : []),
  ];
  const me = o.me ?? {};
  const name = me.name || me.email || "";
  return `<aside class="side" id="side">
    <div class="brand"><span class="mark"></span><span class="brand-name">Quirna</span></div>
    <nav class="nav">${nav.map(item).join("")}${
      org.length ? `<div class="nav-sep"></div>${org.map(item).join("")}` : ""
    }</nav>
    ${storesHtml()}
    <div class="acct">
      ${
        store.acctOpen
          ? `<div class="scrim" data-act="acct-close"></div>
             <div class="acct-menu">
               <div class="acct-menu-head"><div class="n">${esc(name)}</div><div class="e">${esc(me.email ?? "")}</div></div>
               <div class="menu-sep"></div>
               <button type="button" class="menu-item" data-act="acct-settings">Your account</button>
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
