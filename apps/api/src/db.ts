import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const isTest =
  process.env.BUN_TEST === "1" ||
  process.argv.some((arg) => arg.includes(".test."));
// Tests never touch the live file — bun auto-loads .env and `bun file.test.ts`
// does not set BUN_TEST, which previously deleted orgs and left orphan API keys.
const dbPath = isTest
  ? ":memory:"
  : (process.env.CHECKPOINT_DB_PATH ?? "data/checkpoint.sqlite");
if (dbPath !== ":memory:") {
  mkdirSync(dirname(dbPath), { recursive: true });
}

export const db = new Database(dbPath, { create: true });
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (org_id, email)
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  push_token TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  claimed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS otps (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  org_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS group_memberships (
  group_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS org_default_policies (
  org_id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL,
  required_approvals INTEGER NOT NULL DEFAULT 1,
  requester_can_approve INTEGER NOT NULL DEFAULT 0,
  timeout_seconds INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS kind_policies (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  group_id TEXT NOT NULL,
  required_approvals INTEGER NOT NULL DEFAULT 1,
  requester_can_approve INTEGER NOT NULL DEFAULT 0,
  timeout_seconds INTEGER NOT NULL,
  UNIQUE (org_id, kind)
);

CREATE TABLE IF NOT EXISTS endpoint_allowlist (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  url_prefix TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS approval_requests (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  identifiers TEXT NOT NULL,
  message TEXT NOT NULL,
  requester_id TEXT NOT NULL,
  status TEXT NOT NULL,
  callback_url TEXT NOT NULL,
  policy_group_id TEXT NOT NULL,
  policy_required_approvals INTEGER NOT NULL,
  policy_requester_can_approve INTEGER NOT NULL,
  timeout_at TEXT NOT NULL,
  event_id TEXT,
  callback_attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT
);

CREATE TABLE IF NOT EXISTS decisions (
  id TEXT PRIMARY KEY,
  approval_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  decision TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (approval_id, user_id)
);

CREATE TABLE IF NOT EXISTS decide_challenges (
  id TEXT PRIMARY KEY,
  approval_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  nonce_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  approval_id TEXT,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_keys (
  kid TEXT PRIMARY KEY,
  public_jwk TEXT NOT NULL,
  private_jwk TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`);

export type OrgRow = { id: string; name: string; created_at: string };
export type UserRow = {
  id: string;
  org_id: string;
  email: string;
  created_at: string;
};
export type GroupRow = {
  id: string;
  org_id: string;
  name: string;
  created_at: string;
};
export type PolicyRow = {
  group_id: string;
  required_approvals: number;
  requester_can_approve: number;
  timeout_seconds: number;
};
export type ApprovalRow = {
  id: string;
  org_id: string;
  kind: string;
  identifiers: string;
  message: string;
  requester_id: string;
  status: string;
  callback_url: string;
  policy_group_id: string;
  policy_required_approvals: number;
  policy_requester_can_approve: number;
  timeout_at: string;
  event_id: string | null;
  callback_attempts: number;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
};
export type SessionRow = {
  id: string;
  user_id: string;
  device_id: string;
  token_hash: string;
  expires_at: string;
};
