/* Signing in, signing out, and keeping the console's copy of the org
   fresh. The login state machine in `store.login` is driven from here; what
   it looks like is render-login.js. */

import { api } from "./api.js";
import { withBusy } from "./busy.js";
import { KEYS } from "./config.js";
import { initGoogleSignIn } from "./google.js";
import { renderAll, renderContent } from "./render.js";
import { renderSidebar } from "./render-sidebar.js";
import { applyTheme, store } from "./store.js";
import { flash } from "./toast.js";

let pollTimer = 0;

export async function loadOverview() {
  store.overview = await api("/v1/dashboard/overview");
}

export function startPolling() {
  window.clearInterval(pollTimer);
  pollTimer = window.setInterval(async () => {
    if (document.hidden || store.modal || store.confirm) return;
    try {
      await loadOverview();
      renderContent();
      renderSidebar();
    } catch {
      /* transient */
    }
  }, 10_000);
}

export function signOutLocal() {
  window.clearInterval(pollTimer);
  localStorage.removeItem(KEYS.token);
  localStorage.removeItem(KEYS.org);
  store.token = "";
  store.overview = null;
  store.modal = null;
  store.confirm = null;
  store.acctOpen = false;
  store.area = "policies";
  store.query = "";
  store.login = {
    ...store.login,
    step: "email",
    method: "otp",
    orgs: [],
    orgId: "",
    orgName: "",
    code: "",
    credential: "",
    error: "",
    sent: false,
  };
  renderAll();
}

export async function boot() {
  applyTheme();
  initGoogleSignIn(handleGoogleCredential);
  // Before the session check: the confirmation link is usually opened in
  // whatever browser the email was read in, which has no session at all.
  deletionReturn();
  if (!store.token) {
    renderAll();
    return;
  }
  try {
    await loadOverview();
    renderAll();
    startPolling();
  } catch {
    signOutLocal();
    return;
  }
  billingReturn();
}

/**
 * Back from the emailed confirmation link (ADR-0025). The API has already
 * done the work and redirected here; this only says which way it went. The
 * banner, which comes from the overview, is the durable version of it.
 */
function deletionReturn() {
  const params = new URLSearchParams(window.location.search);
  const result = params.get("deletion");
  if (!result) return;
  params.delete("deletion");
  params.delete("subject");
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  flash(
    result === "scheduled"
      ? "Deletion confirmed. Nothing is removed for 30 days, and you can cancel it here."
      : "That deletion link has expired or was already used.",
  );
}

/**
 * Back from Polar's checkout. The plan changes when Polar's webhook lands,
 * usually within seconds; polling shows it then, so this only says so.
 */
function billingReturn() {
  const params = new URLSearchParams(window.location.search);
  const result = params.get("billing");
  if (!result) return;
  params.delete("billing");
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  if (result === "success") flash("Payment received. Team turns on as soon as Polar confirms it.");
}

/**
 * Finishes either login method: stores the session, loads the console, and
 * surfaces the one-time signing key a fresh signup mints.
 */
export async function finishLogin(session, { email, orgId } = {}) {
  store.token = session.token;
  localStorage.setItem(KEYS.token, session.token);
  const resolvedEmail = email ?? session.user?.email;
  if (resolvedEmail) {
    localStorage.setItem(KEYS.email, resolvedEmail);
    store.email = resolvedEmail;
  }
  if (orgId) localStorage.setItem(KEYS.org, orgId);
  await loadOverview();
  startPolling();
  if (session.api_key) {
    store.secret = {
      title: "Your first signing key",
      body: "This key lets a system create approval requests. It is shown once — store it now, or register a system later from Users → Systems.",
      token: session.api_key,
    };
  }
}

