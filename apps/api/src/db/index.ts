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

export type UserRole = "admin" | "approver";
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
  created_at: string;
};
export type PolicyRow = {
  group_id: string;
  name: string;
  tier: string;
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
  requester_name: string;
  environment: string;
  tier: string;
  status: string;
  callback_url: string;
  policy_group_id: string;
  policy_name: string;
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
