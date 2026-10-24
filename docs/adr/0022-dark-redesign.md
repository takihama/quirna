# ADR-0022: One dark palette across the site, the Console and the phone

## Status

accepted — 2026-09-16. The Console half (§1's Mono-everywhere and square
corners for the Console, §4) is revised by
[ADR-0029](./0029-console-record-and-restyle.md) after the canvas changed.

Source of truth: Claude Design project `3e320642-3456-4f86-ad26-ff956450302b`,
three files read with `DesignSync get_file` (the public URLs return 403 to
fetchers):

| Canvas | Implements | Earlier ADR it revises |
| --- | --- | --- |
| `Quirna Site Dark New.dc.html` | `apps/site` (quirna.com) | [ADR-0008](./0008-public-site.md) |
| `Quirna Desktop Dark New.dc.html` | `apps/dashboard` (the Console) | [ADR-0002](./0002-desktop-console.md) |
| `Approvals Dark New.dc.html` | `apps/mobile` (the phone) | [`docs/mobile-design.md`](../mobile-design.md) |

The three earlier documents stay the reference for **behaviour** (quorum
paths, conditions, roles, the decide flow, the waitlist endpoint). This ADR
records what the new canvases changed visually, where the canvases and the
existing decisions disagreed, and which side won each time.

## Context

The three canvases share one visual system that the previous ones did not:
a near-black paper (`#0B0D12`), ink `#E8EAF0`, amber `#E0A33E` as the only
accent, green `#7FBF9E` / red `#E08D7C` for outcomes, JetBrains Mono for every
label and body line, Instrument Sans only for headings. The Console and the
site also drop every border radius. The phone keeps its rounded cards.

They also changed copy and features in places where an ADR had already
decided otherwise. The user asked for the canvases to be followed "as
faithfully as possible" **and** for the canvases and the ADRs to be checked
against each other, so each conflict below names the winner and why.

## Decisions

### 1. Palette and type are shared, not per app

- `apps/mobile/src/theme/tokens.ts` is the canonical copy of both palettes
  (the phone canvas defines light and dark explicitly; the Console and site
  canvases define only dark). The Console's `styles.css` mirrors the dark
  values and reuses the phone's light set for its Light theme.
- The site is dark only, as its canvas is. The Console defaults to **Dark**
  (was "Match system") because its canvas draws nothing else; "Match system"
  and "Light" stay in Settings → Appearance as the canvas lists them.
- Console and site use `border-radius: 0` everywhere except avatars, dots and
  toggle knobs, which the canvases keep round. The phone keeps radius 20 cards
  and radius 15 buttons.
- Fonts: `Instrument Sans 400/500/600` for headings, `JetBrains Mono 400/500`
  for everything else. The phone already loaded both.

### 2. Site: no waitlist, both CTAs go to the Console

The canvas has no form. "Start free" (hero, Free plan, Team plan) links to the
Console with `?signup=1`; "Sign in" links to the Console. This is
[ADR-0013](./0013-gtm-self-serve-sin-icp.md) landing on the page: self-serve,
no waitlist. `apps/site` now injects `window.QUIRNA_CONSOLE_URL`
(`QUIRNA_CONSOLE_URL`, default `http://127.0.0.1:3001`) next to the API URL.

`POST /v1/waitlist` and its table stay in the API (ADR-0008 §3) — nothing
calls them from the page any more, and removing an endpoint is a separate
decision. The Console reads `?signup=1` and opens on "Create your Quirna
account / Free for 3 approvers. No card."; the flow after that is the existing
email → code → organization one.

### 3. Site copy: the walkthrough stays marketing, the commitments follow the code

ADR-0008 §2 keeps the walkthrough's payloads verbatim (they are the product
story, not `routes.ts`). That still holds, including the new Webhook / Poll
toggle. But three things on the new canvas are **commitments** a buyer would
hold us to, and there the code wins:

| Canvas said | Site says | Why |
| --- | --- | --- |
| Free: Policies 1 · Requests 100 / month · Retention 30 days · Export not included | Policies **2** · Requests 100 / month · Retention **while your org exists** · Export **JSON Lines, unsigned** | `apps/api/src/plans.ts` (ADR-0009: two Kind Policies so the feature is visible; records are never deleted, ADR-0014; every plan can download the record, ADR-0017) |
| Team: Retention 24 months · Export "Signed · S3, SIEM, API" · SSO "SAML and OIDC" | Retention **while your org exists** · Export **Signed JSON Lines, verifiable** · no SSO row | No S3/SIEM streaming exists; export is a signed JSONL download verifiable against the JWKS (ADR-0017). There is no SAML/OIDC. This row first said SSO **Single sign-on only**, for the `sso_only` org setting; ZUR-54 removed that setting and the `sso` entitlement (2026-09-16) and the site kept the row until 2026-10-23, so both cards now leave SSO out (Free said "Not included", which implied Team had it). |
| Record: "Kept 24 months. Signed export to S3, your SIEM or the API." | "Kept for as long as your organization exists. Signed export as JSON Lines you can verify against Quirna's public keys." | ADR-0014, ADR-0017 |
| Walkthrough stage 5 facts: `record · kept 24 months`, `export · s3 · siem · api` | `kept while your org exists`, `jsonl · signed` | Same two facts, inside the walkthrough |

