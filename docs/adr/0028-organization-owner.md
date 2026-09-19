# ADR-0028: An Organization has one Owner, who holds Billing and closing it

## Status

accepted — 2026-09-19. Revises the role table in [ADR-0002](./0002-desktop-console.md) §6
and who may close an org in [ADR-0025](./0025-account-and-org-deletion.md).

## Context

Every Org admin could do everything: change the plan, open the payment portal,
close the organization. The new Console canvas ("Quirna Console Dark New")
puts Billing and Settings behind the admin line, and the user asked for one
step further: Billing and the org's fate belong to one person, the one who
signed up, "assigned once at the start and already an admin".

The operational parts of Settings — Slack, Environments, approval defaults —
are day-to-day admin work, and locking them to a single person would make that
person a bottleneck for no gain.

## Decision

### The Owner is a pointer, not a sixth Role

`orgs.owner_user_id` names one User of the org. The Owner's `users.role` is
always `admin`; everything an Org admin can do, the Owner can do. On top of
that, only the Owner may:

| What | Route |
| --- | --- |
| See Billing, start a checkout, open the payment portal | `POST /v1/dashboard/billing/checkout`, `…/portal`; `billing` in the overview and `/plan` is `null` for everyone else |
| Ask to close the organization | `POST /v1/dashboard/org/deletion` |
| Hand the organization on | `POST /v1/dashboard/org/owner` `{ user_id }` (new) |

A Role would have meant a sixth value in every `role` switch — eligibility,
seats, the phone, the SDK types — for a difference that only the Console and
three routes care about. `route(handler, "owner")` in `routes/dashboard.ts`
names the guard where the route is registered, like `"admin"` and
`"policyAdmin"`; `permissions()` returns `owner` next to them, so the Console
reads it from the overview.

Cancelling a pending closure stays open to every Org admin. Stopping something
irreversible should never wait on one person.

### Set once, moved only by the Owner

- **Signup**: the first Org admin to join an org claims it (`createInvite` →
  `claimOwnershipIfUnowned`). That is the person who signed up, in every org
  created through signup; an org made through `/v1/admin/orgs` gets its first
  invited admin.
- **Transfer**: the Owner picks another living Org admin who is not deleting
  their account. The old Owner stays an Org admin. Written to the audit log as
  `org.ownership_transferred`.
- **Nothing else moves it.** There is no "promote to owner" for other admins
  and no second owner. The canvas draws "Owners: Jordan Reyes · Marcus Vogel";
  the Console shows one name, because two owners is two people who can each
  close the company's account alone.

### The Owner cannot be left behind

While they hold the org, the Owner cannot be demoted (`updateUserRole`), be
deleted by another admin (`deleteUser`), or delete their own account
(`requestDeletion`). Each answers 409 with the way out — transfer first, or
close the org. The "last admin" checks stay as the fallback for an org without
an owner.

### Existing organizations

Migration `021_org_owner` sets each org's Owner to its oldest living admin by
`created_at`. Production had one organization when this shipped, whose only
admin signed it up.

## Consequences

- Console: Billing is in the rail only for the Owner, and `?plan=team` or a
  Polar return lands anyone else on Policies. Settings → Organization shows the
  Owner's name to admins, and "Transfer" to the Owner. "Delete my account" is
  disabled for the Owner with the reason; "Delete this organization" appears
  only to the Owner, or to any admin while a closure is pending.
- `CONTEXT.md` gains **Owner**; **Admin** no longer tells people to avoid the
  word.
- No change to the phone, the SDK or the public API.
