/* The console's whole state, plus the reads that answer "what may this user
   do" and "what is this org configured with". One object, mutated in place;
   the render functions are what turn it into HTML. */

import { KEYS } from "./config.js";

export const root = document.getElementById("root");

/** Last 30 days, as the date inputs want them. `to` is inclusive in the UI. */
export function defaultExportRange() {
  const day = (d) => d.toISOString().slice(0, 10);
  const now = new Date();
  return { from: day(new Date(now.getTime() - 29 * 86400000)), to: day(now) };
}

export const store = {
  token: localStorage.getItem(KEYS.token) ?? "",
  email: localStorage.getItem(KEYS.email) ?? "",
  // The canvas is dark; "Match system" and "Light" stay available in Settings.
  theme: localStorage.getItem(KEYS.theme) ?? "dark",
  overview: null,
  // quirna.com's "Start with Team" (?plan=team) and Polar's checkout return
  // (?billing=…) both land on Billing.
  area: /[?&](plan=team|billing=)/.test(window.location.search) ? "billing" : "record",
  tab: "People",
  // Record: the newest requests (GET /v1/dashboard/approvals), the outcome
  // tab, and the one open in the drawer.
  records: null,
  outcomeTab: "All",
  detail: null,
  accountOpen: false,
  exportOpen: false,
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
    // quirna.com's "Start free" lands here with ?signup=1: same flow, signup copy.
    signup: /[?&]signup=1/.test(window.location.search),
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

export function applyTheme() {
  const dark =
    store.theme === "dark" ||
    (store.theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  localStorage.setItem(KEYS.theme, store.theme);
}

export function groupNameOf(groupId) {
  return (store.overview?.groups ?? []).find((g) => g.id === groupId)?.name ?? "—";
}

export function environments() {
  return store.overview?.settings?.environments ?? ["Production", "Staging", "Sandbox"];
}

export function isAdmin() {
  return Boolean(store.overview?.permissions?.admin);
}

/** The one Org admin who holds Billing and closing the org (ADR-0028). */
export function isOwner() {
  return Boolean(store.overview?.permissions?.owner);
}

/** Evidence export is the whole record in one file: admins and auditors, like the API. */
export function canExport() {
  const role = store.overview?.me?.role;
  return role === "admin" || role === "auditor";
}

export function isPolicyAdmin() {
  return Boolean(store.overview?.permissions?.policyAdmin);
}

export function canWrite(area, _tab) {
  if (area === "record") return false;
  if (area === "policies" || area === "groups") return isPolicyAdmin();
  if (area === "users" || area === "webhooks") return isAdmin();
  return isAdmin();
}
