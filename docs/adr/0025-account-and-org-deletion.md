# ADR-0025: Deleting an account, and deleting an organization

## Status

accepted — 2026-09-18. Unblocks the Data safety form in ZUR-17
(`docs/play-console-runbook.md`). Touches ADR-0009 (Polar), ADR-0016 (signed
decisions) and ADR-0019 (legal pages), none of them reversed.

## Context

Google Play requires that an app which lets people have accounts also lets them
delete one, through a URL reachable **without signing in**. Quirna has no such
path. The only deletion that exists is `DELETE /v1/dashboard/users/:id`, which
an org admin calls on somebody else, and the privacy policy tells users to ask
by email. Both are real, neither is what Play asks for, and the email route is
a common rejection reason.

Two different things hide under "delete my account", and conflating them is how
this gets built wrong:

- **A person leaving.** They stop being an approver. The organization, its
  policies and its history carry on without them.
- **An organization closing.** The subscription has to stop, and everything
  belonging to that org goes away.

Only the first is Play's requirement. The second is the one with money in it,
and the one a customer means when they say they want their data gone.

## Decision

**One machine, two entry points, thirty days of grace.**

Neither deletion happens on the click. A request writes
`deletion_requested_at`, `deletion_requested_by` and `delete_after`
(request + 30 days) on the row. Until `delete_after` passes the Console shows a
persistent banner with a **Cancel deletion** button, and everything keeps
working. A worker on the existing scheduler — the one already retrying
callbacks — purges whatever is past its date.

Thirty days is not a cooling-off period for us. It is the window in which a
person who was locked out, or an admin acting in anger, or a mistake, can be
undone without a support conversation we have no staff for.

### The subscription is cancelled at the end of the period, not at the click

When an org deletion is requested, the server calls Polar with
`PATCH /v1/subscriptions/{id}` and `cancel_at_period_end: true`. No renewal, no
new charge, and service continues for the period already paid. Cancelling the
deletion inside the grace window reverses it on the same endpoint.

Revoking immediately was rejected: it charges for days nobody gets, and undoing
it means a new checkout.

This needs no new configuration. `pushSeats` in `apps/api/src/billing.ts`
already PATCHes that endpoint to move seats, so the access token's
`subscriptions:write` scope is the one the product already depends on —
recorded as a production check on ZUR-28.

### The public page lives on the Console, not the site

`console.quirna.com/delete-account` — a static page in `apps/dashboard/public`,
so it renders for a signed-out visitor with no session and no API call. It
explains what deletion does, what the thirty days mean, what survives, and
links to the Console for the person to actually do it. That URL is what goes in
Play's Data safety form.

The site (`quirna.com`) stays out of it. The mechanism belongs where the
account lives.

### Leaving anonymizes the person; it does not rewrite the evidence

A person deleting their own account has their email, name and device rows
destroyed, their sessions revoked, and their user row kept with its id and a
`deleted_at`, rendering everywhere as "Deleted user". The id stays because
decisions point at it, and a decision whose approver cannot be resolved is a
worse record than one naming someone who has left.

**What we cannot do, and will say plainly:** a signed decision payload contains
the approver's email at the moment of signing (ADR-0016), and the signature
covers it. We cannot remove an email from a payload that has already been
signed without destroying the signature, and the signature is the product.
Signed payloads are therefore kept verbatim, and `quirna.com/privacy` says so
in as many words rather than implying a deletion we do not perform.

When the whole organization is purged, this stops being a tension: the
decisions go with it. An org that wants its record should export it before the
thirty days run out (ADR-0017), and the reminder email says so.

### Guards

- The last admin of an organization cannot delete only themselves. They hand
  the role over first, or they delete the organization. Anything else leaves an
  org nobody can administer.
- Since [ADR-0028](./0028-organization-owner.md), only the Owner may ask to
  close the organization, and the Owner cannot delete their own account until
  they transfer ownership. Any Org admin may still cancel a pending closure.
- A pending deletion blocks a new checkout for that org until it is cancelled.
- Requesting is not the same as confirming: the request is made in the Console
  by a signed-in person, and confirmed from a link mailed to that address.

### Who hears about it

At request: the requester, and — for an org deletion — every admin, because one
admin closing the company's account is exactly the event the others should not
learn about on day 31. At day 23, a reminder naming the date and linking to the
evidence export. At purge, a final confirmation.

## Consequences

Play gets a URL that satisfies its policy, and the honest answer to "can users
request deletion" becomes yes.

The 30 days mean deletion is not instant, which some privacy regimes read as a
retention period rather than a deletion. It is disclosed on the page and in the
policy; a user who wants it gone sooner still has to write to us, and that
escape hatch stays.

Backups are untouched by any of this. `docs/backup-runbook.md` keeps hourly
snapshots, and a purged org lives on in them until they roll off. The privacy
policy already says copies can remain in backups; that sentence is now load
bearing and should not be edited away.
