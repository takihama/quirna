# ADR-0008: The public site is its own app, and its copy is the canvas's, not the API's

## Status

accepted — 2026-09-07. **Revised 2026-09-16** by
[ADR-0022](./0022-dark-redesign.md): the site now follows
`Quirna Site Dark New.dc.html`. The waitlist form is gone from the page (both
CTAs go to the Console, per ADR-0013); §3's endpoint stays in the API. §2
still holds for the walkthrough, but the pricing table, the record note and
two walkthrough facts now follow the code — see ADR-0022 §3. §4 ("light only")
is superseded: the site is dark only.

**Revised 2026-09-20.** §2 is reversed: the walkthrough's payloads are now
this repo's API, and the invented features are gone from the whole page. See
"§2, reversed" below.

## Context

Claude Design canvas `Quirna Site.dc.html` (project
`3e320642-3456-4f86-ad26-ff956450302b`, read with `DesignSync get_file`) draws
the marketing page for quirna.com: hero with a hold-to-approve phone, a
five-stage walkthrough per origin (backend, AI agent, CI, internal tool, Slack),
a before/after table, an early-access form and a contact card. The Console
(`apps/dashboard`) will live at `console.quirna.com`, the API at
`apps.quirna.com` (ADR-0007).

## Decisions

### 1. `apps/site`, not a route of the Console

A third Bun static server (`apps/site`, `:3002`), same shape as
`apps/dashboard`: `public/` + a tiny `src/index.ts` that injects the one server
value the page needs (`window.QUIRNA_API_URL` from `QUIRNA_PUBLIC_API_URL`).
Two domains, two deployables, so Coolify can point each hostname at its own
container and the marketing page never ships the console's session code,
Google script or theme logic. The alternative (a `/` landing inside the
console) was rejected: it would couple a public, unauthenticated surface to
the admin app's deploys and CORS origin.

### 2. The walkthrough's payloads are marketing, not documentation

The canvas shows `POST /v1/requests`, `signatures`, `release_token`,
`params_hash`, `"device": "attested"` and a `quirna/gate@v1` CI action. None of
that is the real API (`POST /v1/approvals`, `Decision`, webhook with an
`event_id`, no release token, no attestation, no gate action). The copy was
kept **verbatim** on purpose: it is the product story the canvas tells, and
rewriting it to today's endpoints would turn a landing page into an API
reference that goes stale with every release. A future reader must not "fix"
the site to match `routes.ts`; if the story and the product drift too far the
canvas is what changes first, then the site.

#### §2, reversed — 2026-09-20

The reasoning above was about *drift*: an API reference on a landing page goes
stale with every release. What happened instead is worse than stale. The
canvas did not only rename endpoints, it named **features that do not exist
and never did**: a single-use `release_token`, a `params_hash` binding the
decision to the parameters, an attested device, and a `quirna/gate@v1` GitHub
Action. `release_token` and `params_hash` appear nowhere in this repo;
`console.test.ts` asserts that org settings promising attestation stay
`undefined`; the Action was never built.

So the page was not describing the product in older words — it was selling
four things we do not have, to the one reader who checks: a developer.
Meanwhile the *real* story reads better. Quirna's guarantee is not a token
that proves parameters were approved; it is that **only `approved` means go**,
and that the decision comes back signed. That is shorter to tell, which is
also why the section was overloaded: the invented middle (a "Decision signed"
pane built out of `params_hash` and device posture) was one whole stage.

What this changes:

- Payloads come from `packages/sdk/src/types.ts`. When a shape changes there
  and the site still shows the old one, the site is wrong and gets fixed. That
  cost is accepted; the alternative was being wrong permanently.
- Four origins, not five: the CI one was the Action, and without it it is the
  Backend pane again. Four stages, not five.
- The AI-agent origin is the MCP server (ADR-0030), which is real.
- "Attested" is gone from the hero, the Product section, the walkthrough and
  the ledger. Face ID stays: the API refuses a decision without a fresh
  biometric challenge. The ledger's device column is now the decision's
  signature, because `decisions` stores who, what, when and a signature — no
  posture.
- The canvas and the site now disagree here. The canvas is no longer the
  authority on what the payloads say; the code is. It stays the authority on
  everything else the page looks like.

### 3. Waitlist rows live in the API's SQLite, outside any Organization

`POST /v1/waitlist` (public, no auth) stores `{email, name, company, source}`
in a new `waitlist` table (migration `012_waitlist`), one row per email
(a repeat signup refreshes name/company, returns 200 instead of 201, and
sends no second notification). `GET /v1/admin/waitlist` (admin token) lists
it. A new signup is forwarded by email to `QUIRNA_WAITLIST_NOTIFY_TO` through
the existing Resend path, best effort; in dev it prints in the API terminal
like OTPs do.

Considered and rejected: a third-party form (Tally, Formspree) — one more
account and the prospect's email leaves our infrastructure; a Console page —
the Console is Organization configuration and a prospect has no Organization.
Reading the list is therefore an admin-token call or SQLite, not a UI.

