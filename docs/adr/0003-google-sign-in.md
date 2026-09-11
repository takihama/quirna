# ADR-0003: Google sign-in on the dashboard

## Status

accepted

## Context

Every dashboard sign-in went through email OTP (`POST /v1/auth/otp/request` then `POST /v1/auth/otp`) — two round trips and a code to copy from an inbox, every time. Google sign-in is meant to sit alongside that, not replace it: OTP stays for anyone who'd rather not use Google, and every account-resolution rule (single org, multiple orgs, brand-new email) has to behave the same regardless of which one proved the email.

## Decision

**Google Identity Services (GIS) on the client, ID-token verification on the server — no OAuth redirect, no client secret.**

- The dashboard loads `https://accounts.google.com/gsi/client` and renders the standard "Sign in with Google" button. Picking an account gets the page a signed **ID token** (a JWT) directly from Google — no server round trip needed to start.
- That token is POSTed to a new endpoint, `POST /v1/auth/google` (`apps/api/src/routes.ts`), which verifies it itself (`apps/api/src/google.ts`) rather than trusting the client:
  - RS256 signature checked against Google's own published JWKS (`https://www.googleapis.com/oauth2/v3/certs`), fetched and cached in memory (Google's own `Cache-Control: max-age` when present, one hour otherwise).
  - `iss` must be `accounts.google.com` / `https://accounts.google.com`, `aud` must equal our configured client id, `exp` must be in the future, `email_verified` must be true.
  - Implemented by hand with WebCrypto (`crypto.subtle.importKey`/`verify`) rather than adding a JWT library — matches how `apps/api/src/keys.ts` already signs/verifies the platform's own webhook tokens with no dependency.
- Because Google already proved the email, `/v1/auth/google` collapses the OTP's two-step request+verify into one: it looks up the email exactly like `requestOtpLogin` does and either issues a session immediately, asks the client to disambiguate an org (`{ok: true, orgs: [...]}`), or offers signup (`{ok: true, can_signup: true}`) — the client resubmits the same credential with `org_id` or `org_name` to finish. No OTP row is ever created for a Google sign-in.
- **One client id, two config points**: `QUIRNA_GOOGLE_CLIENT_ID` on both the API (verifies `aud`) and the dashboard (shown to GIS). It's a public "Web application" OAuth client id, not a secret — no client secret exists anywhere in this flow, unlike the Slack OAuth install (ADR-0001), which does need one because it exchanges an authorization `code` server-to-server.
- The dashboard's Bun static server (`apps/dashboard/src/index.ts`) now templates `index.html` on every request, injecting `window.QUIRNA_GOOGLE_CLIENT_ID` from its own env — the one piece of server config this otherwise-static page needs.
- **Update (2026-09-11):** the assumption above — that `QUIRNA_API_URL` never needed server-side injection — turned out wrong once `console.quirna.com` went live: a fresh browser with no `localStorage` override fell back to `app.js`'s `http://127.0.0.1:3000` default and every login (OTP and Google alike) failed with a plain fetch `NetworkError`, not a CORS or server error. `apps/dashboard/src/index.ts` now injects `window.QUIRNA_API_URL` too (from the same `QUIRNA_API_URL` env var the CLI already uses), mirroring `apps/site`'s pattern. `app.js` still checks `localStorage.quirna_api_url` first so a manual devtools override for dev/testing keeps working.

## Consequences

- No new user-facing state: a Google-authenticated user is the same `users` row an OTP login would produce (email, org, role) — `role: admin` on first signup, `approver` after, matching `createInvite`'s existing default. Google's `sub` (its own stable user id) is intentionally not stored; email is still the join key across sign-in methods, so someone who signed up via OTP can later use Google (or vice versa) against the same account.
- A brand-new Google signup calls the same `completeSignup` OTP signup uses, now passing Google's `name` claim through so the account isn't stuck with the email-derived display name (`nameFromEmail`) it would otherwise get.
- The dashboard is unusable from the API's perspective if the two `QUIRNA_GOOGLE_CLIENT_ID` values ever drift (dashboard sends a token whose `aud` the API rejects) — both are documented together in `.env.example` for that reason; leaving the var unset on either side just makes `verifyGoogleIdToken` return `null` and the button a no-op, not a crash.
- Google's JWKS cache is a process-lifetime singleton (mirrors the in-memory rate limiter from ADR-0001 — single Bun process, no shared store needed). A key rotation on Google's side is picked up within the cache's TTL, same tradeoff already accepted elsewhere in this API.

## Not done yet

- Mobile sign-in still only supports OTP/magic-link — Google sign-in was scoped to the dashboard only for now.
- No UI affordance to link/unlink a Google identity from Settings — signing in with either method against a matching email is treated as "the same account" implicitly, with nothing to configure.
