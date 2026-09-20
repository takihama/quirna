# ADR-0002 — The desktop console follows the Claude Design canvas

Source of truth: Claude Design project `3e320642-3456-4f86-ad26-ff956450302b`,
file `Quirna Desktop.dc.html` (read it with `DesignSync get_file`; the
public URL returns 403 to fetchers). This ADR records every product, model and
API decision taken to implement that canvas in `apps/dashboard`, and what it
forced onto `apps/api`. The phone (`apps/mobile`) was **not** changed — see
"Mobile compatibility" below. Domain words are in [`CONTEXT.md`](../../CONTEXT.md).

## Status

accepted — 2026-09-06. **Visuals revised 2026-09-16** by
[ADR-0022](./0022-dark-redesign.md): the Console now follows
`Quirna Desktop Dark New.dc.html` (dark palette, square corners, mono type,
canvas copy). Everything below about models, endpoints and behaviour still
stands; where the new canvas and this ADR disagreed, ADR-0022 says which won.

## Context

The previous dashboard was a tabbed admin page (Approvals / Users / Policies /
Groups / Settings) in its own palette. The canvas replaces it with a
**configuration console**: a 220 px sidebar (Policies, Groups, Users, Settings,
account menu), a page header with a CTA, a segmented People / Systems switch,
search, and card tables. Its footer states the product rule explicitly:
*"Quirna console — configuration only. Approvals are reviewed and signed on
the approver's device."*

