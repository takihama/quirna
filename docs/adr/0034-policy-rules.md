# ADR-0034: Policy rules: several Conditions, a version on every change, a 30-day dry-run

## Status

proposed — 2026-10-23. Design and implementation plan only; no code yet.
Amends ADR-0002 §3 (one Condition per Policy), ADR-0016 (decision payload
gains a v2) and ADR-0017 (the export carries the rule that applied, which it
explicitly did not). Consistent with ADR-0014, ADR-0010, ADR-0026 and ADR-0030,
none of them reversed. Written in English like the evidence ADRs it amends
(0014, 0016, 0017). The open questions were answered by Quirna CoS on
2026-10-23 and are recorded in the Decision log at the end; the status stays proposed
until the work is scheduled.

## Context

A Kind Policy carries at most one Condition (`condition_subject`,
`condition_op`, `condition_value`, ADR-0002 §3). When it does not match, the
request is stored `approved` with `auto_approved = 1`, no Decision, nobody is
pushed and Activity never lists it; the `auto_approved` audit event records the
condition *as it is when the request is created*, read from the live Policy.

Three gaps, in the order customers hit them:

1. **One Condition is too little.** "Ask when the amount is over 5,000 *or* the
   beneficiary is new" cannot be said. Orgs fake an OR by creating duplicate
   Kinds, which also burns Free's two Kind Policies.
2. **There is no Policy history.** A Policy is edited in place; the request
   snapshot (`policy_name`, `policy_paths`, quorum, `requester_can_approve`)
   does not include the Condition, and ADR-0017 says so: "the condition is not
   snapshotted on the request, so the export does not include it." An auditor
   asking "which rule let this through, and was it the rule in force that
   day?" gets no answer from the evidence.
3. **Changing a Condition is blind.** Nobody knows, before saving, how many
   requests the new Condition would have waved through.

Input research (Leads, `rule-engine-research.md`) recommends a thin slice —
multiple Conditions with all/any, an append-only version recorded on every
request, a read-only 30-day replay — and explicitly no nesting, no DSL, no
scripting: "bring your own risk engine" through an identifier such as
`risk_score`. This ADR takes that slice and checks it against the invariants.

## Decision

### 1. Several Conditions with one all/any switch

A Kind Policy holds `conditions` (an ordered list, **at most 5**) and
`condition_mode` (`all | any`). Each Condition keeps today's shape and
operators (`gt | gte | is | in`, ADR-0002 §3), and reads as
"**ask a human when** …":