Abuse control is the existing in-memory fixed-window limiter keyed by client
address (`X-Forwarded-For` first hop, which is what Coolify's proxy sets),
default 10 per hour. CORS: `QUIRNA_SITE_ORIGINS` is added to the allowed
browser origins alongside `QUIRNA_DASHBOARD_ORIGINS`.

### 4. Light only, no theme

The canvas draws a single paper/ink palette and no switch. The site does not
read `prefers-color-scheme`; the Console and the phone keep theirs.

### 5. The link has a face: one share card, and real icons (2026-09-23)

The canvas draws the page, not what the link looks like anywhere else. Nothing
had been decided about it, so nothing existed: no `og:image`, no
`twitter:card`, no canonical URL, and the only icon was an SVG. Google's result
for quirna.com showed a generic globe and no picture, and so did every link
pasted into Slack, WhatsApp or LinkedIn — the exact places the first users get
the link (ADR-0031).

Two sources, both in this repo, both re-rendered by
`scripts/build-brand-assets.sh`:

- `apps/site/brand/og.html` → `public/og.png` (1200x630). It is built from the
  site's own values — the palette and type of `styles.css`, the header
  lockup, the hero headline and the "1 of 2" motif — and rendered by headless
  Chrome, so the card and the page cannot drift into two different brands. The
  footer carries the motto, `quirna.com` the domain.
- `public/favicon.svg` → `favicon.ico` (16/32/48), `favicon-96.png`,
  `apple-touch-icon.png`. The mark itself is untouched: only rasters were
  missing. Google asks for a square favicon at a multiple of 48px and fetches
  `/favicon.ico` from the root whatever the page declares.

The three pages each carry their own `og:url`/`canonical` and their own title
and description; they share the one card image. Image URLs are absolute
(`https://quirna.com/og.png`) because a scraper resolves them against nothing.

This also forced the static server to stop answering `index.html` for a path
that names a file (`packages/static-server`): `/favicon.ico` returning 200
with HTML is a broken image to a crawler, and `/robots.txt` a robots file
written in HTML. Both are real files now, along with `sitemap.xml`, and
anything else with an extension gets a 404.

## Deliberate deviations from the canvas

- The header nav is rendered (revised 2026-09-20). The first canvas computed a
  `nav` (Product / Contact) it never rendered, and this list used to say the
  site rendered none either; the dark canvas's header is on the page and has
  been since ADR-0022: five section links (How it works, Product, Why it
  matters, Pricing, Contact), "Sign in", and "Start free". The logo still
  scrolls to top.
- There is no form on the page (revised 2026-09-20). This list used to
  describe one — a real `<form>`, a disabled button in flight, the canvas's
  toast on failure. The waitlist went with the dark redesign and both CTAs go
  to the Console (ADR-0013, ADR-0022). `POST /v1/waitlist` and
  `GET /v1/admin/waitlist` stay in the API as §3 describes them, with nothing
  on the site calling them.
- Below 1024 px the walkthrough shows one path (backend · webhook): the
  origin and wait pickers, the stage fact tables, the "step n of 4" counter
  and the notes under the code are hidden, and the stage copy is set in sans
  instead of mono. Stacked on a phone, the full artboard was a wall of
  uppercase mono; the stages, the copy, the phone and the code carry the
  story on their own.
- There is no 640 px breakpoint (revised 2026-09-20). This list used to say
  the five stage tabs scrolled sideways below it and that three
  `minmax(340px, 1fr)` grids used `min(340px, 100%)`; neither survives in
  `styles.css`. The stage strip is a four-column grid that shrinks — it was
  still `repeat(5, 1fr)` until today, which left the strip and its rule ending
  a fifth short of the panel — and the only breakpoints left are 1023 px and
  480 px, where the hero's counter wraps.
- The hold gesture uses pointer events (mouse + touch in one path) and also
  answers Space/Enter for keyboard users.
- **The site links to the packages it names** (added 2026-09-20). The canvas
  draws no outbound link, and the walkthrough printed `@quirna/sdk` and
  `npx -y @quirna/mcp` as dead text: the reader evaluating us — the only reader
  ADR-0013's self-serve motion has — could read the package name and had
  nowhere to click. Both are published, and until `docs.quirna.com` exists
  (ZUR-50) their README on npm *is* the documentation (ADR-0012), so the first
  stage's `code-meta` is a link to it and the footer carries "SDK ↗" and
  "MCP ↗". Slack is deliberately not linked: it is installed from the Console
  and has no listing or package to read (ADR-0015), so there is nothing public
  to point at.
- **No eyebrows** (added 2026-10-03). The canvas puts a small uppercase mono
  label over most headings: the numbered section markers beside the rail
  ("01 · End to end" … "06 · Contact"), one per surface ("Console · write the
  rules", "Phone · sign the decision", "Slack · watch it happen"), one per
  walkthrough stage ("Origin · SDK call", "Policy · matched", …), "Legal" on
  Terms and Privacy, and "Without / With Quirna" over each stacked pair on a
  phone. They repeated what the heading under them already said, so the site
  drops all of them. The rail keeps its dots, level with each section's h2,
  and the nav still lights the section in view. Labels that name something
  other than a heading stay: the "Without Quirna / With Quirna" column header
  on desktop, the walkthrough's pickers (Origin, Wait, Outcome) and its code
  pane's "What you send", the plan names, and Contact's "Questions?".
  The Console and the phone had none to drop: ADR-0029 already moved the
  phone's section labels to sentence-case sans.

## Consequences

- Production needs three hostnames: `quirna.com` → `apps/site`,
  `console.quirna.com` → `apps/dashboard`, `apps.quirna.com` → `apps/api`;
  `QUIRNA_SITE_ORIGINS=https://quirna.com` and
  `QUIRNA_PUBLIC_API_URL=https://apps.quirna.com` on the respective services.
- `hello@quirna.com` is on the page; the mailbox has to exist before launch.
- Verified with `bun test` (7 new tests in `apps/api/src/waitlist.test.ts`)
  and headless Chrome at 1440 / 820 / 390 px: every stage and outcome, the
  hold gesture, the invalid-email toast and a real signup against a scratch
  API — zero console errors, zero horizontal overflow.
