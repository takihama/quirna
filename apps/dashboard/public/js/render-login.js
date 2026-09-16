/* The signed-out screen. Markup only — the state machine it draws lives in
   session.js. */

import { store } from "./store.js";
import { esc } from "./ui.js";

export function loginCopy() {
  const l = store.login;
  if (l.step === "code") {
    return {
      headline: "Check your email",
      sub: `We sent a one-time code to ${l.email || "your inbox"}. It expires in 10 minutes.`,
      cta: "Open console",
    };
  }
  const cta = l.method === "google" ? "Continue" : "Send code";
  if (l.step === "org")
    return { headline: "Choose an organization", sub: `${l.email} belongs to more than one.`, cta };
  if (l.step === "signup")
    return { headline: "Create your organization", sub: "You will be its first admin.", cta };
  return { headline: "Sign in to Quirna", sub: "", cta };
}

export function renderLogin() {
  const l = store.login;
  const copy = loginCopy();
  const field = () => {
    if (l.step === "email") {
      return `<div class="login-input"><input id="login-email" type="email" autocomplete="email" placeholder="you@northwind.io" value="${esc(l.email)}" /></div>`;
    }
    if (l.step === "org") {
      return `<div class="login-input"><select id="login-org">${l.orgs
        .map(
          (o) =>
            `<option value="${esc(o.id)}" ${o.id === l.orgId ? "selected" : ""}>${esc(o.name)}</option>`,
        )
        .join(
          "",
        )}<option value="__new__" ${l.orgId === "__new__" ? "selected" : ""}>Create organization</option></select></div>`;
    }
    if (l.step === "signup") {
      return `<div class="login-input"><input id="login-orgname" autocomplete="organization" placeholder="Northwind Labs" value="${esc(l.orgName)}" /></div>`;
    }
    return `<div class="login-input"><input id="login-code" inputmode="numeric" autocomplete="one-time-code" placeholder="000000" maxlength="6" value="${esc(l.code)}" /></div>`;
  };
  return `<div class="login">
    <div class="login-left">
      <form class="login-card" id="login-form" autocomplete="on">
        <div class="login-brand"><span class="mark lg"></span>Quirna</div>
        <div class="login-headline">${esc(copy.headline)}</div>
        <div class="login-sub">${esc(copy.sub)}</div>
        ${l.step === "email" ? `<div id="google-btn" class="google-btn-slot"></div><div class="login-divider"><span>or</span></div>` : ""}
        <div class="login-form">
          ${field()}
          ${l.error ? `<div class="login-error">${esc(l.error)}</div>` : ""}
          <button class="login-cta" type="submit" ${store.busy ? "disabled" : ""}>${esc(copy.cta)}</button>
        </div>
        ${l.step === "signup" ? `<div class="login-legal">By creating an organization you agree to the <a href="https://quirna.com/terms" target="_blank" rel="noopener">Terms</a> and <a href="https://quirna.com/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</div>` : ""}
        ${l.step !== "email" ? `<button type="button" class="login-back" data-act="login-back">Use a different email</button>` : ""}
      </form>
    </div>
    <div class="login-right">
      <div class="pitch">Nothing sensitive runs until a person says yes.</div>
      <div class="sample">
        <div class="sample-top"><span class="d"></span><span class="t">Critical</span><span class="x">expires in 27m</span></div>
        <div class="sample-title">Withdraw 250,000 USDC</div>
        <div class="sample-sub">Treasury Agent · Treasury Vault</div>
        <div class="sample-sep"></div>
        <div class="sample-row"><span class="ring done">✓</span>Alice Nakamura signed on her iPhone</div>
        <div class="sample-row"><span class="ring"></span>Waiting on one more approver</div>
      </div>
      <div class="pitch-sub">You write the rules here. The decision is signed on someone's own device — and stays provable long after.</div>
    </div>
  </div>`;
}