Everything else in the walkthrough (`POST /v1/requests`, `release_token`,
`params_hash`, `quirna/gate@v1`, "attested · Face ID") is unchanged marketing
copy, as ADR-0008 decided. The footer's Privacy / Terms links, drawn as `#` on
the canvas, point at `/privacy` and `/terms` (ADR-0019). `terms.html` and
`privacy.html` share the site stylesheet and went dark with it.

### 4. Console: the canvas restyles what ADR-0002 built; ZUR-23 still wins

The Console's structure (sidebar, header CTA, People / Systems switch, card
tables, modals, settings groups) is the same as ADR-0002's; this is a restyle
plus copy. Page subtitles, settings notes and the footer caption
("Approvals are signed on the approver's phone, never here.") are the
canvas's.

Where the canvas and existing decisions disagreed:

- **Audit settings.** The canvas draws an "Audit export" toggle and an "Audit"
  group (Retention 12 / 24 months / 7 years, Export destination
  `s3://…`). ZUR-23 removed exactly these because they promised something the
  product does not do, and retention is unlimited by design (ADR-0014). They
  stay out. The Evidence export group (ADR-0017), which is real, takes the
  "Audit" slot at the bottom of the page.
- **Sign-in.** The canvas draws email → "Check your email / We sent a one-time
  link" → "Open console". The product uses a six-digit code
  (`docs/product-shape.md`) and Google sign-in (ADR-0003); both stay. Copy
  follows the canvas where it fits ("Check your email", "Open console"); the
  input is a code, not a link. The Google button renders above the email form
  when a client id is configured, as before.
- **Organization ID** row and **May request** picker remain (ADR-0002
  deviations; systems need the id and the kinds column exists to enforce).
- **Slack** group remains (ADR-0015); the canvas predates it.
- **Mobile app card.** The canvas grew a card at the foot of the rail —
  "Mobile app", an amber `Soon` badge, "Approvals happen on your phone." and
  two inert store rows (iOS · App Store, Android · Google Play). The Console
  is where an admin lands, but nothing is ever approved there, so the rail
  now says where approvals do happen. The rows are `div`s with
  `cursor: not-allowed`, not links or buttons: neither app is published, and
  a dead link is worse than a badge that says so. When the listings go live
  they become links and the badge goes (tracked in
  [`docs/production-launch-todo.md`](../production-launch-todo.md) §4). No env
  var for the store URLs until there are URLs to put in it.
  `docs/design/2026-09-16/console-sidebar-mobile-app.png` is the rail as
  `render-sidebar.js` renders it (stub org data, real module and stylesheet).

### 5. Phone: simpler detail, hold-to-unlock, same flow

The canvas removes things the earlier one drew, and the phone follows it:

- **Launch** is the mark inside an amber glow, "Quirna", and a **hold-to-unlock**
  pill (`Unlock` → `Verifying…` → `Unlocked`). Holding for 900 ms starts the
  OS biometric prompt; the passcode sheet is still the fallback. The earlier
  ADR fired the prompt on mount; now the gesture starts it, as drawn. The org
  name line under the wordmark is gone.
- **Request detail** shows the title, a "Requested by" card (initials, name,
  requester id) and a "Parameters" card: the identifiers, Environment and
  "Expires in". The "Identity verified" chip, the "Authorization request"
  header text and the Approvals `n / m` and Policy rows are gone; none are on
  the canvas. Quorum progress still reaches approvers through the push copy
  ("1 of 2 approvals collected") and the Activity "Awaiting" state.
- **Approve / Reject** are outlined pills with a tinted sweep (green at
  `.7 / .2 / .06`, red at `.55 / .18 / transparent`), text in the outcome
  colour, instead of the earlier solid fills.
- **Receipt** badge is outlined with a glow behind it; the button reads "Done".
- **Pending** empty state reads "Nothing pending".
- Palette: dark paper `#0B0D12`, card `#12151C`, ink `#E8EAF0`; the splash's
  dark background follows.

Kept on purpose, not on the canvas (all already recorded in
`docs/mobile-design.md` as deviations): the **Change passcode** row, the
Terms / Privacy links and the version line in Settings, the Activity
"Awaiting" filter, and the `Role · Org` line under the name.

## Consequences

- Production: set `QUIRNA_CONSOLE_URL=https://console.quirna.com` on the
  `quirna-site` service before deploying this, or "Sign in" and "Start free"
  point at `127.0.0.1:3001`. Added to `docs/production-launch-todo.md`.
- `CONTEXT.md`: the Site no longer carries a Waitlist form; "Waitlist" is an
  API-only concept until someone removes the endpoint.
- The mobile strings gained `unlocked`, `parameters`, `nothingPending`,
  `done` (en / es / pt) and lost `authorizationRequest`, `identityVerified`,
  `exactParameters`, `backToRequests`, `approvals`, `policy`.
- No API endpoint changed. The site's `QUIRNA_PUBLIC_API_URL` is still
  injected (nothing reads it today).
- Verified with `bun run check`, `bun run typecheck`, `bun run typecheck:mobile`,
  `bun test` (195 tests) and screenshots of the three apps against the
  canvases, kept under `docs/design/2026-09-16/` so the PR shows them.