/** Decodes a Google ID token's payload without verifying it — display only, purely to fill in the email shown on the org/signup steps; the server verifies the real thing. */
export function decodeGoogleEmail(credential) {
  try {
    const payload = JSON.parse(
      atob(credential.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
    );
    return typeof payload.email === "string" ? payload.email : "";
  } catch {
    return "";
  }
}

/** Continues the Google flow with whatever disambiguates the account (org_id / org_name), mirroring /v1/auth/otp/request + /v1/auth/otp in one round trip. */
export async function googleContinue(extra = {}) {
  const l = store.login;
  const body = { credential: l.credential, ...extra };
  const result = await api("/v1/auth/google", { method: "POST", body: JSON.stringify(body) });
  if (result.token) {
    await finishLogin(result, { email: l.email, orgId: extra.org_id });
    return;
  }
  if (result.orgs?.length) {
    l.orgs = result.orgs;
    l.orgId = result.orgs[0].id;
    l.step = "org";
    return;
  }
  if (result.can_signup) {
    l.step = "signup";
    return;
  }
  throw new Error("Google sign-in failed");
}

/** GIS calls this once the user picks an account; drives the same store.login state machine the OTP form uses. */
export async function handleGoogleCredential(credential) {
  const l = store.login;
  l.credential = credential;
  l.method = "google";
  l.error = "";
  l.email = decodeGoogleEmail(credential) || l.email;
  await withBusy(async () => {
    try {
      await googleContinue();
    } catch (err) {
      l.error = err instanceof Error ? err.message : "Google sign-in failed";
    }
  });
  renderAll();
}

export async function loginSubmit() {
  const l = store.login;
  l.error = "";

  if (l.method === "google") {
    if (l.step === "org") {
      l.orgId = document.getElementById("login-org")?.value ?? l.orgId;
      if (l.orgId === "__new__") {
        l.step = "signup";
        return;
      }
      await googleContinue({ org_id: l.orgId });
      return;
    }
    if (l.step === "signup") {
      l.orgName = (document.getElementById("login-orgname")?.value ?? "").trim();
      if (!l.orgName) throw new Error("Enter an organization name");
      await googleContinue({ org_name: l.orgName });
      return;
    }
    return;
  }

  const email = (document.getElementById("login-email")?.value ?? l.email).trim().toLowerCase();
  l.email = email;
  if (!email) throw new Error("Enter your email");

  if (l.step === "org") {
    l.orgId = document.getElementById("login-org")?.value ?? l.orgId;
    if (l.orgId === "__new__") {
      l.step = "signup";
      return;
    }
  }
  if (l.step === "signup") {
    l.orgName = (document.getElementById("login-orgname")?.value ?? "").trim();
    if (!l.orgName) throw new Error("Enter an organization name");
  }
  if (l.step === "code") {
    l.code = (document.getElementById("login-code")?.value ?? "").trim();
    if (!l.code) throw new Error("Enter the code");
    const body = { email, code: l.code };
    if (l.orgId && l.orgId !== "__new__") body.org_id = l.orgId;
    const session = await api("/v1/auth/otp", { method: "POST", body: JSON.stringify(body) });
    await finishLogin(session, { email, orgId: body.org_id });
    return;
  }

  const body = { email };
  if (l.step === "org" && l.orgId) body.org_id = l.orgId;
  if (l.step === "signup") body.org_name = l.orgName;
  const result = await api("/v1/auth/otp/request", { method: "POST", body: JSON.stringify(body) });

  if (l.step === "email" && result.orgs?.length > 1) {
    l.orgs = result.orgs;
    l.orgId =
      localStorage.getItem(KEYS.org) &&
      result.orgs.some((o) => o.id === localStorage.getItem(KEYS.org))
        ? localStorage.getItem(KEYS.org)
        : result.orgs[0].id;
    l.step = "org";
    return;
  }
  if (l.step === "email" && result.orgs?.length === 1) {
    l.orgs = result.orgs;
    l.orgId = result.orgs[0].id;
    l.step = "org";
    await loginSubmit();
    return;
  }
  if (result.can_signup && l.step !== "signup") {
    l.step = "signup";
    return;
  }
  l.step = "code";
  l.code = "";
}
