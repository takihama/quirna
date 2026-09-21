import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "../config";
import { migrate } from "./migrations";

const dbPath = config.dbPath;
if (dbPath !== ":memory:") {
  mkdirSync(dirname(dbPath), { recursive: true });
}

export const db = new Database(dbPath, { create: true });
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");
migrate(db);

/** For /health: can we still run a query against the database file? */
export function databaseReachable(): boolean {
  try {
    db.query("SELECT 1").get();
    return true;
  } catch {
    return false;
  }
}

import type { UserRole } from "@quirna/shared";

export type { UserRole };
export type OrgRow = { id: string; name: string; created_at: string };
export type UserRow = {
  id: string;
  org_id: string;
  email: string;
  name?: string;
  role?: UserRole;
  created_at: string;
};
export type GroupRow = {
  id: string;
  org_id: string;
  name: string;
  purpose?: string;
  created_at: string;
};
export type PolicyRow = {
  id?: string;
  kind?: string;
  environment?: string;
  group_id: string;
  name: string;
  tier: string;
  required_approvals: number;
  requester_can_approve: number;
  timeout_seconds: number;
  paths?: string;
  condition_subject?: string;
  condition_op?: string;
  condition_value?: string;
};
export type ApiKeyRow = {
  id: string;
  org_id: string;
  name: string;
  identifier: string;
  environment: string;
  kinds: string;
  created_at: string;
};
export type SystemKeyRow = {
  id: string;
  system_id: string;
  token_hash: string;
  token_prefix: string;
  status: "active" | "deprecated";
  created_at: string;
  deprecated_at: string;
  last_used_at: string;
};
export type ApprovalRow = {
  id: string;
  org_id: string;
  kind: string;
  identifiers: string;
  message: string;
  requester_id: string;
  requester_name: string;
  environment: string;
  tier: string;
  status: string;
  callback_url: string;
  policy_group_id: string;
  policy_name: string;
  policy_required_approvals: number;
  policy_requester_can_approve: number;
  policy_paths: string;
  api_key_id: string;
  auto_approved: number;
  reminded_at: string | null;
  timeout_at: string;
  event_id: string | null;
  callback_attempts: number;
  callback_next_attempt_at: string | null;
  callback_delivered_at: string | null;
  callback_exhausted: number;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
};
export type SessionRow = {
  id: string;
  user_id: string;
  device_id: string;
  token_hash: string;
  created_at: string;
  expires_at: string;
  last_used_at: string;
};
