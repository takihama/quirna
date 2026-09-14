/* Quirna console. Implements the Claude Design canvas
   "Quirna Desktop.dc.html" against the real API. No build step: state +
   render functions, event delegation on #root. See docs/adr/0002-desktop-console.md. */

// localStorage wins first so a manual override (devtools) still lets you
// point this dashboard at a different API during dev/testing; otherwise use
// what the server injected (see apps/dashboard/src/index.ts), falling back
// to local dev's default only if neither is set.
const API =
  localStorage.getItem("quirna_api_url") ?? window.QUIRNA_API_URL ?? "http://127.0.0.1:3000";

const GOOGLE_CLIENT_ID = window.QUIRNA_GOOGLE_CLIENT_ID ?? "";

const KEYS = {
  token: "quirna_dashboard_token",
  email: "quirna_dashboard_email",
  org: "quirna_dashboard_org",
  theme: "quirna_theme",
};

const ROLES = [
  ["approver", "Approver"],
  ["admin", "Admin"],
  ["policy_admin", "Policy admin"],
  ["auditor", "Auditor"],
  ["viewer", "Viewer"],
];
const TIERS = [
  ["routine", "Routine"],
  ["elevated", "Elevated"],
  ["critical", "Critical"],
];
const OPS = [
  ["always", "always"],
  ["gt", ">"],
  ["gte", "≥"],
  ["is", "is"],
  ["in", "in"],
];
const EXPIRIES = [
  [1800, "30 min"],
  [2700, "45 min"],
  [7200, "2 h"],
  [86400, "24 h"],
  [0, "No expiry"],
];
const SETTING_EXPIRIES = [
  [1800, "30 min"],
  [2700, "45 min"],
  [7200, "2 h"],
  [0, "No expiry"],
];
const ESCALATIONS = [
  ["nothing", "Nothing"],
  ["group_owner", "Group owner"],
  ["security_channel", "Security channel"],
];
const THEMES = [
  ["system", "Match system"],
  ["light", "Light"],
  ["dark", "Dark"],
];

const root = document.getElementById("root");

const store = {
  token: localStorage.getItem(KEYS.token) ?? "",
  email: localStorage.getItem(KEYS.email) ?? "",
  theme: localStorage.getItem(KEYS.theme) ?? "system",
  overview: null,
  area: "policies",
  tab: "People",
  query: "",
  modal: null, // { kind, editId }
  form: {},
  openField: null,
  pickerQuery: "",
  rowMenu: null,
  acctOpen: false,
  confirm: null, // { title, body, cta, danger, go }
  secret: null, // { title, token }
  toast: null,
  busy: false,
  exportRange: defaultExportRange(),
  exporting: false,
  login: {
    step: "email",
    method: "otp",
    email: localStorage.getItem(KEYS.email) ?? "",
    orgs: [],
    orgId: "",
    orgName: "",
    code: "",
    credential: "",
    error: "",
    sent: false,
  },
};

let toastTimer = 0;
let pollTimer = 0;

/* ------------------------------------------------------------ utils */

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function attr(value) {
  return esc(JSON.stringify(value ?? null));
}

async function api(path, init = {}) {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(store.token ? { authorization: `Bearer ${store.token}` } : {}),
      ...init.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data;
}

function flash(text, kind = "") {
  store.toast = { text, kind };
  renderToast();
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    store.toast = null;
    renderToast();
  }, 2600);
}

