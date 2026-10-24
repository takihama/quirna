# ADR-0018: Observability before GTM is structured logs on stdout, no vendor

## Status

accepted — 2026-09-13. Amended 2026-10-23: uptime-only monitoring (see
[Amendment](#amendment-2026-10-23-uptime-only-monitoring)).

## Context

ZUR-12 (`docs/production-launch-todo.md` §8) lists three gaps: no error
tracking in `apps/api` or `apps/mobile`, no uptime monitoring, and no
technical logs beyond `audit()`. Until now the API wrote a handful of free-form
`console.log` lines, and an exception thrown inside a handler was lost: no
stack, no request to tie it to.

Options weighed:

- **Sentry** is the strongest for errors and crashes (Bun SDK, Expo/EAS
  integration), but it only does that. It is one more vendor.
- **PostHog** covers errors *and* product analytics (activation funnels, which
  a self-serve GTM will want, ADR-0013). If Quirna ever has a single vendor for
  this, it should be PostHog rather than Sentry. Weak spot: native crashes on
  Expo need an extra plugin that its docs do not verify for Expo.
- **No vendor**: structured logs on stdout, which Coolify already keeps per
  container (ADR-0007).

Daniel does not want another vendor before GTM. There are no users to measure
yet, and crashes on a handful of internal phones can be reported by hand.

## Decision

**No observability vendor before GTM. The API writes structured logs to
stdout, and that is the whole observability stack for now.**

- `apps/api/src/log.ts`: `log.debug|info|warn|error("area.event", fields)`.
  One JSON object per line in production (`ts`, `level`, `event`, fields), a
  short human line in dev. `QUIRNA_LOG_LEVEL` (default `info`, tests `silent`)
  and `QUIRNA_LOG_FORMAT` (default `pretty` with `QUIRNA_DEV=1`, else `json`).
  No dependency (docs/architecture.md §7).
- `app.ts` `handle` logs one `http.request` line per request (`request_id`,
  method, path, status, duration), returns `x-request-id` (the caller's value
  when it is short and safe, else a new `req_…`), and catches any unexpected
  throw: `http.unhandled` with the stack, `{"error":"internal error"}` 500 to
  the caller. `/health` 200s log at `debug` so periodic checks are not noise.
- `index.ts` logs `unhandledRejection` (the `void` side effects: Slack, push,
  webhooks) and keeps running. It logs `uncaughtException` and exits so
  Coolify restarts the container. The 10-second timer loop is wrapped so one
  failing tick is logged, not fatal.
- `/health` runs `SELECT 1`. A process that is up with its SQLite volume gone
  returns 503.
- `rate-limit.ts` writes one `rate_limited` warn line per window when a caller
  is refused (ZUR-10): `bucket`, `limit`, `window_seconds`, `retry_after_seconds`
  and `org_id` where the caller belongs to one (`approvals:create`, `export`,
  `slack:command`; the auth and waitlist buckets are keyed by client address
  and have no org yet). Once per window, not per refused request — a script
  that keeps calling would otherwise write a line per attempt and drown the
  log it exists to make readable. The rate-limit key itself is never logged:
  for the org-scoped buckets `org_id` is the useful identifier anyway, and the
  rest are client addresses, which the rule below keeps out of stdout.

### What never goes in a log line

The query string, request bodies, Approval Request payloads, secrets and full
tokens. Ids and counts only. Prospect emails from the waitlist stay out of
production logs. Dev-only lines (OTP codes, enroll links) keep printing locally
because `boot-guard.ts` already refuses those flags in production.

### Logs are not the audit trail

`audit()` stays the business record: what happened to an Organization's data,
kept in SQLite, exported as evidence (ADR-0014, ADR-0017). Logs are for the
operator and can be lost or rotated. Anything a customer or auditor may need
goes through `audit()`, never only through a log line.

## Deferred

- **Uptime monitoring.** Postponed to GTM. A scheduled GitHub Actions workflow
  against `/health` was considered and **rejected**: GitHub Actions is not the
  place for uptime monitoring here. The repo is private too, so a 5-minute cron
  (~8,600 billed minutes a month) would exceed the free Actions minutes on its
  own. Revisit at GTM together with a vendor decision.
  *Superseded in part on 2026-10-23:* an external uptime check on `/health`
  and a host disk alert are now in place, and nothing else. See the
  Amendment below.
- **Mobile crash reporting.** The phone does not write to our stdout, so app
  crashes are invisible. A small `POST /client-errors` endpoint writing into
  these logs was considered and deliberately not built yet.
- **Error tracking / product analytics vendor.** Revisit at GTM. PostHog is the
  preferred candidate if one is added, for the reason above.
  *2026-09-27:* visit counting on `quirna.com` and `console.quirna.com` is
  Cloudflare Web Analytics, enabled from the Cloudflare panel and injected at
  the edge (it is not in the repo's HTML). Cookieless, and Cloudflare was
  already a processor, so no new vendor. It counts page views, not product
  use: signups and beta requests are still read from the database.
- **`org_id` on the request line.** Only the handler knows it. Adding it means
  request-scoped context (e.g. `AsyncLocalStorage`). Not needed yet.

## Amendment 2026-10-23: uptime-only monitoring

**Context.** In October 2026 the production VPS stopped answering, and
nobody was told. The container `HEALTHCHECK` restarts a wedged process, but
it lives on the same machine, so it can't report the machine being gone.
"Someone has to look" (Consequences) meant nobody looked.

**Decision.** Before GTM, exactly two alerts are allowed, and nothing more:

1. **An external uptime check** with **UptimeRobot, free tier**:
   - a keyword monitor on `https://api.quirna.com/health` expecting
     `"ok":true`, every 5 minutes;
   - plain HTTP checks on `https://console.quirna.com` and `https://quirna.com`;
   - email alerts to Daniel.
2. **A disk alert** from a host cron on the VPS. When `/` passes 80%, it
   sends an email through Resend, which is already a processor.

**Still no observability vendor.** UptimeRobot only requests public URLs and
sends an email when they fail. It receives no logs, metrics, traces, errors,
request data or personal data, and nothing in the repo or on the server
sends it anything. That is why it doesn't count as the vendor this ADR
defers, and why privacy.html doesn't change (ADR-0019).

**Still out until GTM:**

- error tracking;
- metrics;
- log shipping;
- product analytics beyond Cloudflare Web Analytics;
- mobile crash reporting;
- status pages;
- uptime checks on anything other than the public URLs above.

The GitHub Actions cron rejected above stays rejected.

**Where it lives.** Setup is in `docs/vps-setup-playbook.md` §14. The
UptimeRobot account is Daniel's; the disk alert is a host cron, and the
Resend key it reads is kept root-only on the host.


- Debugging production is `Coolify → api → Logs`, filtering by `request_id`
  or `event`. There are no alerts: someone has to look.
- Every new log goes through `log.ts`. Bare `console.*` in `apps/api` is a
  review comment (docs/architecture.md §3.2).
- Coolify's log retention is the retention. If that becomes a problem before
  GTM, ship stdout somewhere; the line format does not change.