The canvas also draws concepts the data model did not have: quorum expressed as
combinations of groups ("1 of Treasury Admins **and** 1 of Security Leads, **or**
2 of Treasury Admins"), a *trigger condition* on a policy ("amount > 100,000
USDC"), a policy *environment*, group *purpose*, five *roles*, per-person
*approval device* and *last decision*, and *Systems* (calling services with a
credential, an environment, the actions they may request and a 30-day count).

## Decisions

### 1. The console is configuration only — the Approvals tab is gone

**An Approval Request is decided on the phone and nowhere else. This is not
open for revision.** It is the product's identity, not a layout choice:
deciding out-of-band from the calling system, on the approver's own device, is
the whole of what separates Quirna from a button in a chat window. Reaffirmed
2026-09-20.

Two ways this gets reopened, both wrong:

- **The code looks like it permits a browser client.** `POST
  /v1/approvals/:id/decide` checks a session, eligibility and a challenge
  nonce, and nothing about the device or platform (`routes/approvals.ts`,
  `approvals.ts`). Any user session can therefore decide — a test script does
  exactly that. That is an accident of implementation, not permission.
- **The phone is not installable yet, and something is blocked on it.** That is
  solved on the phone's side — TestFlight, Android, beta access — never by
  moving the decision to a surface that is easier to ship.

Faithful to the canvas. Approval Requests are decided on the phone and surface
in the console only as aggregates: a System's "Requests 30d" and a person's
"Last decision". `GET /v1/dashboard/approvals` still exists (tests, scripts) but
the console does not call it. If an operator needs to inspect a request they
use the API key / SDK or the audit table; a read-only request log is a
candidate for a future ADR, not a reason to keep the old tab.

### 2. Quorum paths (`paths`) replace "one group × N approvals"

`kind_policies.paths` stores `PolicyPath[]` — an array of paths, each path a list
of `{ group_id, n }` lines. A path is satisfied when every line has at least
`n` approvals from members of that group; the request is approved when **any**
path is satisfied. A user who belongs to two groups of the same path counts
toward both lines (documented, not prevented).

- `group_id` / `required_approvals` are kept as the **first line of the first
  path**, so every legacy caller (CLI, admin API, tests, the phone's
  `policy.required_approvals`) keeps working. `required_approvals` in the
  snapshot is the smallest total of any path ("N of M" copy on the phone and in
  pushes).
- Each Approval Request snapshots its rule in `approval_requests.policy_paths`.
- Eligibility, push targets, the dashboard's nominated list and Activity all use
  the **union of groups across paths** (`pathGroupIds`).
- Quorum is evaluated in `quorumReached()` (`apps/api/src/policy.ts`).

### 3. Conditions: a policy may decide that no human is needed

`condition_subject`, `condition_op` (`always | gt | gte | is | in`),
`condition_value`. On create, `conditionRequiresApproval()` looks at
`identifiers[subject]`:

- `always` → human. Missing subject, empty subject, or a value that cannot be
  compared → **human (fail closed)**.
- `gt` / `gte` compare numbers extracted from both sides (`"250,000.00 USDC"` →
  250000). `is` is case-insensitive equality. `in` treats the value as a
  comma-separated set and matches it against whole tokens of the identifier
  (split on whitespace, `,`, `;`, `|`, `·`), never a bare substring — so
  `dan` does not catch `jordan@quirna.com`, while `pii` still matches
  `customers.profile · pii`.

When no human is needed the request is inserted already `approved` with
`auto_approved = 1`, `decided_by = NULL`, an `event_id`, and the webhook fires
immediately. Nobody is pushed; Activity on the phone **excludes** auto-approved
rows so approvers are not spammed by every small withdrawal. The audit log
records `auto_approved` with the condition.

### 4. Environment is part of a policy's key

`kind_policies` was rebuilt (migration `009`) with `UNIQUE (org_id, kind,
environment)`; `''` means "All". Resolution order: `(kind, request environment)`
→ `(kind, '')` → org default. Match is case-insensitive. Request `environment`
was already a free-text label; nothing changed for callers.

### 5. Expiry: `timeout_seconds = 0` means "No expiry"

The canvas offers 30 min / 45 min / 2 h / 24 h / No expiry. `0` is stored and
`effectiveTimeoutSeconds()` turns it into a century when computing
`timeout_at`. The console shows any other stored value as an extra option
("1.5 h", "3650 d") instead of rounding it away.

### 6. Roles: `admin | policy_admin | approver | auditor | viewer`

Stored in the existing `users.role` TEXT column. Console permissions
(`apps/api/src/dashboard.ts` `permissions()`):

| Role | Policies & groups | People | Systems & settings | May decide |
| --- | --- | --- | --- | --- |
| admin (Org admin) | write | write | write | yes |
| policy_admin | write | read | read | yes |
| approver | read | read | read | yes |
| auditor | read | read | read | **no** |
| viewer | read | read | read | **no** |

`canApprove(role)` (shared) gates eligibility, push targets, nominated lists and
the "member count" check in `resolvePolicy`. The last admin cannot be demoted.

One Org admin is also the **Owner**, who alone holds Billing, closing the
organization and handing it on — see [ADR-0028](./0028-organization-owner.md).

### 7. People belong to many groups

`group_memberships` was already many-to-many; the console now edits the set
(`group_ids`) instead of one `group_id`. `PATCH /v1/dashboard/users/:id` accepts
`name`, `role`, `group_ids` (or the legacy `group_id`).
`POST /v1/dashboard/invites` accepts `name`, `role`, `group_ids`.

### 8. Approval device and last decision

`device` = the newest device with a live session that is **a phone**, preferring
one with a push token: its `name` (new column, optional — the phone does not
send one yet, so it falls back to "Enrolled"), "Enrolled · push off" (warning)
when that phone has no push token, "No device enrolled" (warning) when there is
no phone at all, or "Cannot approve" for auditors/viewers.
`last_decision_at` = `MAX(decisions.created_at)`.
`POST /v1/devices` accepts an optional `name` for when the phone wants to send
"iPhone 16 Pro".

What tells a phone apart is `devices.platform = 'mobile'` (migration 023), which
only the mobile app sends — a console login also creates a device row and must
not pass for an approval device. This replaced an earlier rule that read the
push token as that proof, which was wrong in production: a phone whose push
registration never happened (notifications denied, Expo Go, no EAS project) can
still approve — the app polls — yet the Console reported "No device enrolled"
and gave no hint of what was missing. Push is how a request *reaches* the
phone, not how it approves, so it is now a separate warning on an enrolled
device. Device rows from before the migration carry a push token and no
platform; they were a phone by definition and still count as one.

### 9. Systems are API keys with a face

`api_keys` gained `identifier`, `environment`, `kinds` (JSON, "May request"),
`rotated_at`, `last_used_at`. `approval_requests.api_key_id` records who asked.

- `kinds` non-empty → `POST /v1/approvals` with another kind is refused with
  `403 this system may not request <kind>`. Empty = any action. The **modal
  gained a "May request" picker** that the canvas does not draw (its modal only
  has name / identifier / environment); the table column existed and the
  enforcement is the point of the column.
- "Requests 30d" = approvals created by that key in the last 30 days.
- Credential shows `token_prefix`; `rotate_soon` when the secret is ≥ 90 days
  old. "Rotate signing key" replaces the hash in place and shows the new secret
  once. The old secret stops working immediately.
- Endpoints: `GET/POST /v1/dashboard/systems`, `PATCH/DELETE
  /v1/dashboard/systems/:id`, `POST /v1/dashboard/systems/:id/rotate`.
  `/v1/dashboard/api-keys` remains for older callers.
- The Settings page no longer shows an API key, and signup no longer mints one:
  every key is a System, so the org's first key comes from registering its
  first System. (It used to be minted at signup and shown in a dialog before
  the admin had seen the console — superseded, it was jarring.)

### 10. Org settings are one JSON document

`org_settings (org_id, settings, updated_at)`, typed as `OrgSettings` in
`packages/shared`, merged over `DEFAULT_ORG_SETTINGS` on read so new keys always
have a value. `GET /v1/dashboard/settings` (any role), `PATCH` (admin).

What each setting does today:

| Setting | Effect |
| --- | --- |
| `environments` | Options offered in policy and system modals; shown in Settings. |
| `default_expiry_seconds` | Default "Expires after" for a new policy; API default when a policy is created without `timeout_seconds`. |
| `remind_half` | The 10 s sweep in `apps/api/src/index.ts` re-pushes a pending request once it passes half of its window (`dueReminders()`, `reminded_at` column, audit `reminded`). |
| `critical_ignore_quiet` | Stored. Critical pushes were already `priority: high`; quiet hours are a device-side notion. |

**Removed (ZUR-54):** `sso_only`, `require_attested` and `escalation` were
"stored only" — the org's intent captured against a day when there would be an
IdP, device attestation or an escalation channel. ZUR-23's criterion applies to
them too: a toggle that lies is worse than a missing feature, and these three
lied to exactly the reader we are now showing the product to. "Require attested
devices — only hardware-backed, biometric-enrolled devices may sign approvals"
is the strongest security claim in the Console and nothing enforces it; the
server trusts a consumed nonce, and biometrics are checked on the phone
([`docs/product-shape.md`](../product-shape.md), "Explicit non-goals").
`sso_only` was additionally sold as a Team-plan feature with no IdP behind it,
so the `sso` entitlement goes with it (`plans.ts`, ADR-0009's ladder) — the
price does not change. Old stored documents still carry the keys; `sanitize`
drops them on read, so no migration. Bringing any of the three back means
shipping the mechanism in the same PR as the toggle.

**Removed (ZUR-23):** `audit_export`, `export_destination` and `retention_months`
were drawn on the canvas but read by nothing, and their copy promised a
"signed" stream of decisions that are not signed. A toggle that lies is worse
than a missing feature for an audit buyer, so they are gone rather than
"stored only". Retention is unlimited on purpose — approval evidence is never
deleted — so there is no retention setting to bring back; any limit belongs on
export volume. Old stored documents still carry the keys; `sanitize` drops them
on read, so no migration.

`Theme` (Match system / Light / Dark) is per browser (`localStorage`), not an
org setting — the canvas says "Applies to your account on this console only".

### 11. Sign-in

The canvas draws "Continue with Google / Okta" plus a one-time email link. There
is no IdP, so the console renders **only the email path**: email → (org picker /
new org name when needed) → six-digit code → "Open console". Copy follows the
canvas ("Check your email", "Send code"). Provider buttons were deliberately not
drawn as dead UI. The dark right panel is verbatim marketing copy.

### 12. Groups have a purpose; deleting is guarded by paths

`groups.purpose` (text). The console derives the 3-letter tag and the slug from
the name. A group referenced by any path of any policy, or by the default
policy, cannot be deleted (409).

## Endpoints added or changed

| Method & path | Notes |
| --- | --- |
| `GET /v1/dashboard/overview` | Additive: `permissions`, `users[].group_ids/groups/device/can_approve/last_decision_at`, `groups[].purpose/member_count/policy_count`, `kindPolicies[].id/environment/paths(with group_name)/condition`, `systems` (admin only), `settings`. |
| `POST /v1/dashboard/policies/kind` | Also accepts `environment`, `paths`, `condition {subject, op, value}` (or flat `condition_*`). Returns `id` and the policy. |
| `PATCH /v1/dashboard/policies/:id`, `DELETE …/:id` | New. |
| `POST /v1/dashboard/groups`, `PATCH …/:id` | Accept `purpose`. |
| `POST /v1/dashboard/invites`, `PATCH /v1/dashboard/users/:id` | `name`, `role`, `group_ids`. |
| `GET/POST /v1/dashboard/systems`, `PATCH/DELETE …/:id`, `POST …/:id/rotate` | New (admin). |
| `GET/PATCH /v1/dashboard/settings` | New. |
| `GET /v1/dashboard/orgs` | Orgs this email belongs to — "Switch organization". |
| `POST /v1/approvals` | Enforces the system's `kinds`; records `api_key_id`; webhook fires at once for auto-approved requests. |
| `POST /v1/devices` | Optional `name`. |
| `POST /v1/admin/policies/kind`, `/groups`, `/api-keys` | Accept the same new fields, so `bun run cli bootstrap` can seed the canvas. |

Migration: `009_desktop_console` (`apps/api/src/db/migrations.ts`).

## Mobile compatibility

Nothing in `apps/mobile` changed. Every field it reads is still present with
the same meaning: `policy.group_id`, `policy.required_approvals`,
`approved_count`, `role` (a new role value renders with the phone's existing
"Approver" fallback label), `/v1/approvals`, `/v1/activity`, `/v1/me`,
`/v1/devices`. New fields (`policy.paths`, `auto_approved`) are additive.
Behavioural differences a phone user *can* notice: requests from multi-group
policies now reach everyone in any path's group; viewers/auditors never see
requests; auto-approved requests never appear.

## Deliberate deviations from the canvas

- No Google / Okta buttons (no IdP). Email code instead of email link (the
  product's existing OTP decision, `docs/product-shape.md`).
- Settings → Organization gains an **Organization ID** row with Copy; systems
  need it in `.env` and the canvas had nowhere else for it.
- Register/Edit system modal gains **May request** (see §9).
- Row click opens the edit modal (the canvas only flashes "Opened …").
- "Switch organization" really switches (goes to the org picker) when the email
  belongs to more than one org; otherwise it flashes the canvas's
  "Only one organization on this account".
- Approvals tab removed (see §1).

## Local environment

`bun run cli bootstrap` now seeds the canvas: four groups with purposes, five
people (Alice admin, Bob approver, Marcus, Dana, Leo viewer), the four canvas
policies with their paths/conditions plus Refunds, Bulk Communication and
Sandbox, four restricted Systems and an unrestricted "Local SDK" key written to
`.env`. `bun run example:seed` still creates the four canvas requests and each
resolves to its intended policy. Wipe `data/quirna.sqlite` before
re-bootstrapping if you want a clean org.

## Verification done

- `bun test`: 69 tests (8 new in `apps/api/src/console.test.ts`: paths, quorum,
  conditions and operators, environment resolution, roles, systems, policy
  CRUD, invites + settings).
- Ad-hoc API typecheck clean apart from the pre-existing noise
  (`keys.ts` JsonWebKey/BufferSource, `flow.test.ts`, SDK `kid`).
- Scratch-DB smoke: bootstrap + seed, a 5,000 USDC withdrawal auto-approved, a
  Production `keys.rotate` fell through to the default policy.
- Playwright (Chrome, 1440×900) walkthrough of sign-in, all four areas, the
  policy modal with a second path, register system + one-time key, Settings
  toggles, dark theme, account menu — zero console errors.
