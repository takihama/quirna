# ADR-0029: The Console gets a Record page and the new canvas's look; the phone follows its type

## Status

accepted — 2026-09-19. Revises the Console half of
[ADR-0022](./0022-dark-redesign.md) (§1 type and corners, §4). The Owner parts
of the same canvas are [ADR-0028](./0028-organization-owner.md).

Source of truth: `Quirna Console Dark New.dc.html` in Claude Design project
`3e320642-3456-4f86-ad26-ff956450302b` (renamed from "Quirna Desktop Dark
New"; read with `DesignSync get_file`, rendered headless against `support.js`).

## Context

The canvas changed a lot since ADR-0022:

- A new first page, **Record**: every request with its outcome, who asked,
  the policy, signatures and when; outcome tabs; search; a drawer per request
  with its signatures and evidence; "Export" in the header.
- The rail loses its counts; Billing and Settings sit under a line, and only
  admins see them.
- Text moves from JetBrains Mono to **Instrument Sans**; Mono stays for ids,
  numbers and times. Corners come back (6px controls, 8px inputs, 10px cards,
  14px dialogs). Column headers are sentence case. The count sits under the
  table. The page CTA is filled amber.
- "Your account" is a dialog (email, role, approval device, theme).
- The sign-in's left half is light (`#F3F1EC`) in every theme; the right half
  stays the dark board.
- The rail's "Mobile app · Soon" card becomes two dimmed "Download on the …"
  buttons.

## Decisions

### Record reads what already exists

`GET /v1/dashboard/approvals` (newest 100) feeds it, loaded and polled with
the overview. Two additive fields: `auto_approved` and `decided_at` on each
request, `kid` on each decision. Filtering and search are client-side over
those 100, and the footer says "most recent" once the list is full rather
than pretending to be everything. Server-side paging is the next step when an
org outgrows it.

Every role sees Record, as the canvas draws it for an Approver. It is
read-only: the Console never decides (ADR-0002).

### The drawer shows evidence we hold, nothing we don't

The canvas drawer lists "Shown to signer" (a hash), "Device posture" and
"Release token". None of those is stored. The drawer shows instead:

- **Signatures** — each decision with who, approve/reject, when and the key id
  that signed it (ADR-0016); a waiting line with how many are missing; "Approved
  without asking" for an Auto-approved request; "Nobody signed" for an expired
  one.
- **Evidence** — the request's identifiers as sent, Environment, Expiry, and
  Policy · Tier.
- "Copy record JSON" copies the request as the API returned it.

Status words follow the canvas: `timed_out` is **Expired**; `cancelled` shows
under All only. Signatures count every decision, a rejection included, as the
canvas does ("1 of 2" on a rejected row).

### Export moves to Record

The Evidence export group leaves Settings for a dialog behind Record's
"Export" button, with the same range, the same two downloads and the same
role rule (admins and auditors). The canvas's "signed CSV to your inbox" is
not what exists; the dialog says what does (ADR-0017).

### Settings is the admins' page

Settings leaves the rail for anyone who is not an Org admin, and a direct
visit lands them on Record. The per-person rows it used to hold — Theme and
"Delete my account" — move to **Your account**, which everyone reaches from
the account menu. "Delete this organization" stays in Settings under
"Closing", for the Owner.

The subtitle is the canvas's — "Org admins only. Every change here is written
to the record." — and is now true: `PATCH /v1/dashboard/settings` writes a
`settings.updated` audit event with the keys that actually changed.

Kept out, as ADR-0022 already decided for the same rows: **Single sign-on
only**, **When nobody responds**, **Require attested devices** (removed in
ZUR-54; nothing implements them) and the **Audit** group (retention choices,
`s3://` destination, streaming — ZUR-23, ADR-0014). The canvas's "Owners: A ·
B" is one Owner (ADR-0028).

### Sign-in

The canvas's copy and layout, with the product's flow: a six-digit code, not
a link ("Send code", not "Send link"), and Google above the form when a client
id is configured — rendered with Google's light `outline` theme now that the
panel behind it is always light. The canvas's "Continue with Okta · SAML"
stays out: there is no SAML.

### The rail's store buttons stay inert

Neither app is published, so the two "Download on the …" buttons are dimmed
`div`s with `cursor: not-allowed`, as the canvas draws them; they become
links when the listings are live (`docs/production-launch-todo.md` §4).

### Webhooks: the canvas's page over the allowlist we have (ZUR-66)

The canvas later grew a **Webhooks** page: registered endpoints with event
subscriptions, a per-endpoint signing secret, "Send test event", disable, and
an owner review of new hosts. That is a different delivery model from ours —
each request carries its own `callback_url`, checked against an org
allowlist, and signed with the platform key. The user chose ZUR-66's scope
with the canvas's look:

- The page sits under the line with Billing and Settings, for Org admins.
  Each row is an allowlist entry: an optional name, the URL, "Allowlisted",
  and the last delivery to anything under it ("Today 09:47 · delivered",
  "failed", "retrying", "waiting", or "Not yet").
- "New endpoint" asks for a name and a URL; there is no edit, only add and
  remove. Removing stops new requests from using it; requests already
  accepted keep their callback, and the confirm says so.
- Not built: events, per-endpoint secrets, test events, disable, host review.
  Each is a product decision of its own.

### The phone: sentence case, and no policy chip

`Quirna Mobile Dark New.dc.html` (renamed from "Approvals Dark New") keeps
ADR-0022's screens; what changed is type:

- Tier chips, section labels ("Requested by", "Parameters", "Language",
  "Appearance") and the Unlock pill move from uppercase JetBrains Mono with
  tracking to Instrument Sans in sentence case.
- The pending card's clock reads "expires in 26m" (minutes, no seconds; "1h
  11m" above an hour), and so does the detail's "Expires in" row.

Two later canvas changes, same day:

- **Sign in** gets the canvas's screen: the mark (56pt), "Quirna / Sign in",
  one 52pt email field, a Continue that turns solid once the address has an
  `@`, and "Your organization must invite you first." at the foot. The flow
  underneath is the product's (six-digit code, org picker, enroll links).
- **Unlock**: the mark and wordmark sit at the centre of the screen rather
  than of the space above the pill, and the amber glow is off at rest — 40%
  when the hold starts, full at the end, lit while verifying.

Deliberately not followed:

- **"Continue with Google" on the phone.** The app has no native Google
  sign-in (no module, no iOS/Android OAuth clients). Adding it is its own
  change; until then the button would be a dead end.

- **The policy chip on each pending card.** The canvas draws the policy's
  name under every request. It is the admin's configuration and says nothing
  about what the approver is signing; the detail screen already dropped the
  Policy row for the same reason (ADR-0022 §5). `PolicyChip` is gone.
- **"Treasury Admin" under the name in Settings.** The canvas shows what
  reads like a group; a person can be in several, so the line stays `Role ·
  Org` as recorded in `docs/mobile-design.md`.
- Change passcode, Terms / Privacy and the version line stay, as ADR-0022
  already kept them.

## Consequences

- The light theme still exists (Your account → Theme) and uses the phone's
  light palette; the canvas draws only dark.
- `CONTEXT.md` gains **Record** (the Console page) next to **Activity** (the
  phone's list).
- Screenshots of every area against the canvas are in
  `docs/design/2026-09-19/`.