function applyTheme() {
  const dark =
    store.theme === "dark" ||
    (store.theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  localStorage.setItem(KEYS.theme, store.theme);
}

window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

function initials(name) {
  return String(name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

function tagOf(name) {
  return String(name ?? "")
    .replace(/[^a-z0-9]/gi, "")
    .slice(0, 3)
    .toUpperCase();
}

function slug(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function label(list, value, fallback = "") {
  return list.find(([v]) => v === value)?.[1] ?? fallback;
}

function tierClass(tier) {
  return tier === "critical" ? "c-crit" : tier === "elevated" ? "c-warn" : "c-ok";
}

function expiryLabel(seconds) {
  const known = label(EXPIRIES, Number(seconds), "");
  if (known) return known;
  if (!seconds) return "No expiry";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  if (hours < 24) return Number.isInteger(hours) ? `${hours} h` : `${hours.toFixed(1)} h`;
  return `${Math.round(hours / 24)} d`;
}

function expiryOptions(current) {
  const list = EXPIRIES.map(([v, l]) => [v, l]);
  if (current !== undefined && !list.some(([v]) => v === Number(current))) {
    list.splice(list.length - 1, 0, [Number(current), expiryLabel(current)]);
  }
  return list;
}

function when(iso) {
  if (!iso) return "Never";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  const date = new Date(ms);
  const now = new Date();
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  if (sameDay(date, now)) {
    return `Today ${date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function humanKind(kind) {
  const last =
    String(kind ?? "")
      .split(".")
      .pop() ?? "";
  return last.replace(/_/g, " ");
}

function envPhrase(env) {
  return env ? env.toLowerCase() : "any environment";
}

function triggerText(policy) {
  const c = policy.condition ?? { op: "always" };
  if (c.op === "always") return `Any ${humanKind(policy.kind)} in ${envPhrase(policy.environment)}`;
  return `${c.subject || "any parameter"} ${label(OPS, c.op, c.op)} ${c.value || "…"} in ${envPhrase(policy.environment)}`;
}

function ruleText(paths, groupName) {
  const live = (paths ?? []).filter((p) => p.length);
  if (!live.length) return "nobody yet";
  return live
    .map((path) => path.map((line) => `${line.n} of ${groupName(line.group_id)}`).join(" and "))
    .join(", or ");
}

function groupNameOf(groupId) {
  return (store.overview?.groups ?? []).find((g) => g.id === groupId)?.name ?? "—";
}

function environments() {
  return store.overview?.settings?.environments ?? ["Production", "Staging", "Sandbox"];
}

function isAdmin() {
  return Boolean(store.overview?.permissions?.admin);
}

function isPolicyAdmin() {
  return Boolean(store.overview?.permissions?.policyAdmin);
}

function canWrite(area, _tab) {
  if (area === "policies" || area === "groups") return isPolicyAdmin();
  if (area === "users") return isAdmin();
  return isAdmin();
}

/* ------------------------------------------------------------ data */

async function loadOverview() {
  store.overview = await api("/v1/dashboard/overview");
}

function startPolling() {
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

function signOutLocal() {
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

async function boot() {
  applyTheme();
  initGoogleSignIn();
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
  }
}

/* ------------------------------------------------------------ login */

function loginCopy() {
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

function renderLogin() {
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

/**
 * Finishes either login method: stores the session, loads the console, and
 * surfaces the one-time signing key a fresh signup mints.
 */
async function finishLogin(session, { email, orgId } = {}) {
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
function decodeGoogleEmail(credential) {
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
async function googleContinue(extra = {}) {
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
async function handleGoogleCredential(credential) {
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

function initGoogleSignIn() {
  if (!GOOGLE_CLIENT_ID || !window.google?.accounts?.id) return;
  window.google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: (response) => void handleGoogleCredential(response.credential),
  });
}

function renderGoogleButton() {
  if (!GOOGLE_CLIENT_ID || !window.google?.accounts?.id) return;
  const el = document.getElementById("google-btn");
  if (!el) return;
  el.innerHTML = "";
  window.google.accounts.id.renderButton(el, {
    theme: document.documentElement.dataset.theme === "dark" ? "filled_black" : "outline",
    size: "large",
    text: "continue_with",
    width: 356,
  });
}

async function loginSubmit() {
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

/* ------------------------------------------------------- sidebar */

function renderSidebar() {
  const el = document.getElementById("side");
  if (el) el.outerHTML = sidebarHtml();
}

function sidebarHtml() {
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

/* ---------------------------------------------------------- header */

function pageMeta() {
  const people = store.tab === "People";
  switch (store.area) {
    case "policies":
      return {
        title: "Policies",
        sub: "Rules that decide when an action needs human approval, and who can give it.",
        cta: "New policy",
        searchHint: "Search policies",
        tools: true,
      };
    case "groups":
      return {
        title: "Groups",
        sub: "Sets of people that policies resolve to when a request arrives.",
        cta: "New group",
        searchHint: "Search groups",
        tools: true,
      };
    case "users":
      return {
        title: "Users",
        sub: "People who approve, and the systems allowed to ask them.",
        cta: people ? "Invite person" : "Register system",
        searchHint: people ? "Search people" : "Search systems",
        tools: true,
      };
    default:
      return {
        title: "Settings",
        sub: "Organization-wide configuration. Every change is written to the audit log.",
        cta: "",
        tools: false,
      };
  }
}

function headerHtml() {
  const meta = pageMeta();
  const showCta = Boolean(meta.cta) && canWrite(store.area, store.tab);
  const tabs = store.area === "users" ? ["People", "Systems"] : [];
  const notice = store.overview?.planNotice;
  return `<div class="head" id="head">
    ${notice ? `<div class="plan-notice" role="status"><span class="dot"></span><span>${esc(notice.message)}</span></div>` : ""}
    <div class="head-row">
      <div><div class="title">${esc(meta.title)}</div><div class="sub">${esc(meta.sub)}</div></div>
      ${showCta ? `<button type="button" class="btn-solid" data-act="cta">${esc(meta.cta)}</button>` : ""}
    </div>
    ${
      meta.tools
        ? `<div class="tools">
            ${tabs.length ? `<div class="seg">${tabs.map((t) => `<button type="button" class="${store.tab === t ? "is-active" : ""}" data-act="tab" data-arg="${t}">${t}</button>`).join("")}</div>` : ""}
            <label class="search"><input id="query" placeholder="${esc(meta.searchHint)}" value="${esc(store.query)}" /></label>
            <div class="count" id="count"></div>
          </div>`
        : ""
    }
  </div>`;
}

/* ---------------------------------------------------------- tables */

function rowsFor() {
  const o = store.overview ?? {};
  const q = store.query.trim().toLowerCase();
  const hit = (...parts) => !q || parts.join(" ").toLowerCase().includes(q);
  if (store.area === "policies") {
    const all = o.kindPolicies ?? [];
    const list = all.filter((p) =>
      hit(
        p.name,
        p.kind,
        p.environment,
        p.paths
          .flat()
          .map((l) => l.group_name)
          .join(" "),
      ),
    );
    return {
      list,
      count: `${list.length} of ${all.length} policies`,
      empty: `No policies match “${store.query}”`,
      none: "No policies yet. Create one to decide who approves what.",
    };
  }
  if (store.area === "groups") {
    const all = o.groups ?? [];
    const list = all.filter((g) => hit(g.name, g.purpose));
    return {
      list,
      count: `${list.length} of ${all.length} groups`,
      empty: `No groups match “${store.query}”`,
      none: "No groups yet.",
    };
  }
  if (store.tab === "People") {
    const all = o.users ?? [];
    const list = all.filter((u) => hit(u.name, u.email, label(ROLES, u.role)));
    return {
      list,
      count: `${list.length} of ${all.length} people`,
      empty: `No people match “${store.query}”`,
      none: "No people yet.",
    };
  }
  const all = o.systems ?? [];
  const list = all.filter((s) => hit(s.name, s.identifier, s.environment));
  return {
    list,
    count: `${list.length} of ${all.length} systems`,
    empty: `No systems match “${store.query}”`,
    none: isAdmin()
      ? "No systems yet. Register one to get a signing key."
      : "Only org admins can see systems.",
  };
}

function col(label, w, extra = "") {
  const style = w === "auto" ? `flex:1;min-width:${extra || "0"}` : `width:${w};flex:none`;
  return { label, style };
}

function tableHtml() {
  const { list, count, empty, none } = rowsFor();
  const countEl = document.getElementById("count");
  if (countEl) countEl.textContent = count;
  let cols = [];
  let rows = [];
  const writable = canWrite(store.area, store.tab);

  if (store.area === "policies") {
    cols = [
      col("Policy", "196px"),
      col("Tier", "92px"),
      col("Triggers when", "auto", "190px"),
      col("Requires", "300px"),
      col("Expires", "78px"),
      col("", "44px"),
    ];
    rows = list.map((p, i) => {
      const combos = p.paths
        .filter((path) => path.length)
        .map(
          (path, pi) =>
            `<div class="req-line"><div class="req-prefix">${pi === 0 ? "" : "or"}</div>${path
              .map(
                (l, li) =>
                  `${li ? `<span class="req-plus">+</span>` : ""}<span class="req-part"><b>${esc(String(l.n))}</b><span>${esc(l.group_name)}</span></span>`,
              )
              .join("")}</div>`,
        )
        .join("");
      return {
        id: p.id,
        cells: [
          `<div class="name">${esc(p.name)}</div><div class="name-sub">${esc(p.kind)}</div>`,
          `<div class="dot-cell ${tierClass(p.tier)}"><span class="dot"></span><span>${esc(label(TIERS, p.tier))}</span></div>`,
          `<div class="text">${esc(triggerText(p))}</div>`,
          `<div class="req">${combos}</div>`,
          `<div class="text">${esc(expiryLabel(p.timeout_seconds))}</div>`,
          actionsHtml(
            p.id,
            writable,
            [
              ["Edit policy", "edit"],
              ["Delete policy", "delete", true],
            ],
            i,
            list.length,
          ),
        ],
      };
    });
  } else if (store.area === "groups") {
    cols = [
      col("Group", "270px"),
      col("Purpose", "auto"),
      col("Members", "110px"),
      col("", "44px"),
    ];
    rows = list.map((g, i) => ({
      id: g.id,
      cells: [
        `<div class="name-cell"><span class="tag">${esc(tagOf(g.name))}</span><div style="min-width:0"><div class="name">${esc(g.name)}</div><div class="name-sub">${esc(slug(g.name))}</div></div></div>`,
        `<div class="text">${esc(g.purpose || "—")}</div>`,
        `<div class="mono-cell right">${esc(`${g.member_count} member${g.member_count === 1 ? "" : "s"}`)}</div>`,
        actionsHtml(
          g.id,
          writable,
          [
            ["Edit group", "edit"],
            ["Delete group", "delete", true],
          ],
          i,
          list.length,
        ),
      ],
    }));
    cols[2].style += ";text-align:right";
  } else if (store.tab === "People") {
    cols = [
      col("Person", "230px"),
      col("Role", "150px"),
      col("Groups", "auto"),
      col("Approval device", "200px"),
      col("Last decision", "104px"),
      col("", "44px"),
    ];
    cols[4].style += ";text-align:right";
    rows = list.map((u, i) => {
      const chips = u.groups?.length
        ? u.groups.map((g) => `<span class="chip">${esc(g.name)}</span>`).join("")
        : `<span class="chip">No groups</span>`;
      const dev = u.device ?? { label: "—", state: "missing" };
      const devClass =
        dev.state === "enrolled" ? "c-body" : dev.state === "missing" ? "c-warn" : "c-muted";
      const last = u.can_approve ? when(u.last_decision_at) : "—";
      return {
        id: u.id,
        cells: [
          `<div class="name-cell"><span class="tag round">${esc(initials(u.name || u.email))}</span><div style="min-width:0"><div class="name">${esc(u.name || u.email)}</div><div class="name-sub">${esc(u.email)}</div></div></div>`,
          `<div class="text">${esc(label(ROLES, u.role, u.role))}</div>`,
          `<div class="chips">${chips}</div>`,
          `<div class="dot-cell ${devClass}"><span class="dot"></span><span>${esc(dev.label)}</span></div>`,
          `<div class="mono-cell right">${esc(last)}</div>`,
          actionsHtml(
            u.id,
            writable,
            [
              ["Edit person", "edit"],
              ["Re-enroll device", "reenroll"],
              ["Delete person", "delete", true],
            ],
            i,
            list.length,
          ),
        ],
      };
    });
  } else {
    cols = [
      col("System", "236px"),
      col("Environment", "130px"),
      col("May request", "auto"),
      col("Credential", "170px"),
      col("Requests 30d", "104px"),
      col("", "44px"),
    ];
    cols[4].style += ";text-align:right";
    rows = list.map((s, i) => {
      const activeKeys = s.keys.filter((k) => k.status === "active");
      const firstPrefix = activeKeys[0]?.token_prefix ?? s.keys[0]?.token_prefix ?? "";
      const items = [["Edit system", "edit"]];
      if (s.can_rotate) items.push(["Rotate signing key", "rotate"]);
      items.push(["Delete system", "delete", true]);
      return {
        id: s.id,
        cells: [
          `<div class="name-cell"><span class="tag">${esc(initials(s.name) || tagOf(s.name))}</span><div style="min-width:0"><div class="name">${esc(s.name)}</div><div class="name-sub">${esc(s.identifier || firstPrefix)}</div></div></div>`,
          `<div class="text">${esc(s.environment || "All")}</div>`,
          `<div class="chips">${s.kinds.length ? s.kinds.map((k) => `<span class="chip">${esc(k)}</span>`).join("") : `<span class="chip">Any action</span>`}</div>`,
          `<div class="key-stack">${s.keys
            .map((k) => {
              const status =
                k.status === "deprecated" ? "deprecated" : k.rotate_soon ? "rotate soon" : "active";
              const tone =
                k.status === "deprecated" ? "c-muted" : k.rotate_soon ? "c-warn" : "c-body";
              let action = "";
              if (writable && k.status === "active" && activeKeys.length > 1) {
                action = `<button type="button" class="key-action" data-act="key-deprecate" data-arg="${esc(s.id)}:${esc(k.id)}">Deprecate</button>`;
              } else if (writable && k.status === "deprecated") {
                action = `<button type="button" class="key-action" data-act="key-delete" data-arg="${esc(s.id)}:${esc(k.id)}">Delete</button>`;
              }
              return `<div class="dot-cell ${tone}"><span class="dot"></span><span class="dot-label">${esc(k.token_prefix)} · ${status}</span>${action}</div>`;
            })
            .join("")}</div>`,
          `<div class="mono-cell right">${esc(String(s.requests_30d))}</div>`,
          actionsHtml(s.id, writable, items, i, list.length),
        ],
      };
    });
  }

  if (!rows.length) {
    return `<div class="table"><div class="thead">${cols.map((c) => `<div class="th" style="${c.style}">${esc(c.label)}</div>`).join("")}</div></div>
      <div class="empty">${esc(store.query ? empty : none)}</div>`;
  }
  return `<div class="table">
    <div class="thead">${cols.map((c) => `<div class="th" style="${c.style}">${esc(c.label)}</div>`).join("")}</div>
    ${rows
      .map(
        (r) =>
          `<div class="tr ${store.rowMenu === r.id ? "is-open" : ""}" data-act="row" data-arg="${esc(r.id)}">${r.cells
            .map((cell, i) => `<div class="td" style="${cols[i].style}">${cell}</div>`)
            .join("")}</div>`,
      )
      .join("")}
  </div>`;
}

function actionsHtml(id, writable, items, idx, total) {
  if (!writable) return "";
  const open = store.rowMenu === id;
  const up = total > 3 && idx >= total - 2;
  return `<div class="actions">
    <button type="button" class="more" data-act="menu" data-arg="${esc(id)}" aria-label="Actions"><i></i><i></i><i></i></button>
    ${
      open
        ? `<div class="scrim" data-act="menu-close"></div>
           <div class="row-menu ${up ? "up" : ""}">${items
             .map(
               ([text, act, danger]) =>
                 `<button type="button" class="menu-item ${danger ? "danger" : ""}" data-act="row-${act}" data-arg="${esc(id)}">${esc(text)}</button>`,
             )
             .join("")}</div>`
        : ""
    }
  </div>`;
}

/* -------------------------------------------------------- settings */

function settingsHtml() {
  const o = store.overview ?? {};
  const s = o.settings ?? {};
  const admin = isAdmin();
  const toggle = (key) =>
    `<button type="button" class="toggle ${s[key] ? "on" : ""}" data-act="setting-toggle" data-arg="${key}" ${admin ? "" : "disabled"}><i></i></button>`;
  const choice = (key, list, current, act = "setting-choice") =>
    `<div class="choices">${list
      .map(
        ([v, l]) =>
          `<button type="button" class="choice ${String(current) === String(v) ? "is-active" : ""}" data-act="${act}" data-arg="${attr({ key, value: v })}" ${admin || act === "theme" ? "" : "disabled"}>${esc(l)}</button>`,
      )
      .join("")}</div>`;
  const value = (text, copy) =>
    `<div class="svalue">${esc(text)}${copy ? `<button type="button" class="copy" data-act="copy" data-arg="${esc(copy)}">Copy</button>` : ""}</div>`;
  const row = (l, n, control) =>
    `<div class="srow"><div class="srow-text"><div class="l">${esc(l)}</div><div class="n">${esc(n)}</div></div>${control}</div>`;
  const group = (l, d, rows) =>
    `<div class="sgroup"><div class="sgroup-label"><div class="l">${esc(l)}</div><div class="d">${esc(d)}</div></div><div class="scard">${rows.join("")}</div></div>`;

  return `<div class="settings">
    ${group("Organization", "How your org identifies itself to approvers.", [
      row(
        "Name",
        "Shown on approval requests and on approvers’ devices.",
        value(o.org?.name ?? ""),
      ),
      row(
        "Organization ID",
        "Systems pass this as QUIRNA_ORG_ID next to their signing key.",
        value(o.org?.id ?? "", o.org?.id ?? ""),
      ),
      row(
        "Environments",
        "Requests are tagged with the environment they affect.",
        value((s.environments ?? []).map((e) => e.toLowerCase()).join(" · ")),
      ),
      row(
        "Single sign-on only",
        "People can only reach Quirna through your identity provider.",
        toggle("sso_only"),
      ),
    ])}
    ${slackGroup(group, row, value)}
    ${group("Approval defaults", "Fallbacks for policies that don’t say otherwise.", [
      row(
        "Default expiry",
        "Applied to new policies that don’t set their own window.",
        choice("default_expiry_seconds", SETTING_EXPIRIES, s.default_expiry_seconds),
      ),
      row(
        "When nobody responds",
        "What happens once a request passes half of its window.",
        choice("escalation", ESCALATIONS, s.escalation),
      ),
      row(
        "Remind outstanding approvers",
        "One reminder at half of the expiry window.",
        toggle("remind_half"),
      ),
    ])}
    ${group("Devices and notifications", "What a device must prove, and when people get reached.", [
      row(
        "Require attested devices",
        "Only hardware-backed, biometric-enrolled devices may sign approvals.",
        toggle("require_attested"),
      ),
      row(
        "Critical requests ignore quiet hours",
        "Critical-tier requests always notify, even at night.",
        toggle("critical_ignore_quiet"),
      ),
    ])}
    ${exportGroupHtml(group, row)}
    ${group("Appearance", "Your account on this console.", [
      row(
        "Theme",
        "Applies to your account on this console only.",
        choice("theme", THEMES, store.theme, "theme"),
      ),
    ])}
  </div>`;
}

/**
 * Connecting a Slack workspace, from the Console (ADR-0015). The API sends
 * `slack: null` to anyone who is not an admin, so this renders nothing for
 * them. Quirna issues the install link, which is why there is no plain
 * "Add to Slack" button here: the link carries this org in its OAuth state.
 */
const SLACK_MARK = `<svg class="slack-mark" viewBox="0 0 122 122" aria-hidden="true" focusable="false">
  <path fill="#E01E5A" d="M25.8 77c0 7.1-5.8 12.9-12.9 12.9S0 84.1 0 77s5.8-12.9 12.9-12.9h12.9V77zm6.5 0c0-7.1 5.8-12.9 12.9-12.9S58.1 69.9 58.1 77v32.3c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V77z"/>
  <path fill="#36C5F0" d="M45.2 25.8c-7.1 0-12.9-5.8-12.9-12.9S38.1 0 45.2 0s12.9 5.8 12.9 12.9v12.9H45.2zm0 6.5c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H12.9C5.8 58.1 0 52.3 0 45.2s5.8-12.9 12.9-12.9h32.3z"/>
  <path fill="#2EB67D" d="M96.3 45.2c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9-5.8 12.9-12.9 12.9H96.3V45.2zm-6.4 0c0 7.1-5.8 12.9-12.9 12.9S64.1 52.3 64.1 45.2V12.9C64.1 5.8 69.9 0 77 0s12.9 5.8 12.9 12.9v32.3z"/>
  <path fill="#ECB22E" d="M77 96.3c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9-12.9-5.8-12.9-12.9V96.3H77zm0-6.4c-7.1 0-12.9-5.8-12.9-12.9s5.8-12.9 12.9-12.9h32.3c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H77z"/>
</svg>`;

function slackGroup(group, row, value) {
  const slack = store.overview?.slack;
  if (!slack) return "";
  const connect = (l, disabled) =>
    `<button type="button" class="saction" data-act="slack-connect" ${disabled ? "disabled" : ""}>${SLACK_MARK}${esc(l)}</button>`;
  const disconnect = (ws) =>
    `<button type="button" class="saction is-quiet" data-act="slack-disconnect" data-arg="${attr({ team_id: ws.team_id, team_name: ws.team_name })}">Disconnect</button>`;
  const rows = slack.workspaces.map((ws) =>
    row(
      ws.team_name || ws.team_id,
      ws.can_post
        ? `Connected ${when(ws.connected_at)} · requests with nothing to infer from come in as ${ws.default_kind}.`
        : `Connected ${when(ws.connected_at)} without a bot token, so Quirna can’t post or update messages. Connect it again to repair it.`,
      `<div class="srow-actions">${value(ws.team_id)}${disconnect(ws)}</div>`,
    ),
  );
  if (!slack.configured) {
    rows.push(
      row(
        "Connect a workspace",
        "This Quirna instance has no Slack app credentials configured.",
        connect("Connect Slack", true),
      ),
    );
  } else if (slack.workspaces.length) {
    rows.push(
      row(
        "Connect another workspace",
        "Each workspace is installed through a link Quirna issues for this organization.",
        connect("Connect Slack", false),
      ),
    );
  } else {
    rows.push(
      row(
        "Connect a workspace",
        "Opens Slack to install Quirna. Afterwards /quirna and @quirna create requests from any channel.",
        connect("Connect Slack", false),
      ),
    );
  }
  return group("Slack", "Where people ask for approval.", rows);
}

/** Last 30 days, as the date inputs want them. `to` is inclusive in the UI. */
function defaultExportRange() {
  const day = (d) => d.toISOString().slice(0, 10);
  const now = new Date();
  return { from: day(new Date(now.getTime() - 29 * 86400000)), to: day(now) };
}

/**
 * Evidence export (ADR-0017). Admins and auditors only, like the API. Every
 * plan downloads the record; only plans with `signed_export` get signatures,
 * and the copy says which one this org gets rather than hiding the button.
 */
function exportGroupHtml(group, row) {
  const o = store.overview ?? {};
  const role = o.me?.role;
  if (role !== "admin" && role !== "auditor") return "";
  const signed = Boolean(o.plan?.limits?.signed_export);
  const range = store.exportRange;
  const busy = store.exporting ? "disabled" : "";
  const dates = `<div class="export-dates">
      <input type="date" class="export-date" data-export="from" value="${esc(range.from)}" max="${esc(range.to)}" aria-label="From" />
      <span>to</span>
      <input type="date" class="export-date" data-export="to" value="${esc(range.to)}" min="${esc(range.from)}" aria-label="To" />
    </div>`;
  const download = (format, label) =>
    `<button type="button" class="btn-solid" data-act="export" data-arg="${format}" ${busy}>${esc(label)}</button>`;
  return group(
    "Evidence export",
    "Every approval, decision and audit event in a range — up to 366 days per file.",
    [
      row("Range", "Requests created in these days, inclusive.", dates),
      row(
        signed ? "Signed evidence (JSON Lines)" : "Evidence (JSON Lines, unsigned)",
        signed
          ? "Signed with Quirna’s platform key. Anyone can check it against the public JWKS with verifyExport from @quirna/sdk."
          : "The full record, without signatures. Signed, third-party-verifiable exports are included in Team.",
        download("jsonl", "Download"),
      ),
      row(
        "Spreadsheet (CSV)",
        "One row per request, for reading. Not evidence: a CSV can be edited without a trace.",
        download("csv", "Download"),
      ),
    ],
  );
}

/* ----------------------------------------------------------- modal */

function openModal(kind, editId = null) {
  const o = store.overview ?? {};
  store.openField = null;
  store.pickerQuery = "";
  store.rowMenu = null;
  store.modal = { kind, editId };
  if (kind === "invite") {
    const u = editId ? (o.users ?? []).find((x) => x.id === editId) : null;
    store.form = {
      name: u?.name ?? "",
      email: u?.email ?? "",
      role: u?.role ?? "approver",
      groups: u?.group_ids?.slice() ?? [],
    };
  } else if (kind === "system") {
    const s = editId ? (o.systems ?? []).find((x) => x.id === editId) : null;
    store.form = {
      name: s?.name ?? "",
      identifier: s?.identifier ?? "",
      environment: s?.environment ?? environments()[0] ?? "",
      kinds: s?.kinds?.slice() ?? [],
    };
  } else if (kind === "group") {
    const g = editId ? (o.groups ?? []).find((x) => x.id === editId) : null;
    store.form = { name: g?.name ?? "", purpose: g?.purpose ?? "" };
  } else {
    const p = editId ? (o.kindPolicies ?? []).find((x) => x.id === editId) : null;
    const firstGroup = (o.groups ?? [])[0]?.id;
    store.form = {
      name: p?.name ?? "",
      kind: p?.kind ?? "",
      tier: p?.tier ?? "elevated",
      environment: p ? p.environment : (environments()[0] ?? ""),
      subject: p?.condition?.subject ?? "",
      op: p?.condition?.op ?? "always",
      value: p?.condition?.value ?? "",
      timeout: p ? p.timeout_seconds : (o.settings?.default_expiry_seconds ?? 2700),
      paths: p
        ? p.paths.map((path) => path.map((l) => ({ group_id: l.group_id, n: l.n })))
        : firstGroup
          ? [[{ group_id: firstGroup, n: 1 }]]
          : [[]],
    };
  }
  renderModal();
}

function closeModal() {
  store.modal = null;
  store.openField = null;
  store.pickerQuery = "";
  renderModal();
}

function fieldLabel(l, hint = "") {
  return `<div class="field-label"><div class="l">${esc(l)}</div>${hint ? `<div class="h">${esc(hint)}</div>` : ""}</div>`;
}

function inputField(key, l, placeholder, opts = {}) {
  const f = store.form;
  return `<div>${fieldLabel(l, opts.hint)}<div class="input"><input data-bind="${key}" class="${opts.mono ? "mono" : ""}" placeholder="${esc(placeholder)}" value="${esc(f[key] ?? "")}" ${opts.disabled ? "disabled" : ""} /></div></div>`;
}

function selectField(key, l, options, opts = {}) {
  const f = store.form;
  const open = store.openField === key;
  const current = options.find(([v]) => String(v) === String(f[key]));
  const dot = opts.tinted
    ? `<span class="dot ${tierClass(f[key])}" style="background:currentColor"></span>`
    : "";
  return `<div>${fieldLabel(l, opts.hint)}
    <div class="select">
      <button type="button" class="select-btn ${open ? "is-open" : ""}" data-act="field-open" data-arg="${esc(key)}">${dot}<span class="v">${esc(current?.[1] ?? String(f[key] ?? ""))}</span><span class="c">▾</span></button>
      ${
        open
          ? `<div class="dropdown">${options
              .map(
                ([v, text, meta]) =>
                  `<button type="button" class="option ${String(v) === String(f[key]) ? "is-active" : ""}" data-act="field-pick" data-arg="${attr({ key, value: v })}">${opts.tinted ? `<span class="dot ${tierClass(v)}" style="background:currentColor"></span>` : ""}<span class="v">${esc(text)}</span>${meta ? `<span class="m">${esc(meta)}</span>` : ""}</button>`,
              )
              .join("")}</div>`
          : ""
      }
    </div></div>`;
}

function pickerField(key, l, options, addLabel, searchHint) {
  const chosen = store.form[key] ?? [];
  const open = store.openField === key;
  const q = store.pickerQuery.trim().toLowerCase();
  const results = options.filter((o) => !q || o.label.toLowerCase().includes(q));
  const nameOf = (v) => options.find((o) => o.value === v)?.label ?? v;
  return `<div>${fieldLabel(l)}
    <div class="picker">
      <div class="picker-chips">
        ${chosen.map((v) => `<button type="button" class="pchip" data-act="picker-toggle" data-arg="${attr({ key, value: v })}">${esc(nameOf(v))}<span>×</span></button>`).join("")}
        <button type="button" class="dashed" data-act="field-open" data-arg="${esc(key)}">${chosen.length ? "+ Add" : esc(addLabel)}</button>
      </div>
      ${
        open
          ? `<div class="picker-panel">
              <label class="picker-search"><input data-picker-search placeholder="${esc(searchHint)}" value="${esc(store.pickerQuery)}" /></label>
              <div class="picker-list">${pickerListHtml(key, results, chosen)}</div>
            </div>`
          : ""
      }
    </div></div>`;
}

function pickerListHtml(key, results, chosen) {
  if (!results.length) return `<div class="no-match">No matches</div>`;
  return results
    .map((o) => {
      const on = chosen.includes(o.value);
      return `<button type="button" class="option" data-act="picker-toggle" data-arg="${attr({ key, value: o.value })}"><span class="check ${on ? "on" : ""}">${on ? "✓" : ""}</span><span class="v">${esc(o.label)}</span><span class="m">${esc(o.meta ?? "")}</span></button>`;
    })
    .join("");
}

function groupOptions() {
  return (store.overview?.groups ?? []).map((g) => ({
    value: g.id,
    label: g.name,
    meta: `${g.member_count} member${g.member_count === 1 ? "" : "s"}`,
  }));
}

function kindOptions() {
  const kinds = [...new Set((store.overview?.kindPolicies ?? []).map((p) => p.kind))];
  return kinds.map((k) => ({
    value: k,
    label: k,
    meta: (store.overview?.kindPolicies ?? []).find((p) => p.kind === k)?.name ?? "",
  }));
}

function ruleField() {
  const f = store.form;
  return `<div>${fieldLabel("Require approval when")}
    <div class="rule">
      <div class="input"><input data-bind="subject" placeholder="parameter, e.g. amount or recipients" value="${esc(f.subject)}" /></div>
      <div class="ops">${OPS.map(([v, t]) => `<button type="button" class="${f.op === v ? "is-active" : ""}" data-act="op" data-arg="${v}">${esc(t)}</button>`).join("")}</div>
      <div class="input short"><input data-bind="value" placeholder="value" value="${esc(f.value)}" /></div>
    </div></div>`;
}

function quorumField() {
  const f = store.form;
  const opts = groupOptions();
  const q = store.pickerQuery.trim().toLowerCase();
  return `<div>${fieldLabel("Approvals required", "any one combination is enough to approve")}
    <div class="quorum">
      ${f.paths
        .map((path, pi) => {
          const open = store.openField === `path.${pi}`;
          const available = opts
            .filter((o) => !path.some((l) => l.group_id === o.value))
            .filter((o) => !q || o.label.toLowerCase().includes(q));
          return `<div class="path">
            <div class="path-head"><div class="path-label">${pi === 0 ? "If" : "Or if"}</div>${f.paths.length > 1 ? `<button type="button" class="path-remove" data-act="path-remove" data-arg="${pi}">Remove</button>` : ""}</div>
            <div class="path-lines">
              ${path
                .map(
                  (l, li) => `<div class="line">
                    <div class="joiner">${li === 0 ? "" : "and"}</div>
                    <div class="stepper"><button type="button" data-act="line-n" data-arg="${attr({ pi, li, d: -1 })}">−</button><b>${esc(String(l.n))}</b><button type="button" data-act="line-n" data-arg="${attr({ pi, li, d: 1 })}">+</button></div>
                    <div class="of">of</div>
                    <div class="line-group">${esc(groupNameOf(l.group_id))}</div>
                    <button type="button" class="line-x" data-act="line-remove" data-arg="${attr({ pi, li })}">×</button>
                  </div>`,
                )
                .join("")}
              <div class="path-add">
                <button type="button" class="dashed" data-act="field-open" data-arg="path.${pi}">+ And a group</button>
                ${
                  open
                    ? `<div class="picker-panel float">
                        <label class="picker-search"><input data-picker-search placeholder="Search groups" value="${esc(store.pickerQuery)}" /></label>
                        <div class="picker-list">${
                          available.length
                            ? available
                                .map(
                                  (o) =>
                                    `<button type="button" class="option" data-act="line-add" data-arg="${attr({ pi, group_id: o.value })}"><span class="v">${esc(o.label)}</span><span class="m">${esc(o.meta)}</span></button>`,
                                )
                                .join("")
                            : `<div class="no-match">No matches</div>`
                        }</div>
                      </div>`
                    : ""
                }
              </div>
            </div>
          </div>`;
        })
        .join("")}
      <button type="button" class="dashed" data-act="path-add">+ Or another combination</button>
    </div></div>`;
}

function policyPreview() {
  const f = store.form;
  const subj = f.subject || "any parameter";
  const cond = f.op === "always" ? "every time" : `${subj} ${label(OPS, f.op)} ${f.value || "…"}`;
  return `Approve ${f.kind || "this action"} in ${envPhrase(f.environment)} when ${cond} — requires ${ruleText(f.paths, groupNameOf)}, expiring after ${expiryLabel(f.timeout).toLowerCase()}.`;
}

function modalSpec() {
  const m = store.modal;
  const editing = Boolean(m.editId);
  if (m.kind === "invite") {
    return {
      width: "",
      title: editing ? "Edit person" : "Invite a person",
      fields: [
        inputField("name", "Full name", "Alice Nakamura"),
        inputField("email", "Work email", "alice@northwind.io", { mono: true, disabled: editing }),
        selectField("role", "Role", ROLES),
        pickerField("groups", "Groups", groupOptions(), "+ Add group", "Search groups"),
      ],
      note: editing ? "" : "Can approve once a device is enrolled.",
      submit: editing ? "Save person" : "Send invitation",
    };
  }
  if (m.kind === "system") {
    const envs = environments().map((e) => [e, e]);
    return {
      width: "",
      title: editing ? "Edit system" : "Register a system",
      fields: [
        inputField("name", "System name", "Treasury Agent"),
        inputField("identifier", "Identifier", "treasury-agent@northwind", { mono: true }),
        selectField("environment", "Environment", envs),
        pickerField("kinds", "May request", kindOptions(), "+ Any action", "Search actions"),
      ],
      note: editing ? "" : "One signing key, shown once.",
      submit: editing ? "Save system" : "Register system",
    };
  }
  if (m.kind === "group") {
    return {
      width: "w520",
      title: editing ? "Edit group" : "New group",
      fields: [
        inputField("name", "Group name", "Treasury Admins"),
        inputField("purpose", "Purpose", "Signs treasury movements"),
      ],
      note: "",
      submit: editing ? "Save group" : "Create group",
    };
  }
  const envs = [...environments().map((e) => [e, e]), ["", "All"]];
  return {
    width: "w640",
    title: editing ? "Edit policy" : "New policy",
    fields: [
      inputField("name", "Policy name", "Large Withdrawal"),
      inputField("kind", "Action", "treasury.withdraw", {
        mono: true,
        hint: "the exact operation this governs",
      }),
      selectField("tier", "Risk tier", TIERS, {
        tinted: true,
        hint: "how the request is presented on device",
      }),
      selectField("environment", "Environment", envs),
      ruleField(),
      selectField("timeout", "Expires after", expiryOptions(store.form.timeout)),
      quorumField(),
    ],
    preview: policyPreview(),
    note: "",
    submit: editing ? "Save policy" : "Create policy",
  };
}

function renderModal() {
  const host = document.getElementById("modal-host");
  if (!host) return;
  if (!store.modal) {
    host.innerHTML = "";
    return;
  }
  const spec = modalSpec();
  host.innerHTML = `<div class="overlay">
    <div class="overlay-bg" data-act="modal-close"></div>
    <div class="modal ${spec.width}">
      <div class="modal-head"><div class="modal-title">${esc(spec.title)}</div></div>
      <div class="modal-body" id="modal-body">
        ${spec.fields.join("")}
        ${spec.preview !== undefined ? `<div class="preview"><div class="l">Reads as</div><div class="t" id="preview">${esc(spec.preview)}</div></div>` : ""}
      </div>
      <div class="modal-foot">
        <div class="modal-note">${esc(spec.note)}</div>
        <button type="button" class="btn-ghost" data-act="modal-close">Cancel</button>
        <button type="button" class="btn-solid" data-act="modal-submit" ${store.busy ? "disabled" : ""}>${esc(spec.submit)}</button>
      </div>
    </div>
  </div>`;
  host.querySelector("[data-picker-search]")?.focus();
}

function refreshPreview() {
  const el = document.getElementById("preview");
  if (el && store.modal?.kind === "policy") el.textContent = policyPreview();
}

async function submitModal() {
  const m = store.modal;
  const f = store.form;
  const editing = Boolean(m.editId);
  if (m.kind === "invite") {
    if (!f.name.trim()) throw new Error("Enter a name");
    if (!editing && !f.email.trim()) throw new Error("Enter an email");
    if (editing) {
      await api(`/v1/dashboard/users/${m.editId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: f.name.trim(), role: f.role, group_ids: f.groups }),
      });
    } else {
      await api("/v1/dashboard/invites", {
        method: "POST",
        body: JSON.stringify({
          name: f.name.trim(),
          email: f.email.trim().toLowerCase(),
          role: f.role,
          group_ids: f.groups,
        }),
      });
    }
    return editing ? `Saved ${f.name.trim()}` : "Invitation sent";
  }
  if (m.kind === "system") {
    if (!f.name.trim()) throw new Error("Enter a system name");
    const body = {
      name: f.name.trim(),
      identifier: f.identifier.trim(),
      environment: f.environment,
      kinds: f.kinds,
    };
    if (editing) {
      await api(`/v1/dashboard/systems/${m.editId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      return `Saved ${body.name}`;
    }
    const created = await api("/v1/dashboard/systems", {
      method: "POST",
      body: JSON.stringify(body),
    });
    store.secret = {
      title: `Signing key for ${body.name}`,
      body: "Shown once. Put it in the system's QUIRNA_API_KEY; rotate it from the row menu if it leaks.",
      token: created.token,
    };
    return "System registered";
  }
  if (m.kind === "group") {
    if (!f.name.trim()) throw new Error("Enter a group name");
    if (editing) {
      await api(`/v1/dashboard/groups/${m.editId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: f.name.trim(), purpose: f.purpose.trim() }),
      });
      return `Saved ${f.name.trim()}`;
    }
    await api("/v1/dashboard/groups", {
      method: "POST",
      body: JSON.stringify({ name: f.name.trim(), purpose: f.purpose.trim() }),
    });
    return "Group created";
  }
  // policy
  if (!f.name.trim()) throw new Error("Enter a policy name");
  if (!f.kind.trim()) throw new Error("Enter the action this policy governs");
  const paths = f.paths.filter((p) => p.length);
  if (!paths.length) throw new Error("Add at least one approver group");
  const body = {
    name: f.name.trim(),
    kind: f.kind.trim(),
    tier: f.tier,
    environment: f.environment,
    timeout_seconds: Number(f.timeout),
    condition: { subject: f.subject.trim(), op: f.op, value: f.value.trim() },
    paths,
  };
  if (editing) {
    await api(`/v1/dashboard/policies/${m.editId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    return `Saved ${body.name}`;
  }
  await api("/v1/dashboard/policies/kind", { method: "POST", body: JSON.stringify(body) });
  return `Created ${body.name}`;
}

/* --------------------------------------------------------- confirm */

function renderConfirm() {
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

function confirmDelete(title, subject, go) {
  store.confirm = {
    title: `${title}?`,
    body: `This cannot be undone. ${subject} will stop being referenced by anything that uses it.`,
    cta: title,
    danger: true,
    go,
  };
  store.rowMenu = null;
  renderContent();
  renderConfirm();
}

/* ----------------------------------------------------------- toast */

function renderToast() {
  const host = document.getElementById("toast-host");
  if (!host) return;
  host.innerHTML = store.toast
    ? `<div class="toast-wrap"><div class="toast ${store.toast.kind}"><span class="tick">${store.toast.kind === "error" ? "!" : "✓"}</span><span>${esc(store.toast.text)}</span></div></div>`
    : "";
}

/* ---------------------------------------------------------- render */

function renderContent() {
  const el = document.getElementById("content");
  if (!el) return;
  el.innerHTML = store.area === "settings" ? settingsHtml() : tableHtml();
}

function renderMain() {
  const el = document.getElementById("main");
  if (el) el.innerHTML = `${headerHtml()}<div class="content" id="content"></div>`;
  renderContent();
}

function renderAll() {
  if (!store.token || !store.overview) {
    root.innerHTML = `${renderLogin()}<div id="confirm-host"></div><div id="toast-host"></div>`;
    renderConfirm();
    renderGoogleButton();
    document.getElementById("login-email")?.focus();
    document.getElementById("login-code")?.focus();
    document.getElementById("login-orgname")?.focus();
    return;
  }
  root.innerHTML = `<div class="frame">${sidebarHtml()}<div class="main" id="main"></div></div><div id="modal-host"></div><div id="confirm-host"></div><div id="toast-host"></div>`;
  renderMain();
  renderModal();
  renderConfirm();
  renderToast();
}

/* ---------------------------------------------------------- actions */

async function reload() {
  await loadOverview();
  renderSidebar();
  renderMain();
}

async function withBusy(fn) {
  if (store.busy) return;
  store.busy = true;
  try {
    await fn();
  } catch (err) {
    flash(err instanceof Error ? err.message : "Something went wrong", "error");
  } finally {
    store.busy = false;
  }
}

function currentRow(id) {
  const o = store.overview ?? {};
  if (store.area === "policies")
    return { kind: "policy", item: (o.kindPolicies ?? []).find((x) => x.id === id) };
  if (store.area === "groups")
    return { kind: "group", item: (o.groups ?? []).find((x) => x.id === id) };
  if (store.tab === "People")
    return { kind: "invite", item: (o.users ?? []).find((x) => x.id === id) };
  return { kind: "system", item: (o.systems ?? []).find((x) => x.id === id) };
}

async function deleteRow(id) {
  const { kind, item } = currentRow(id);
  if (!item) return;
  const paths = { policy: "policies", group: "groups", invite: "users", system: "systems" };
  const names = {
    policy: "Delete policy",
    group: "Delete group",
    invite: "Delete person",
    system: "Delete system",
  };
  confirmDelete(names[kind], item.name || item.email, async () => {
    await api(`/v1/dashboard/${paths[kind]}/${id}`, { method: "DELETE" });
    await reload();
    flash(`Deleted ${item.name || item.email}`);
  });
}

const actions = {
  async export(format) {
    const { from, to } = store.exportRange;
    if (!from || !to || from > to) {
      flash("Pick a start date before the end date", "error");
      return;
    }
    store.exporting = true;
    renderMain();
    try {
      const params = new URLSearchParams({ format, from, to });
      const response = await fetch(`${API}/v1/dashboard/export?${params}`, {
        headers: { authorization: `Bearer ${store.token}` },
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error ?? `Export failed (${response.status})`);
      }
      // Same name the API puts in content-disposition, which a cross-origin
      // fetch cannot read without an expose-headers entry.
      const filename = `quirna-evidence-${from}-to-${to}.${format}`;
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      flash(`Downloaded ${filename}`);
    } catch (err) {
      flash(err instanceof Error ? err.message : "Export failed", "error");
    } finally {
      store.exporting = false;
      renderMain();
    }
  },
  nav(arg) {
    store.area = arg;
    store.query = "";
    store.rowMenu = null;
    renderSidebar();
    renderMain();
  },
  tab(arg) {
    store.tab = arg;
    store.query = "";
    store.rowMenu = null;
    renderMain();
  },
  cta() {
    const kind =
      store.area === "policies"
        ? "policy"
        : store.area === "groups"
          ? "group"
          : store.tab === "People"
            ? "invite"
            : "system";
    openModal(kind);
  },
  row(arg) {
    if (!canWrite(store.area, store.tab)) return;
    const { kind } = currentRow(arg);
    openModal(kind, arg);
  },
  menu(arg) {
    store.rowMenu = store.rowMenu === arg ? null : arg;
    renderContent();
  },
  "menu-close"() {
    store.rowMenu = null;
    renderContent();
  },
  "row-edit"(arg) {
    const { kind } = currentRow(arg);
    openModal(kind, arg);
    renderContent();
  },
  "row-delete"(arg) {
    deleteRow(arg);
  },
  async "row-reenroll"(arg) {
    store.rowMenu = null;
    renderContent();
    await withBusy(async () => {
      await api(`/v1/dashboard/users/${arg}/reenroll`, { method: "POST" });
      flash("Enroll link sent");
    });
  },
  "row-rotate"(arg) {
    const { item } = currentRow(arg);
    store.rowMenu = null;
    store.confirm = {
      title: "Rotate signing key?",
      body: `Adds a second active key for ${item?.name ?? "this system"}. The current key keeps working until you deprecate it.`,
      cta: "Rotate key",
      go: async () => {
        const rotated = await api(`/v1/dashboard/systems/${arg}/rotate`, { method: "POST" });
        store.confirm = null;
        store.secret = {
          title: `New signing key for ${item?.name ?? "system"}`,
          body: "Shown once. Both keys work until you deprecate the old one.",
          token: rotated.token,
        };
        await reload();
        renderConfirm();
      },
    };
    renderContent();
    renderConfirm();
  },
  "key-deprecate"(arg) {
    const [systemId, keyId] = arg.split(":");
    const { item } = currentRow(systemId);
    const key = (item?.keys ?? []).find((k) => k.id === keyId);
    if (!key) return;
    store.rowMenu = null;
    store.confirm = {
      title: "Deprecate this key?",
      body: `${key.token_prefix}… for ${item?.name ?? "this system"} stops working immediately. Make sure the system is using its other key first.`,
      cta: "Deprecate key",
      danger: true,
      go: async () => {
        await api(`/v1/dashboard/systems/${systemId}/keys/${keyId}/deprecate`, { method: "POST" });
        store.confirm = null;
        flash("Key deprecated");
        await reload();
        renderConfirm();
      },
    };
    renderContent();
    renderConfirm();
  },
  "key-delete"(arg) {
    const [systemId, keyId] = arg.split(":");
    const { item } = currentRow(systemId);
    const key = (item?.keys ?? []).find((k) => k.id === keyId);
    if (!key) return;
    store.rowMenu = null;
    store.confirm = {
      title: "Delete this key?",
      body: `Removes the deprecated key ${key.token_prefix}… for ${item?.name ?? "this system"} from the list for good. It already stopped working when it was deprecated.`,
      cta: "Delete key",
      danger: true,
      go: async () => {
        await api(`/v1/dashboard/systems/${systemId}/keys/${keyId}`, { method: "DELETE" });
        store.confirm = null;
        flash("Key deleted");
        await reload();
        renderConfirm();
      },
    };
    renderContent();
    renderConfirm();
  },
  "acct-toggle"() {
    store.acctOpen = !store.acctOpen;
    renderSidebar();
  },
  "acct-close"() {
    store.acctOpen = false;
    renderSidebar();
  },
  "acct-settings"() {
    store.acctOpen = false;
    actions.nav("settings");
  },
  async "acct-switch"() {
    store.acctOpen = false;
    renderSidebar();
    await withBusy(async () => {
      const { orgs } = await api("/v1/dashboard/orgs");
      if (!orgs || orgs.length < 2) {
        flash("Only one organization on this account");
        return;
      }
      const email = store.overview?.me?.email ?? store.email;
      signOutLocal();
      store.login = { ...store.login, email, orgs, orgId: orgs[0].id, step: "org" };
      renderAll();
    });
  },
  "acct-signout"() {
    store.acctOpen = false;
    store.confirm = {
      title: "Sign out?",
      body: "",
      cta: "Sign out",
      danger: true,
      go: async () => {
        await api("/v1/auth/signout", { method: "POST" }).catch(() => undefined);
        signOutLocal();
      },
    };
    renderSidebar();
    renderConfirm();
  },
  "confirm-cancel"() {
    store.confirm = null;
    renderConfirm();
  },
  async "confirm-go"() {
    const c = store.confirm;
    if (!c) return;
    await withBusy(async () => {
      try {
        await c.go();
      } finally {
        if (store.confirm === c) store.confirm = null;
        renderConfirm();
      }
    });
  },
  "secret-close"() {
    store.secret = null;
    renderConfirm();
  },
  async copy(arg) {
    try {
      await navigator.clipboard.writeText(arg);
      flash("Copied");
    } catch {
      flash("Could not copy", "error");
    }
  },
  "modal-close"() {
    closeModal();
  },
  async "modal-submit"() {
    await withBusy(async () => {
      const text = await submitModal();
      await reload();
      closeModal();
      flash(text);
    });
  },
  "field-open"(arg) {
    store.openField = store.openField === arg ? null : arg;
    store.pickerQuery = "";
    renderModal();
  },
  "field-pick"(arg) {
    const { key, value } = JSON.parse(arg);
    store.form[key] = value;
    store.openField = null;
    renderModal();
  },
  "picker-toggle"(arg) {
    const { key, value } = JSON.parse(arg);
    const list = store.form[key] ?? [];
    store.form[key] = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
    renderModal();
  },
  op(arg) {
    store.form.op = arg;
    renderModal();
  },
  "line-n"(arg) {
    const { pi, li, d } = JSON.parse(arg);
    const line = store.form.paths[pi]?.[li];
    if (line) line.n = Math.max(1, line.n + d);
    renderModal();
  },
  "line-remove"(arg) {
    const { pi, li } = JSON.parse(arg);
    const paths = store.form.paths;
    paths[pi] = paths[pi].filter((_, i) => i !== li);
    const cleaned = paths.filter((p, i) => p.length || i === 0);
    store.form.paths = cleaned.length ? cleaned : [[]];
    renderModal();
  },
  "line-add"(arg) {
    const { pi, group_id } = JSON.parse(arg);
    store.form.paths[pi].push({ group_id, n: 1 });
    store.openField = null;
    store.pickerQuery = "";
    renderModal();
  },
  "path-add"() {
    store.form.paths.push([]);
    store.openField = `path.${store.form.paths.length - 1}`;
    store.pickerQuery = "";
    renderModal();
  },
  "path-remove"(arg) {
    const pi = Number(arg);
    store.form.paths = store.form.paths.filter((_, i) => i !== pi);
    store.openField = null;
    renderModal();
  },
  async "slack-connect"() {
    // Opened before the await: a popup blocked by the browser is the one
    // failure this flow cannot recover from.
    const tab = window.open("", "_blank");
    await withBusy(async () => {
      try {
        const { url } = await api("/v1/dashboard/slack/install-link", { method: "POST" });
        if (tab) tab.location = url;
        else window.location.href = url;
      } catch (err) {
        if (tab) tab.close();
        throw err;
      }
    });
  },
  "slack-disconnect"(arg) {
    const { team_id, team_name } = JSON.parse(arg);
    const name = team_name || team_id;
    store.confirm = {
      title: `Disconnect ${name}?`,
      body: `/quirna and @quirna stop working in ${name} straight away, and requests already waiting there stop being updated in the channel — they keep running, and you decide them from the phone as usual. Reconnecting is the same button, but it needs a workspace owner to approve the install again.`,
      cta: "Disconnect",
      danger: true,
      go: async () => {
        await api(`/v1/dashboard/slack/${encodeURIComponent(team_id)}`, { method: "DELETE" });
        store.confirm = null;
        flash(`Disconnected ${name}`);
        await reload();
        renderConfirm();
      },
    };
    renderContent();
    renderConfirm();
  },
  async "setting-toggle"(arg) {
    const s = store.overview.settings;
    await withBusy(async () => {
      const { settings } = await api("/v1/dashboard/settings", {
        method: "PATCH",
        body: JSON.stringify({ [arg]: !s[arg] }),
      });
      store.overview.settings = settings;
      renderContent();
      flash("Saved");
    });
  },
  async "setting-choice"(arg) {
    const { key, value } = JSON.parse(arg);
    await withBusy(async () => {
      const { settings } = await api("/v1/dashboard/settings", {
        method: "PATCH",
        body: JSON.stringify({ [key]: value }),
      });
      store.overview.settings = settings;
      renderContent();
      flash("Saved");
    });
  },
  theme(arg) {
    const { value } = JSON.parse(arg);
    store.theme = value;
    applyTheme();
    renderContent();
  },
  "login-back"() {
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
  },
};

root.addEventListener("click", (event) => {
  const target = event.target.closest("[data-act]");
  if (!target) return;
  const act = target.getAttribute("data-act");
  const handler = actions[act];
  if (!handler) return;
  event.preventDefault();
  event.stopPropagation();
  handler(target.getAttribute("data-arg"));
});

root.addEventListener("change", (event) => {
  const key = event.target.getAttribute?.("data-export");
  if (!key) return;
  store.exportRange = { ...store.exportRange, [key]: event.target.value };
  renderMain();
});

root.addEventListener("input", (event) => {
  const el = event.target;
  if (el.id === "query") {
    store.query = el.value;
    renderContent();
    return;
  }
  const bind = el.getAttribute("data-bind");
  if (bind) {
    store.form[bind] = el.value;
    refreshPreview();
    return;
  }
  if (el.hasAttribute("data-picker-search")) {
    store.pickerQuery = el.value;
    const list = el.closest(".picker-panel")?.querySelector(".picker-list");
    if (!list) return;
    const key = store.openField ?? "";
    if (key.startsWith("path.")) {
      const pi = Number(key.slice(5));
      const path = store.form.paths[pi] ?? [];
      const q = store.pickerQuery.trim().toLowerCase();
      const available = groupOptions()
        .filter((o) => !path.some((l) => l.group_id === o.value))
        .filter((o) => !q || o.label.toLowerCase().includes(q));
      list.innerHTML = available.length
        ? available
            .map(
              (o) =>
                `<button type="button" class="option" data-act="line-add" data-arg="${attr({ pi, group_id: o.value })}"><span class="v">${esc(o.label)}</span><span class="m">${esc(o.meta)}</span></button>`,
            )
            .join("")
        : `<div class="no-match">No matches</div>`;
      return;
    }
    const options = key === "kinds" ? kindOptions() : groupOptions();
    const q = store.pickerQuery.trim().toLowerCase();
    list.innerHTML = pickerListHtml(
      key,
      options.filter((o) => !q || o.label.toLowerCase().includes(q)),
      store.form[key] ?? [],
    );
  }
});

root.addEventListener("submit", async (event) => {
  if (event.target.id !== "login-form") return;
  event.preventDefault();
  await withBusy(async () => {
    try {
      await loginSubmit();
    } catch (err) {
      store.login.error = err instanceof Error ? err.message : "Sign in failed";
    }
  });
  renderAll();
});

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

boot();
