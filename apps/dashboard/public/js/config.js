/* Console configuration and the fixed option lists the UI offers. No state
   and no imports: everything else in the console may depend on this. */

// localStorage wins first so a manual override (devtools) still lets you
// point this dashboard at a different API during dev/testing; otherwise use
// what the server injected (see apps/dashboard/src/index.ts), falling back
// to local dev's default only if neither is set.
export const API =
  localStorage.getItem("quirna_api_url") ?? window.QUIRNA_API_URL ?? "http://127.0.0.1:3000";

export const GOOGLE_CLIENT_ID = window.QUIRNA_GOOGLE_CLIENT_ID ?? "";

export const KEYS = {
  token: "quirna_dashboard_token",
  email: "quirna_dashboard_email",
  org: "quirna_dashboard_org",
  theme: "quirna_theme",
};

export const ROLES = [
  ["approver", "Approver"],
  ["admin", "Admin"],
  ["policy_admin", "Policy admin"],
  ["auditor", "Auditor"],
  ["viewer", "Viewer"],
];
export const TIERS = [
  ["routine", "Routine"],
  ["elevated", "Elevated"],
  ["critical", "Critical"],
];
export const OPS = [
  ["always", "always"],
  ["gt", ">"],
  ["gte", "≥"],
  ["is", "is"],
  ["in", "in"],
];
export const EXPIRIES = [
  [1800, "30 min"],
  [2700, "45 min"],
  [7200, "2 h"],
  [86400, "24 h"],
  [0, "No expiry"],
];
export const SETTING_EXPIRIES = [
  [1800, "30 min"],
  [2700, "45 min"],
  [7200, "2 h"],
  [0, "No expiry"],
];
export const THEMES = [
  ["system", "Match system"],
  ["light", "Light"],
  ["dark", "Dark"],
];
