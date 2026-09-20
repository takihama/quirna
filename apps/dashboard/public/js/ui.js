/* Escaping and the small formatters every view shares. Pure functions of
   their arguments — nothing here reads the store. */

import { EXPIRIES, OPS } from "./config.js";

export function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function attr(value) {
  return esc(JSON.stringify(value ?? null));
}

export function initials(name) {
  return String(name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

export function tagOf(name) {
  return String(name ?? "")
    .replace(/[^a-z0-9]/gi, "")
    .slice(0, 3)
    .toUpperCase();
}

export function slug(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function label(list, value, fallback = "") {
  return list.find(([v]) => v === value)?.[1] ?? fallback;
}

export function tierClass(tier) {
  return tier === "critical" ? "c-crit" : tier === "elevated" ? "c-warn" : "c-ok";
}

export function expiryLabel(seconds) {
  const known = label(EXPIRIES, Number(seconds), "");
  if (known) return known;
  if (!seconds) return "No expiry";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  if (hours < 24) return Number.isInteger(hours) ? `${hours} h` : `${hours.toFixed(1)} h`;
  return `${Math.round(hours / 24)} d`;
}

export function expiryOptions(current) {
  const list = EXPIRIES.map(([v, l]) => [v, l]);
  if (current !== undefined && !list.some(([v]) => v === Number(current))) {
    list.splice(list.length - 1, 0, [Number(current), expiryLabel(current)]);
  }
  return list;
}

export function when(iso) {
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
    return `Today ${date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function humanKind(kind) {
  const last =
    String(kind ?? "")
      .split(".")
      .pop() ?? "";
  return last.replace(/_/g, " ");
}

export function envPhrase(env) {
  return env ? env.toLowerCase() : "any environment";
}

export function triggerText(policy) {
  const c = policy.condition ?? { op: "always" };
  if (c.op === "always") return `Any ${humanKind(policy.kind)} in ${envPhrase(policy.environment)}`;
  return `${c.subject || "any parameter"} ${label(OPS, c.op, c.op)} ${c.value || "…"} in ${envPhrase(policy.environment)}`;
}

export function ruleText(paths, groupName) {
  const live = (paths ?? []).filter((p) => p.length);
  if (!live.length) return "nobody yet";
  return live
    .map((path) => path.map((line) => `${line.n} of ${groupName(line.group_id)}`).join(" and "))
    .join(", or ");
}

/* The first call a newly registered system can make, written with that
   system's own identifier, environment and first allowed action. Generic
   sample code would be worse than none here: a `kind` the system is not
   allowed to request comes back refused, so the one thing the reader copied
   is the one thing that fails. `message` and `identifiers` stay placeholders
   — they belong to the action, which only the integrator knows.

   Deliberately short. It exists to end the dead end the one-time key used to
   be, not to teach the API; the full guide is the package README on npm
   (ADR-0012). */
export function sdkSnippet({ identifier, environment, kind }) {
  const lines = [
    'import { Quirna } from "@quirna/sdk";',
    "",
    // Two lines, not the README's one: the single-line form overflows the
    // overlay's width and the tail of it scrolls out of sight.
    'const apiKey = process.env.QUIRNA_API_KEY ?? "";',
    "const quirna = new Quirna({ apiKey });",
    "",
    "const decision = await quirna.approvals.require({",
    `  kind: ${JSON.stringify(kind || "refund")},`,
    '  message: "One line a person can approve",',
    '  identifiers: { amount: "250.00" },',
    `  requester_id: ${JSON.stringify(identifier || "your-service")},`,
  ];
  if (environment) lines.push(`  environment: ${JSON.stringify(environment)},`);
  lines.push("});", "", 'if (decision.status === "approved") {', "  // do the thing", "}");
  return lines.join("\n");
}
