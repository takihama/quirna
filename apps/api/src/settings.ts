import { DEFAULT_ORG_SETTINGS, type OrgSettings } from "@quirna/shared";
import { db } from "./db";
import { nowIso } from "./ids";
import { hasFeature } from "./plans";

const ESCALATIONS: OrgSettings["escalation"][] = ["nothing", "group_owner", "security_channel"];

/**
 * Stored document merged over the defaults so new keys always have a value.
 * Paid-tier settings read as off when the plan no longer includes them, so
 * an org that cancels does not keep a toggle it can no longer switch on.
 */
export function getOrgSettings(orgId: string): OrgSettings {
  const row = db.query(`SELECT settings FROM org_settings WHERE org_id = ?`).get(orgId) as
    | { settings: string }
    | undefined;
  if (!row)
    return { ...DEFAULT_ORG_SETTINGS, environments: [...DEFAULT_ORG_SETTINGS.environments] };
  try {
    const parsed = JSON.parse(row.settings) as Partial<OrgSettings>;
    const settings = sanitize({ ...DEFAULT_ORG_SETTINGS, ...parsed });
    if (settings.sso_only && !hasFeature(orgId, "sso")) settings.sso_only = false;
    return settings;
  } catch {
    return { ...DEFAULT_ORG_SETTINGS };
  }
}

/** Shallow-merge a patch; unknown keys are dropped, wrong types fall back. */
export function updateOrgSettings(orgId: string, patch: Record<string, unknown>): OrgSettings {
  const current = getOrgSettings(orgId);
  const next = sanitize({ ...current, ...pick(patch) });
  db.query(
    `INSERT INTO org_settings (org_id, settings, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(org_id) DO UPDATE SET settings = excluded.settings, updated_at = excluded.updated_at`,
  ).run(orgId, JSON.stringify(next), nowIso());
  return next;
}

function pick(patch: Record<string, unknown>): Partial<OrgSettings> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULT_ORG_SETTINGS)) {
    if (key in patch) out[key] = patch[key];
  }
  return out as Partial<OrgSettings>;
}

function sanitize(value: OrgSettings): OrgSettings {
  const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  const environments = Array.isArray(value.environments)
    ? [...new Set(value.environments.map((e) => String(e).trim()).filter(Boolean))].slice(0, 12)
    : [...DEFAULT_ORG_SETTINGS.environments];
  const expiry = Number(value.default_expiry_seconds);
  const retention = Number(value.retention_months);
  return {
    environments: environments.length ? environments : [...DEFAULT_ORG_SETTINGS.environments],
    sso_only: bool(value.sso_only, DEFAULT_ORG_SETTINGS.sso_only),
    default_expiry_seconds:
      Number.isFinite(expiry) && expiry >= 0
        ? Math.floor(expiry)
        : DEFAULT_ORG_SETTINGS.default_expiry_seconds,
    escalation: ESCALATIONS.includes(value.escalation)
      ? value.escalation
      : DEFAULT_ORG_SETTINGS.escalation,
    remind_half: bool(value.remind_half, DEFAULT_ORG_SETTINGS.remind_half),
    require_attested: bool(value.require_attested, DEFAULT_ORG_SETTINGS.require_attested),
    critical_ignore_quiet: bool(
      value.critical_ignore_quiet,
      DEFAULT_ORG_SETTINGS.critical_ignore_quiet,
    ),
    audit_export: bool(value.audit_export, DEFAULT_ORG_SETTINGS.audit_export),
    retention_months:
      Number.isFinite(retention) && retention > 0
        ? Math.floor(retention)
        : DEFAULT_ORG_SETTINGS.retention_months,
    export_destination:
      typeof value.export_destination === "string"
        ? value.export_destination.trim().slice(0, 300)
        : "",
  };
}
