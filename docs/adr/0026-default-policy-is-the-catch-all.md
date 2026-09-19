# ADR-0026: The default Policy is the catch-all; there is no deny-all rule

## Status

accepted — 2026-09-18. Records behavior that already shipped (signup,
`resolvePolicy`); nothing in the code changes. Builds on ADR-0002 (Kind Policy
resolution order).

## Context

The question came up as: "if a request matches no Policy, does it do nothing?
Should every new org get a basic one-approval Policy, with a block-everything
rule under it?"

The answer was already in the code, but only spread across `signup.ts`,
`policy.ts` and a line in `docs/product-shape.md`. Nothing said it was a
decision, and no test pinned it for a freshly signed-up org.

## Decision

1. **Every Organization a customer creates has a default Policy.**
   `completeSignup` (OTP and Google sign-in both go through it) creates the
   `default` Group, puts the first Admin in it, and sets the default Policy to
   one approval, requester may not approve, 4 h expiry.
2. **The default Policy is the catch-all.** `resolvePolicy` tries the Kind
   Policy for (kind, environment), then (kind, any environment), then the org
   default. The default has no Condition, so whatever falls through to it always
   waits for a human; it is never Auto-approved. Quorum is clamped to ≥ 1.
3. **No deny-all rule under it.** Anything under the catch-all is unreachable.
   Putting it *instead* of the catch-all would refuse every new kind a System
   sends until someone writes a Policy for it; that breaks integrations without
   making anything safer, since the default already stops the action until a
   person says yes.
4. **Deny is what happens when there is nobody to ask.** With no default Policy,
   a Group that doesn't exist, or a Group with no member who may approve,
   `resolvePolicy` refuses and the Approval Request is not created ("refuse to
   page nobody"). The Group the default names cannot be deleted (409).
5. **The Operator API is the one path without a default.** `POST
   /v1/admin/orgs` only inserts the org; the operator sets the Group and default
   Policy in later calls. Until then the org refuses every request (point 4),
   so it is closed, not open. It stays that way on purpose.

## Consequences

- "Nothing moves until someone says yes" holds for kinds nobody configured.
- Auto-approval only happens where an admin wrote a Kind Policy with a
  Condition that didn't match — never by omission.
- `signup.test.ts` pins points 1 and 2 for a fresh org;
  `approvals.test.ts` ("create fails without default policy") pins point 4.
