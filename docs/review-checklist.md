# Review checklist — the rules a diff can break

The business rules the ADRs already decided, in one place, so a reviewer (a
person, `/code-review`, or `.github/workflows/pr-review.yml`) can check a diff
against them. Each rule names the ADR that owns it; the ADR wins if they ever
disagree, and the fix is to correct this file.

**Keeping it current:** an ADR that sets a rule a diff could break adds a line
here in the same PR. A rule that is only history (a decision already carried
out, a GTM plan) does not belong here.

Only flag what the diff actually breaks. "This file is near a rule" is not a
finding.

## Product invariants

1. **Approvals are decided only on the phone.** Hold → biometric (Passcode
   fallback) → challenge nonce → decide. The Console, Slack and the public API
   create and read Approval Requests; none of them decides one, and nothing
   may add a path that does.
   — [ADR-0001](./adr/0001-slack-approval-creation.md), [ADR-0002 §1](./adr/0002-desktop-console.md), [`product-shape.md`](./product-shape.md)
2. **The caller never chooses who approves.** Approvers, quorum and expiry come
   from the org's Policy. A caller may only *raise* `tier`; the resolved Policy
   sets the floor. Never accept `approvalsRequired`, approvers or timeouts from
   a caller, an agent or an MCP tool.
   — [ADR-0001](./adr/0001-slack-approval-creation.md), [ADR-0030](./adr/0030-servidor-mcp.md), [`product-shape.md`](./product-shape.md)
3. **Never fail open.** Over a plan limit the request is still created and
   still waits for a human; it is never auto-approved. `past_due` never blocks
   a request. Only the abuse ceilings refuse, with a `429` that says it is not
   a billing limit.
   — [`product-shape.md`](./product-shape.md) (Plan ladder), [ADR-0009](./adr/0009-monetizacion-y-cuenta-apple.md)
4. **`plans.ts` is the only place that answers "what may this org do".** No
   plan checks in the phone or the Console; they display what the API reports.
   — [`product-shape.md`](./product-shape.md)
5. **Roles are exactly `admin | policy_admin | approver | auditor | viewer`.**
   The Owner is a pointer on the org, not a sixth Role; only the Owner sees
   Billing, closes the org or transfers it.
   — [ADR-0002 §6](./adr/0002-desktop-console.md), [ADR-0028](./adr/0028-organization-owner.md)

## Evidence

6. **Decisions are signed when written, and the exact signed bytes are
   stored.** Nothing re-signs, re-serializes or rewrites a stored record.
   — [ADR-0016](./adr/0016-signed-decision-records.md)
7. **Records are never deleted.** Leaving or closing an org anonymizes the
   person; it does not rewrite the evidence.
   — [ADR-0014](./adr/0014-signed-evidence-export.md), [ADR-0025](./adr/0025-account-and-org-deletion.md)
8. **Every signed record carries its `kid`, and the JWKS keeps publishing every
   key that ever signed**, retired ones included.
   — [ADR-0014](./adr/0014-signed-evidence-export.md), [ADR-0016](./adr/0016-signed-decision-records.md)
9. **Org-level audit rows land in the customer's signed export.** Internal
   signals for us (fair use, ops) are logs or emails, not audit events.
   — [`product-shape.md`](./product-shape.md), [ADR-0018](./adr/0018-observability-sin-proveedor.md)

## MCP server and SDK (public surface)

10. **`@quirna/mcp` has two tools, never one more.**
    — [ADR-0030](./adr/0030-servidor-mcp.md)
11. **`isError` means the tool could not run, never that the answer was no.**
    Approved, rejected, expired, cancelled and pending are successful calls.
    Every unauthorized outcome fails closed in the text, which opens with
    `NOT AUTHORIZED`.
    — [ADR-0030](./adr/0030-servidor-mcp.md)
12. **The tools' text is public surface.** It lives only in
    `packages/mcp/src/outcome.ts`; changing it is a product change and needs a
    `CHANGELOG.md` entry.
    — [ADR-0030](./adr/0030-servidor-mcp.md)
13. **Published packages are self-contained.** `packages/sdk` and
    `packages/mcp` depend on nothing outside their own directory (the mirror
    only receives that directory). A version bump moves `package.json`, the
    `CHANGELOG.md` heading, and for the MCP `SERVER_VERSION` and `server.json`.
    — [ADR-0020](./adr/0020-sdk-release.md), [ADR-0030](./adr/0030-servidor-mcp.md)
14. **The SDK owns the wire contract**; `packages/shared` re-exports it.
    — [ADR-0012](./adr/0012-sdk-publishing.md)

## Public claims

15. **Public copy describes what the code does today** — the site, READMEs,
    legal pages, store listings. A diff that changes behavior checks the copy
    that describes it; a diff that changes copy checks the code. The site's
    walkthrough payloads are the one exception: they are marketing, not API
    docs.
    — [ADR-0019](./adr/0019-legal-pages.md), [ADR-0022 §3](./adr/0022-dark-redesign.md), [ADR-0008 §2](./adr/0008-public-site.md), [ADR-0032 §5](./adr/0032-presencia-publica-afuera.md)
16. **The tagline is "Nothing moves until someone says yes."** Exactly that
    wording wherever it appears.
17. **Prices on the site follow `apps/api/src/plans.ts`.**
    — [ADR-0022](./adr/0022-dark-redesign.md)
18. **`privacy.html` changes in the same PR** as a new processor, new data
    collected, or a retention change.
    — [ADR-0019](./adr/0019-legal-pages.md)

## Infrastructure and security

19. **Any change to the VPS, Coolify, Traefik, firewalls, SSH, Tailscale,
    Cloudflare or a credential updates ADR-0027 in the same PR**, and a new
    rule there gets a check in `scripts/security-scan.sh`.
    — [ADR-0027](./adr/0027-seguridad-del-vps.md)
20. **Never in a log line:** query strings, request bodies, Approval Request
    payloads, secrets, full tokens, prospect emails. Ids and counts only.
    `audit()` is not the debug log.
    — [ADR-0018](./adr/0018-observability-sin-proveedor.md)
21. **A dev-only flag that weakens security is refused in production** by
    `boot-guard.ts`.
    — [`architecture.md` §9](./architecture.md)
22. **Deploys are a button.** Nothing merged may make a push deploy on its own.
    — [ADR-0023](./adr/0023-deploy-is-a-button.md)

## Architecture

23. **`Bun.serve` + the in-house router; no web framework.**
    — [ADR-0010](./adr/0010-bun-native-http.md)
24. **SQLite stays**; new tables and columns go through a migration at the
    end of `MIGRATIONS`.
    — [ADR-0021](./adr/0021-quedarse-en-sqlite-indices-y-backups.md), [`architecture.md` §9](./architecture.md)
25. **Adding an endpoint, a column or an env var follows the checklists** in
    [`architecture.md` §9](./architecture.md) (shared type, domain test, HTTP
    test, rate limit if unauthenticated, `.env.example`, …).
