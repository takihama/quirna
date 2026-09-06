# ADR-0004: Systems hold up to two active signing keys

## Status

accepted

## Context

A system's signing key was a single secret stored in place on `api_keys.token_hash`. "Rotate signing key" (`POST /v1/dashboard/systems/:id/rotate`) overwrote that hash and invalidated the old secret in the same instant. That's an instant cutover: if the service on the other end hadn't picked up the new `CHECKPOINT_API_KEY` before its next request, it started getting `401`s with no window to catch up. It also meant losing a key was a bigger deal than it needed to be — there was nothing to fall back on while a redeploy was in flight.

Robust systems avoid this by letting a credential have an overlap period: mint the replacement, run both for a while, then explicitly retire the old one once nothing depends on it anymore.

## Decision

**A system can hold up to `MAX_ACTIVE_KEYS_PER_SYSTEM` (2) active keys at once. Rotating adds a key instead of replacing one; a separate, explicit "deprecate" action is what actually revokes a key.**

- `api_keys` is now just a system's identity (name, identifier, environment, kinds) — it no longer stores a credential. A new `system_keys` table (migration `010_system_keys`, additive per this repo's migration style) holds the credentials themselves: one row per minted secret, with `status: 'active' | 'deprecated'`. Existing secrets were carried over as each system's first active key.
- `mintSystem` (new system) inserts one active key. `rotateSystem` (`apps/api/src/auth.ts`) inserts a second active key and leaves the first one alone; it refuses with `409` once a system already has 2 active keys, forcing an explicit deprecation before rotating again. `deprecateSystemKey` flips one key's status — idempotent, and allowed even on a system's only active key (that's the caller choosing to cut the system off, same as the old rotate's effect, just explicit now instead of a rotate side-effect).
- `requireApiKey` (`apps/api/src/routes.ts`'s auth path) looks up the bearer token against `system_keys` filtered to `status = 'active'`, joined back to `api_keys` for org/kinds/environment. `touchApiKey` now updates `last_used_at` on the specific key row used, not the system — so the console can show which of a system's two keys is actually still being used.
- Dashboard: `GET /v1/dashboard/systems` returns each system's `keys: [...]` (prefix, status, age, per-key `rotate_soon` at the existing 90-day threshold) and a `can_rotate` flag. `POST /v1/dashboard/systems/:id/keys/:keyId/deprecate` deprecates one key by id, and `DELETE /v1/dashboard/systems/:id/keys/:keyId` (`deleteSystemKey`) permanently removes a key — refused with `409` while it's still active, so a deprecated key has to be the target. The console (`apps/dashboard/public/app.js`) lists both keys per system when there are two, offers "Rotate signing key" only while `can_rotate` is true, and puts a small "Deprecate"/"Delete" action directly on each key row instead of a single row-level "Deprecate old key" action — so deprecating targets whichever key you actually mean (including one you just minted and regret), and deleting clears a deprecated key out of the list for good.

## Consequences

- Losing a key is lower-stakes: rotate mints a fresh one while the lost one still works, install it, then deprecate the lost one on your own schedule instead of during an incident.
- A system briefly has two valid secrets after every rotation. That's the intended tradeoff (availability over a tighter revocation window) — the UI still nudges toward deprecating promptly once a key crosses 90 days (`rotate_soon`), same threshold as before.
- `api_keys.token_hash`/`token_prefix`/`rotated_at`/`last_used_at` columns still exist (SQLite migrations here are additive-only) but are no longer read or written going forward; `system_keys` is the source of truth.

## Not done yet

- No proactive notification (email/Slack) when a key nears 90 days or when a rotate leaves a system with a stale second key — the console still only surfaces it passively, same gap as before this change.
- No automatic expiry: a deprecated key sits there until someone deletes it by hand, and an active key never expires on its own regardless of age.
