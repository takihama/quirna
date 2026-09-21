import type { Database } from "bun:sqlite";

type Migration = {
  id: string;
  up: (database: Database) => void;
};

function columnNames(database: Database, table: string): Set<string> {
  return new Set(
    (database.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(
      (column) => column.name,
    ),
  );
}

function addColumn(database: Database, table: string, name: string, definition: string): void {
  if (columnNames(database, table).has(name)) return;
  database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
}

const migrations: Migration[] = [
  {
    id: "001_init",
    up(database) {
      database.exec(`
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
    },
  },
  {
    id: "002_users_name_role",
    up(database) {
      addColumn(database, "users", "name", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "users", "role", "TEXT NOT NULL DEFAULT 'approver'");
    },
  },
  {
    id: "003_pending_signups",
    up(database) {
      database.exec(`
CREATE TABLE IF NOT EXISTS pending_signups (
  email TEXT PRIMARY KEY,
  org_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`);
    },
  },
  {
    id: "004_policy_name_magic_links",
    up(database) {
      addColumn(database, "kind_policies", "name", "TEXT NOT NULL DEFAULT ''");
      database.exec(`
CREATE TABLE IF NOT EXISTS magic_links (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`);
    },
  },
  {
    id: "005_api_key_prefix",
    up(database) {
      addColumn(database, "api_keys", "token_prefix", "TEXT NOT NULL DEFAULT ''");
    },
  },
  {
    id: "006_tier_environment_requester",
    up(database) {
      addColumn(database, "kind_policies", "tier", "TEXT NOT NULL DEFAULT 'routine'");
      addColumn(database, "org_default_policies", "tier", "TEXT NOT NULL DEFAULT 'routine'");
      addColumn(database, "approval_requests", "tier", "TEXT NOT NULL DEFAULT 'routine'");
      addColumn(database, "approval_requests", "environment", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "approval_requests", "requester_name", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "approval_requests", "policy_name", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "devices", "push_enabled", "INTEGER NOT NULL DEFAULT 1");
    },
  },
  {
    id: "007_slack_integrations",
    up(database) {
      database.exec(`
CREATE TABLE IF NOT EXISTS slack_integrations (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  team_id TEXT NOT NULL UNIQUE,
  team_name TEXT NOT NULL DEFAULT '',
  signing_secret TEXT NOT NULL,
  default_kind TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`);
    },
  },
  {
    id: "008_slack_install_states",
    up(database) {
      database.exec(`
CREATE TABLE IF NOT EXISTS slack_install_states (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  default_kind TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`);
    },
  },
  {
    // Console redesign (docs/adr/0002-desktop-console.md): quorum paths,
    // conditions and environments on policies; systems (api_keys) with an
    // identifier, environment and allowed kinds; org settings; group purpose;
    // device name; wider user roles (no schema change — TEXT column).
    id: "009_desktop_console",
    up(database) {
      // kind_policies gains an environment and the unique key widens to
      // (org_id, kind, environment). SQLite cannot alter a UNIQUE constraint
      // in place, so rebuild the table.
      database.exec(`
CREATE TABLE IF NOT EXISTS kind_policies_next (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  environment TEXT NOT NULL DEFAULT '',
  tier TEXT NOT NULL DEFAULT 'routine',
  group_id TEXT NOT NULL,
  required_approvals INTEGER NOT NULL DEFAULT 1,
  requester_can_approve INTEGER NOT NULL DEFAULT 0,
  timeout_seconds INTEGER NOT NULL,
  paths TEXT NOT NULL DEFAULT '',
  condition_subject TEXT NOT NULL DEFAULT '',
  condition_op TEXT NOT NULL DEFAULT 'always',
  condition_value TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT '',
  UNIQUE (org_id, kind, environment)
);
INSERT INTO kind_policies_next
  (id, org_id, kind, name, tier, group_id, required_approvals, requester_can_approve, timeout_seconds)
  SELECT id, org_id, kind, name, tier, group_id, required_approvals, requester_can_approve, timeout_seconds
  FROM kind_policies;
DROP TABLE kind_policies;
ALTER TABLE kind_policies_next RENAME TO kind_policies;

CREATE TABLE IF NOT EXISTS org_settings (
  org_id TEXT PRIMARY KEY,
  settings TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`);
      addColumn(database, "groups", "purpose", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "devices", "name", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "api_keys", "identifier", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "api_keys", "environment", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "api_keys", "kinds", "TEXT NOT NULL DEFAULT '[]'");
      addColumn(database, "api_keys", "rotated_at", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "api_keys", "last_used_at", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "approval_requests", "policy_paths", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "approval_requests", "api_key_id", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "approval_requests", "auto_approved", "INTEGER NOT NULL DEFAULT 0");
      addColumn(database, "approval_requests", "reminded_at", "TEXT");
    },
  },
  {
    // Robust key rotation: a system can hold up to two active keys at once
    // (auth.ts's MAX_ACTIVE_KEYS_PER_SYSTEM) so a rotate never has to be an
    // instant cutover. api_keys stays the system's identity; system_keys now
    // holds the credentials themselves, one row per minted secret. Existing
    // secrets are carried over as each system's first active key.
    id: "010_system_keys",
    up(database) {
      database.exec(`
CREATE TABLE IF NOT EXISTS system_keys (
  id TEXT PRIMARY KEY,
  system_id TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  deprecated_at TEXT NOT NULL DEFAULT '',
  last_used_at TEXT NOT NULL DEFAULT ''
);
INSERT INTO system_keys (id, system_id, token_hash, token_prefix, status, created_at, last_used_at)
  SELECT 'legacy_' || id, id, token_hash, token_prefix, 'active',
         CASE WHEN rotated_at != '' THEN rotated_at ELSE created_at END,
         last_used_at
  FROM api_keys
  WHERE token_hash != '';
`);
    },
  },
  {
    // Full Slack flow (docs/adr/0006-slack-full-flow.md): the bot token lets
    // the API post/update messages instead of only replying to slash-command
    // invocations; slack_messages maps one approval to the single message
    // that gets rewritten in place as it moves through its lifecycle;
    // slack_drafts holds the short-lived state between an @mention (or the
    // message shortcut) and the modal submit that actually creates the
    // request.
    id: "011_slack_flow",
    up(database) {
      addColumn(database, "slack_integrations", "bot_token", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "slack_integrations", "bot_user_id", "TEXT NOT NULL DEFAULT ''");
      database.exec(`
CREATE TABLE IF NOT EXISTS slack_messages (
  approval_id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_ts TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS slack_drafts (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT '',
  environment TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  identifiers TEXT NOT NULL DEFAULT '{}',
  source_message_ts TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
`);
    },
  },
  {
    // Early-access waitlist from the public site (apps/site, quirna.com).
    // One row per email: a second signup from the same address refreshes
    // name/company instead of duplicating. Not scoped to an org — these are
    // prospects, not Users.
    id: "012_waitlist",
    up(database) {
      database.exec(`
CREATE TABLE IF NOT EXISTS waitlist (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`);
    },
  },
  {
    // Webhook delivery used to be a single attempt. These track the retry
    // loop: when the next attempt is due (NULL = nothing scheduled), when it
    // finally landed, and whether we gave up. Rows that failed before this
    // migration keep NULL everywhere and are not retried retroactively.
    id: "013_callback_retry",
    up(database) {
      addColumn(database, "approval_requests", "callback_next_attempt_at", "TEXT");
      addColumn(database, "approval_requests", "callback_delivered_at", "TEXT");
      addColumn(database, "approval_requests", "callback_exhausted", "INTEGER NOT NULL DEFAULT 0");
    },
  },
  {
    // Plan ladder (plans.ts): which tier an Organization is on and what it
    // may do. `plan` is the ladder id (free/team), `plan_status` mirrors the
    // subscription's state (active/trialing/past_due/canceled), `plan_ends_at`
    // is how far the current period is paid for (a canceled org keeps Team
    // until then), and the Polar ids let a billing webhook map a
    // subscription back to its org. Every existing org lands on free, active.
    id: "014_org_plan",
    up(database) {
      addColumn(database, "orgs", "plan", "TEXT NOT NULL DEFAULT 'free'");
      addColumn(database, "orgs", "plan_status", "TEXT NOT NULL DEFAULT 'active'");
      addColumn(database, "orgs", "plan_ends_at", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "orgs", "trial_ends_at", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "orgs", "polar_customer_id", "TEXT NOT NULL DEFAULT ''");
      addColumn(database, "orgs", "polar_subscription_id", "TEXT NOT NULL DEFAULT ''");
    },
  },
  {
    // Free-tier soft cap (plans.ts admitRequest): when an org passes its
    // requests-per-month limit the request is still created and the admins
    // are told once — this is when they were last told, so the same rolling
    // window does not nag on every request past the line.
    id: "015_request_limit_notice",
    up(database) {
      addColumn(database, "orgs", "requests_notice_at", "TEXT NOT NULL DEFAULT ''");
    },
  },
  {
    // Signed decision records (ADR-0016, decision-records.ts). `signed_payload`
    // is the exact canonical JSON that was signed, kept verbatim so the
    // signature never depends on re-deriving it from rows that can change
    // (a renamed policy, an edited email). `kid` names the platform key.
    // Nullable only because SQLite cannot add NOT NULL columns to a filled
    // table; every decision written after this migration is signed.
    id: "016_decision_signatures",
    up(database) {
      addColumn(database, "decisions", "signed_payload", "TEXT");
      addColumn(database, "decisions", "signature", "TEXT");
      addColumn(database, "decisions", "kid", "TEXT");
    },
  },
  {
    // Indexes for the two access patterns the code actually uses at volume
    // (ADR-0021). Until now the only indexes were the implicit ones behind
    // PRIMARY KEY and UNIQUE, so both of these were full table scans.
    //
    // `token_hash` is looked up by value on every authenticated request
    // (sessions), every SDK call (api_keys, system_keys) and every login
    // (invites, magic_links). Since bun:sqlite is synchronous, one of those
    // scans blocks the event loop for every other in-flight request.
    //
    // `org_id` is already covered on the tables that declare UNIQUE (org_id,
    // ...) — the composite index has org_id as its leading column, so a
    // filter on org_id alone uses it. Only approval_requests and audit_events
    // lack that, and they are the two tables that grow without bound.
    id: "017_hot_path_indexes",
    up(database) {
      database.exec(`
CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions (token_hash);
CREATE INDEX IF NOT EXISTS idx_api_keys_token_hash ON api_keys (token_hash);
CREATE INDEX IF NOT EXISTS idx_system_keys_token_hash ON system_keys (token_hash);
CREATE INDEX IF NOT EXISTS idx_invites_token_hash ON invites (token_hash);
CREATE INDEX IF NOT EXISTS idx_magic_links_token_hash ON magic_links (token_hash);
CREATE INDEX IF NOT EXISTS idx_approval_requests_org_id ON approval_requests (org_id);
CREATE INDEX IF NOT EXISTS idx_audit_events_org_id ON audit_events (org_id);
`);
    },
  },
  {
    // Fair-use mark on the unlimited plans (plans.ts admitRequest). Team sells
    // unmetered requests, so there is nothing to tell the customer — passing
    // this mark is *our* signal that an account is worth a conversation, and
    // it must never reach them as a nag or a charge. This is when we were
    // last told, so one busy account does not alert on every request.
    id: "018_fair_use_notice",
    up(database) {
      addColumn(database, "orgs", "fair_use_notice_at", "TEXT NOT NULL DEFAULT ''");
    },
  },
  {
    // Polar billing (ZUR-29). `polar_seats` is what the subscription charges
    // for, as last known, so a change in approvers is pushed to Polar only
    // when the two differ. `polar_synced_at` is the `modified_at` of the last
    // subscription state applied: Polar does not promise delivery order, and
    // an older event must not overwrite a newer one. The events table makes a
    // redelivered webhook a no-op.
    id: "019_polar_billing",
    up(database) {
      addColumn(database, "orgs", "polar_seats", "INTEGER NOT NULL DEFAULT 0");
      addColumn(database, "orgs", "polar_synced_at", "TEXT NOT NULL DEFAULT ''");
      database.exec(`
CREATE TABLE IF NOT EXISTS billing_webhook_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  received_at TEXT NOT NULL
);
`);
    },
  },
  {
    // Deletion, for a person leaving and for an organization closing
    // (ADR-0025, deletion.ts). The same four columns on both rows: when it
    // was asked for, by whom, the hashed link that confirms it, and
    // `delete_after` — set only once confirmed, which is what the purge
    // looks at, and what a cancel clears. `deletion_reminded_at` keeps the
    // day-23 reminder from going out twice. On a user, `deleted_at` marks a
    // row already anonymized: the id stays because signed decisions point
    // at it.
    id: "020_account_deletion",
    up(database) {
      for (const table of ["orgs", "users"]) {
        addColumn(database, table, "deletion_requested_at", "TEXT NOT NULL DEFAULT ''");
        addColumn(database, table, "deletion_requested_by", "TEXT NOT NULL DEFAULT ''");
        addColumn(database, table, "deletion_confirm_hash", "TEXT NOT NULL DEFAULT ''");
        addColumn(database, table, "deletion_confirm_expires", "TEXT NOT NULL DEFAULT ''");
        addColumn(database, table, "delete_after", "TEXT NOT NULL DEFAULT ''");
        addColumn(database, table, "deletion_reminded_at", "TEXT NOT NULL DEFAULT ''");
      }
      addColumn(database, "users", "deleted_at", "TEXT NOT NULL DEFAULT ''");
      // The purge sweep runs on every tick; without these it is two table
      // scans every ten seconds, forever, to find nothing.
      database.exec(`
CREATE INDEX IF NOT EXISTS idx_orgs_delete_after ON orgs (delete_after) WHERE delete_after <> '';
CREATE INDEX IF NOT EXISTS idx_users_delete_after ON users (delete_after) WHERE delete_after <> '';
`);
    },
  },
  {
    // The Owner (ADR-0028): the one Org admin who holds Billing, closing the
    // organization and handing ownership on. A pointer on the org rather
    // than a sixth Role, because an owner is an admin in every other way.
    // Existing orgs get their oldest living admin — the person who signed
    // up, in every org created through signup.
    id: "021_org_owner",
    up(database) {
      addColumn(database, "orgs", "owner_user_id", "TEXT NOT NULL DEFAULT ''");
      database.exec(`
UPDATE orgs SET owner_user_id = COALESCE((
  SELECT u.id FROM users u
   WHERE u.org_id = orgs.id AND u.role = 'admin' AND u.deleted_at = ''
   ORDER BY u.created_at ASC, u.id ASC
   LIMIT 1
), '')
WHERE owner_user_id = '';
`);
    },
  },
  {
    // A name for each webhook allowlist entry, shown in the Console's
    // Webhooks page (ZUR-66). Optional; old rows show their URL alone.
    id: "022_allowlist_label",
    up(database) {
      addColumn(database, "endpoint_allowlist", "label", "TEXT NOT NULL DEFAULT ''");
    },
  },
  {
    // What kind of client owns a device row. Both a console login and a phone
    // create one, and until now the only thing telling them apart was the push
    // token — so a phone that could approve fine but never registered for push
    // (permission denied, Expo Go) read as "No device enrolled" in the Console.
    // The phone now says so itself; rows that already carry a push token were
    // a phone by definition, so they are backfilled.
    id: "023_device_platform",
    up(database) {
      addColumn(database, "devices", "platform", "TEXT NOT NULL DEFAULT ''");
      database.exec(
        `UPDATE devices SET platform = 'mobile' WHERE platform = '' AND push_token IS NOT NULL`,
      );
    },
  },
  {
    // When a session was last used, so its 30 days run from the last request
    // instead of from the login (ZUR-76). Without it every phone had to redo
    // the emailed OTP a month after signing in, which product-shape.md says
    // never happens until sign out. Old rows start from their creation.
    id: "024_session_last_used",
    up(database) {
      addColumn(database, "sessions", "last_used_at", "TEXT NOT NULL DEFAULT ''");
      database.exec(`UPDATE sessions SET last_used_at = created_at WHERE last_used_at = ''`);
    },
  },
];

export function migrate(database: Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);
  const applied = new Set(
    (database.query(`SELECT id FROM schema_migrations`).all() as { id: string }[]).map(
      (row) => row.id,
    ),
  );
  for (const migration of migrations) {
    if (applied.has(migration.id)) continue;
    migration.up(database);
    database
      .query(`INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)`)
      .run(migration.id, new Date().toISOString());
  }
}
