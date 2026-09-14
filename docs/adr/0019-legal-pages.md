# ADR-0019: Terms and Privacy live on quirna.com, name no person and no jurisdiction yet

## Status

accepted — 2026-09-14

## Context

ZUR-11. Neither a Terms of Service nor a Privacy Policy existed. The closed MVP
needs both this week: App Store Connect and Play Console ask for a privacy
policy URL, Google's consent-screen verification needs one (ZUR-9), and Polar
asks for seller terms (ZUR-28). The phone already linked to
`https://quirna.example/terms` and `/privacy`.

Quirna has no legal entity. The person operating it lives in Argentina, and
the preferred future incorporation is a US company (the YC-style path), not
decided or started.

## Decision

### Where

`apps/site/public/terms.html` and `privacy.html`, served at
`quirna.com/terms` and `quirna.com/privacy`. `staticSite()` gains clean URLs:
a path with no extension that is not a file serves `<path>.html` when it
exists, as-is and without the injected config script. English only, like the
site and the app.

Linked from the site footer, the phone's Settings (new defaults for
`EXPO_PUBLIC_TERMS_URL` / `EXPO_PUBLIC_PRIVACY_URL`) and the Console's
"Create your organization" step.

### Who the provider is: "Quirna", no personal name

The pages say "Quirna" and give `hello@quirna.com`. They do not name the
individual behind it. This matches ZUR-28's rule that the personal legal name
must not reach buyers. It is the weaker legal position: consumer-protection
and data-protection rules generally expect the provider to be identifiable.
Accepted for a closed MVP with invited organizations; revisit on
incorporation. The site footer's "made by takihama" went with it.

### No governing law or jurisdiction clause

There is no entity to anchor one to, and naming Argentina now would have to be
undone when a US company exists. The Terms are silent on it until then.

### What the content commits to, taken from the code, not from a template

- **Records are kept.** Approval Requests, decisions and audit events are
  kept while the Organization exists. Removing a user deletes their account,
  devices and sessions, not the decisions they made (ADR-0014, `admin.ts`).
  An erasure request can remove an account, not rewrite an Organization's
  record.
- **Signatures prove integrity, not presence or intent** (ADR-0016).
- **Customer is responsible for its fallback.** Quirna can be unreachable, and
  a timeout is reported as expired, never approved. No SLA.
- **Roles:** Quirna processes Organization content on the Organization's
  behalf; it decides only for accounts, security, billing, site and waitlist.
- **Processors listed by name:** UpCloud (US), Cloudflare, Resend, Expo /
  Apple / Google push, Slack, Google (sign-in, fonts), Polar (when paid plans
  exist).
- **What we don't do:** no cookies set by Quirna, no analytics, no selling
  data, no training on customer content, no IP addresses in request logs
  (ADR-0018).
- **Closing an Organization** is a request to `hello@quirna.com`; there is no
  self-serve deletion yet.

## Consequences

- When code changes what is collected, who processes it or how long it is
  kept, the Privacy Policy changes in the same PR and its date moves. A new
  third-party `fetch` in `apps/api` is a new processor row.
- Before incorporating or opening public signup: add the provider's legal
  identity and a governing-law clause, and get both pages reviewed by a
  lawyer. These drafts are not legal advice.
- No self-serve account or Organization deletion exists. Not required for
  App Review today (the phone does not create accounts), but it becomes a
  requirement if it ever does.
- The "backups may retain copies" sentence anticipates ZUR-20; today there
  are no backups.