- `all` — ask when every Condition matches (AND).
- `any` — ask when at least one Condition matches (OR).
- An **empty list means always ask** (today's `always`). `always` is no longer a
  member of a list; the API refuses it inside one (400) so "always AND x" cannot
  silently mean "x".

No nesting, no groups of groups, and **no new operators** (`lt`, `lte`,
`not in` stay out; Decision log). The cap of **5 Conditions** is confirmed (Decision log).

**Fail-closed composition.** `conditionRequiresApproval` becomes
`evaluateConditions(policy, identifiers)` returning, per Condition, `match`,
`no_match` or `unknown` (missing subject, missing identifier, a value that
cannot be compared — exactly today's fail-closed cases). The rule is:

> **An `unknown` anywhere asks a human, whatever the mode.**

It is *not* "treat unknown as match". Under `all`, unknown-as-match would let
`[unknown, no_match]` evaluate to "no match" and auto-approve a request whose
amount was missing — failing open. So:

| mode | results | asks a human? |
|------|---------|---------------|
| any  | empty list | yes (always) |
| any  | match, no_match | yes |
| any  | no_match, no_match | **no** (auto-approved) |
| any  | unknown, no_match | yes (unknown) |
| all  | match, match | yes |
| all  | match, no_match | **no** (auto-approved) |
| all  | unknown, no_match | yes (unknown) |
| all  | unknown, match | yes (unknown) |

Auto-approval therefore needs every identifier the Policy names to be present
and comparable. The Console says this in words next to the switch, and says
the less obvious half: *under `all`, adding a Condition makes auto-approval
more likely, not less.* The dry-run (§4) is the guard against getting it wrong.

The result is a **match record** computed once at create time:

```json
{ "mode": "any", "needs_human": true, "reason": "matched",
  "results": [ { "i": 0, "subject": "amount", "op": "gt", "value": "5000", "result": "match" },
               { "i": 1, "subject": "beneficiary", "op": "is", "value": "new", "result": "no_match" } ] }
```

`reason` is one of `no_conditions | unknown_value | matched | not_matched`.
The "matched rule" asked for in the brief is the `results` entries with
`match` (or `unknown`). It holds the Condition and its outcome, not a copy of
the identifier value; identifiers are already on the request.

The **default Policy keeps no Conditions** (ADR-0026: the catch-all always
asks a human). Giving the catch-all an auto-approve path is the
"block-nothing" rule ADR-0026 refused, so it stays out.

### 2. A Policy version on every change, never rewriting history

- New append-only table `policy_versions`: one row per save of a Kind Policy
  or the default Policy, numbered per Policy (1, 2, 3 …), holding the full
  snapshot (name, kind, environment, tier, quorum paths,
  `requester_can_approve`, `timeout_seconds`, `condition_mode`, `conditions`),
  `change` (`baseline | created | updated | deleted`), `changed_by` and
  `created_at`. Rows are never updated or deleted (ADR-0014 "records are never
  deleted"). Deleting a Kind Policy still deletes its `kind_policies` row (that
  is configuration) but first appends a `deleted` version, so the history
  outlives the Policy.
- Each policy-saving write (`saveDefaultPolicy`, `createKindPolicy`,
  `patchKindPolicy`, `removeKindPolicy`) appends its version **in the same
  transaction** as the change, and writes an org-level audit event
  `policy.version` with the ids and the number (no snapshot body; it is in the
  table).
- `approval_requests` snapshots, at create time, `policy_version_id`,
  `policy_version`, `policy_conditions` (mode + list) and `rule_match`. This
  closes the gap ADR-0017 documented: the Condition **is** now part of the
  snapshot, and deciding, exporting and displaying read the snapshot, never
  the live Policy (architecture §3.2). Saving a Policy never re-evaluates
  pending requests.
- **No backfill of history.** The migration writes a `baseline` version 1 for
  every existing Policy (its state on migration day), but leaves existing
  requests with `policy_version = NULL`. We do not know which rule applied to
  them, and inventing it would be rewriting history.

### 3. Where the matched rule lives

**Human-decided requests:** in the signed Decision. `DECISION_RECORD_VERSION`
becomes 2; the payload gains `policy.version_id`, `policy.version`,
`policy.mode`, `policy.conditions` and a top-level `match` (the match record).
Everything else is unchanged. v1 records stay byte-for-byte as stored and are
never re-signed (ADR-0016); `kid` is still stored on every record (ADR-0014).
A verifier keeps working: signature verification never depended on `v`.

**Auto-approved requests:** there is no Decision, so there is nothing to sign
at write time — and this ADR does **not** invent one. The matched rule lives
in two places that already exist:

1. the request row (`policy_version_id`, `policy_version`, `policy_conditions`,
   `rule_match`), which is the approval line in the export;
2. the `auto_approved` audit event, whose payload changes from
   `{ condition }` to `{ policy_version_id, policy_version, match }`. Older
   events keep their old shape.

Both are covered by the export manifest hash (signed on Team). That proves the
export was not altered *after* it was produced, not that the row was not
altered before; it is the same integrity level ADR-0014 claims for audit
events today. **Public copy must never call auto-approvals "signed"**
(Site, docs, README, CHANGELOGs). There is no write-time signed auto-approval
record, now or as a separate ADR (Decision log).

### 4. Dry-run: replay the last 30 days against a draft

`POST /v1/dashboard/policies/dry-run`, Console session, role
`policyAdmin` (the roles that can save a Policy). Body: a draft Kind Policy
(`kind`, `environment`, `condition_mode`, `conditions`). Response:

```json
{ "from": "…", "to": "…", "window_days": 30, "replayed": 412,
  "would_auto_approve": 380, "would_ask": 32, "asked_because_unknown": 4,
  "newly_auto_approved": 17, "newly_asked": 2,
  "auto_approved_but_rejected": 3, "rejected_samples": ["apr_…", "apr_…", "apr_…"],
  "truncated": false }
```

- **Which requests.** Requests of the org created in the last 30 days, of the
  draft's `kind`, that this draft would have resolved to under today's
  resolution order (ADR-0002 §4): for a draft with an environment, requests
  in that environment; for an "any environment" draft, requests whose
  environment has no environment-specific Kind Policy of that kind. Every
  status is replayed. Evaluation is the same `evaluateConditions` used at
  create time, on the stored identifiers.
- `auto_approved_but_rejected` counts requests a **person rejected** that the
  draft would have approved without asking anyone — the single most useful
  warning, shown in red before Save. Samples are ids only (≤ 5) and link to
  the Record.
- **It decides nothing and writes nothing** (ADR-0002: the Console
  configures, never decides). No row, no audit event, no version; a log line
  with counts only (`policy.dry_run`, ADR-0018). There is no "apply to past
  requests" and no "re-evaluate pending" button, now or later.
- Window fixed at 30 days (not a parameter). Rate-limited per org
  (`dashboard:policy_dry_run`, 20 per 10 minutes) and capped at 50,000 rows
  (`truncated: true` beyond). A new index `(org_id, created_at)` on
  `approval_requests` keeps it a `SEARCH`, not a `SCAN` (ADR-0021).
- **Not an MCP tool and not an SDK method** (ADR-0030: MCP has exactly
  `request_approval` and `check_approval`). It is a Console aid over a session
  cookie; a System's API key cannot reach it.

### 5. Entitlements: no new gate

Multiple Conditions and the dry-run ship on **every plan**. `plans.ts` is
unchanged: Free keeps 3 Approvers, 2 Kind Policies beside the default and 100
requests per rolling 30 days; Team keeps "unlimited + signed export". Reasons:
the dry-run is a safety tool for a fail-closed product and should not be paid
for; several Conditions *reduce* the duplicate Kinds that Free's two-Policy
limit already meters; and a new feature gate would change the pricing cards,
which must follow `plans.ts` (ADR-0022). Confirmed: every plan (Decision log). Should
that ever change, it is one `Feature` in `plans.ts` checked with
`requireFeature` on the policy write path, never in the Console.

### 6. Export format v2 (ADR-0017 amended)

`EXPORT_VERSION` becomes 2 in `packages/sdk/src/types.ts`:

- approval lines: `policy` gains `version_id`, `version`, `mode`,
  `conditions` (all `null` for requests older than this ADR); the approval
  gains `match` (or `null`);
- decision lines: unchanged shape; their `signed_payload` may be v1 or v2;
- a new org-level line `policy_version` for every version created inside the
  export range (so the change history is in the signed export, as every
  org-level record must be);
- CSV gains `policy_version` and `matched` columns.

The verifier refuses unknown versions by design (`unsupported_version`), so
`@quirna/sdk` goes to **0.3.0** and `verifyExport` accepts 1 and 2. The SDK
ships **before** the server emits v2, so a customer can upgrade first.
`@quirna/mcp` needs no change (no export code, no tool change) and stays on
`^0.2.0` until its next release.

## Consequences

- The question "which rule let this through, and was it the rule in force"
  has an answer in the evidence for every request created after the
  migration — signed for human Decisions, manifest-protected for
  auto-approvals. Older requests say `null`, honestly.
- `policy_versions` grows by one row per save: negligible.
- Two payload versions coexist forever (decision v1/v2, export v1/v2).
  Verifiers and docs must keep both.
- The Condition columns from migration 009 stay in the table (never edit an
  applied migration) but nothing reads them after the backfill.
- The phone needs no release for the server work: the new fields are
  additive on the wire and the app ignores unknown keys. The display-only
  "Why you're asked" line ships in the first mobile release after the
  relaunch (Decision log).

## Implementation plan

### Migration `025_policy_rules` (end of `MIGRATIONS`, ADR-0021)

1. `kind_policies`: add `condition_mode TEXT NOT NULL DEFAULT 'all'`,
   `conditions TEXT NOT NULL DEFAULT '[]'`, `version INTEGER NOT NULL DEFAULT 1`;
   backfill `conditions` from `condition_*` (`always` → `[]`, else a
   one-element list). With one Condition, `all` and `any` are the same, so the
   backfill changes no outcome.
2. `org_default_policies`: add `version INTEGER NOT NULL DEFAULT 1`.
3. `CREATE TABLE policy_versions (id TEXT PRIMARY KEY, org_id, policy_id
   -- kind policy id or 'default', version INTEGER, change TEXT, snapshot TEXT,
   changed_by TEXT, created_at TEXT, UNIQUE (org_id, policy_id, version))`;
   insert one `baseline` row per existing Policy.
4. `approval_requests`: add `policy_version_id TEXT NOT NULL DEFAULT ''`,
   `policy_version INTEGER` (NULL = before this ADR),
   `policy_conditions TEXT NOT NULL DEFAULT ''`, `rule_match TEXT NOT NULL DEFAULT ''`.
5. `CREATE INDEX idx_approval_requests_org_created ON approval_requests (org_id, created_at)`.
6. Row types in `db/index.ts`; mapping in the `rowTo…` functions.

### API layering (architecture §3, §9)

- `packages/shared`: `ConditionMode`, `ConditionResult`, `RuleMatch`,
  `PolicyVersion`, `DryRunResult` wire types; `MAX_CONDITIONS = 5`.
- `policy.ts` (owns conditions, architecture §3.2): `evaluateConditions`
  (pure), `validateConditions`, `appendPolicyVersion` (called inside the
  policy writers' transactions), `listPolicyVersions`, `dryRunPolicy` (query +
  pure replay). `conditionRequiresApproval` becomes a thin wrapper and is then
  removed.
- `approvals.ts`: create path snapshots version + conditions + match; the
  `auto_approved` audit payload changes as in §3.
- `decision-records.ts`: v2 payload built from the snapshot.
- `evidence-export.ts`: v2 lines and CSV columns; `policy_version` lines.
- `routes/dashboard.ts` (`registerDashboardRoutes`, ADR-0010; literal paths
  before `:id`): `POST /v1/dashboard/policies/dry-run` (`policyAdmin`),
  `GET /v1/dashboard/policies/:id/versions` (any Console role that can read
  Policies; `default` as the id for the default Policy). Existing
  `POST /policies/kind` and `PATCH /policies/:id` accept `condition_mode` and
  `conditions`, and still accept the single `condition` (mapped to a
  one-element list) for one release. No SQL in handlers.
- `GET /v1/dashboard/overview`: `kindPolicies[]` gains `condition_mode`,
  `conditions`, `version` (additive).
- Public API (`GET /v1/approvals/:id`): `policy` gains `version` and the
  approval gains `match` — additive fields declared in the SDK types (the SDK
  owns the wire contract).

### Console UI (`apps/dashboard`)

- Policy modal (`modal.js`): a list of up to 5 Condition rows (+ Add / remove),
  an **All / Any** switch rendered as a sentence ("Ask a person when **any** of
  these is true"), the fail-closed note ("if a request is missing a value named
  here, a person is always asked"), and a **Preview last 30 days** button that
  calls dry-run and shows the counts, with `auto_approved_but_rejected` in red
  and linked samples. Save stays available; the preview is advice, not a gate.
- Policy drawer: a read-only **History** list (version, who, when, change).
- Record drawer (`render-record.js`): "Policy *Payouts* v3 · asked because
  *amount > 5,000*" or, for auto-approved, "nobody was asked: *amount 120* was
  not over 5,000" (replacing the generic line at `render-record.js:104`).
  Legacy rows keep today's wording.
- `ui.js` condition summary renders lists ("amount > 5,000 or beneficiary is new").

### Mobile

No change is needed for the server PRs. The first mobile release after the
relaunch adds a display-only "Why you're asked" line on the request detail,
built from `match` (for example "amount 12,000 is over 5,000"), and nothing for
legacy requests without one. Decisions stay on the phone, unchanged.

### Tests

- `policy.test.ts`: the full truth table above, including every `unknown`
  case under both modes; empty list; `always` refused inside a list; > 5
  refused; backfill equivalence (old single Condition → same outcome).
- Migration test on a database with existing Policies and requests:
  baseline versions written, old requests keep `policy_version = NULL`.
- Approvals: create snapshots version + match; editing the Policy afterwards
  does not change a pending request's evaluation or its later Decision payload.
- Decision records: v2 payload fields; a stored v1 record is byte-identical
  after the migration and still verifies against the JWKS.
- Export: v2 header, approval/`policy_version` lines, manifest hash over the
  new lines; SDK `verifyExport` accepts a v1 fixture and a v2 fixture and
  refuses v3.
- Dry-run HTTP: role check, rate limit (429 with `retry-after`), org tenancy
  (another org's requests never counted), environment resolution, the
  rejected-but-would-auto-approve count, and **no writes** (row counts of
  every table unchanged).
- Versions: delete appends a `deleted` version; nothing ever updates or
  deletes a `policy_versions` row.

### Rollout

Order and gating (Decision log):

0. **Not before** the relaunch and the Layer-0 items: off-site backups,
   public docs, the 60-second demo, monitoring.
1. **PR A first — versions + snapshot.** Migration, `policy_versions`, the
   create-time snapshot and match record, decision payload v2, export v2. It
   strengthens the evidence on its own, with no visible Console change and
   identical single-Condition behaviour. `@quirna/sdk` 0.3.0 (types +
   `verifyExport` v1/v2, CHANGELOG) is released by Daniel per ADR-0020
   **before** PR A is deployed, so verifiers can upgrade first.
2. **PR B — several Conditions + all/any**, API and Console, and
3. **PR C — dry-run** endpoint and preview panel, only **if early users touch
   Policies** (edit Conditions, or create duplicate Kinds to fake an OR).
4. **A full engine** (risk scoring, nesting, a DSL) stays gated on the
   research signal: 3 of 10 early orgs asking for it.
5. Docs in the same PRs: `docs/evidence-export.md` (remove the "condition is
   not snapshotted" paragraph, document v2), ADR-0002 §3 and ADR-0017 notes
   pointing here, `CONTEXT.md` (Condition, Policy version, dry-run).
   `privacy.html` unchanged (no new data category); ADR-0027 unchanged (no
   infra change).
6. Mobile: "Why you're asked" in the first mobile release after the relaunch.

Each PR is deployable on its own and needs no flag.

### Effort (one developer)

| Part | Days |
|------|------|
| Migration + versions table + snapshot on create | 2 |
| Several Conditions + all/any evaluator + API validation | 1.5 |
| Decision payload v2 + export v2 + SDK 0.3.0 + verifier | 2 |
| Dry-run domain + endpoint + index + tests | 1.5 |
| Console: Conditions editor, preview panel, history, Record wording | 2 |
| Docs, CONTEXT, rollout | 0.5 |
| **Total** | **≈ 9.5** |

### Lines for the review checklist

`docs/review-checklist.md` is not on `main` (it lives on
`feat/pr-business-review`), so it is not edited here. Proposed lines once it
lands:

- An `unknown` Condition result asks a human under both `all` and `any`.
- `policy_versions` rows are append-only; a Policy change never edits a stored
  request snapshot, Decision or audit event.
- Dry-run writes nothing and is not exposed through MCP or the SDK.

## Decision log (former open questions)

Answered by Quirna CoS, 2026-10-23. They are part of §1–§6 above; this list is
the record.

1. **When.** After the relaunch and the Layer-0 items. PR A (versions +
   snapshot) first; Conditions and dry-run if early users touch Policies; a
   full engine only on the 3-of-10 signal (Rollout).
2. **Plans.** Every plan; no new `plans.ts` feature (§5).
3. **Signed auto-approvals.** Not now, and no separate ADR. Public copy must
   never call auto-approvals "signed" (§3).
4. **Operators.** No new operators; `gt | gte | is | in` only (§1).
5. **Cap.** 5 Conditions per Kind Policy, confirmed (§1).
6. **Phone.** "Why you're asked" ships in the first mobile release after the
   relaunch (Mobile).

## Open questions

None at the moment.
