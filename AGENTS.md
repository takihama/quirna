# Agent notes

Before changing code, read [`docs/architecture.md`](./docs/architecture.md) — where code goes,
the layering in `apps/api`, the result/error conventions, tests, and the checklists for adding
an endpoint, a migration or an env var.

Before changing product behavior, read:

- [`CONTEXT.md`](./CONTEXT.md) — domain language (Organization, Approval Request, Policy, Tier, …)
- [`docs/product-shape.md`](./docs/product-shape.md) — product, auth, dashboard, and local-dev decisions
- [`docs/approval-flow.md`](./docs/approval-flow.md) — create → push → decide → webhook / wait
- [`docs/mobile-design.md`](./docs/mobile-design.md) — the phone follows the Claude Design canvas; every UI/API decision it forced
- [`docs/adr/0001-slack-approval-creation.md`](./docs/adr/0001-slack-approval-creation.md) — Slack / public API create requests, never decide them
- [`docs/adr/0002-desktop-console.md`](./docs/adr/0002-desktop-console.md) — the desktop console follows its canvas: quorum paths, conditions, environments, roles, systems, settings
- [`docs/adr/0008-public-site.md`](./docs/adr/0008-public-site.md) — the public site (`apps/site`, quirna.com) follows its canvas; its walkthrough copy is deliberately not the real API; waitlist endpoint
- [`docs/adr/0010-bun-native-http.md`](./docs/adr/0010-bun-native-http.md) — Bun.serve + in-house router, no web framework; when to revisit
- [`docs/adr/0014-signed-evidence-export.md`](./docs/adr/0014-signed-evidence-export.md) — one platform key signs every export, `kid` on every record, retired keys stay in JWKS forever; records are never deleted
- [`docs/adr/0018-observability-sin-proveedor.md`](./docs/adr/0018-observability-sin-proveedor.md) — no observability vendor before GTM: structured logs on stdout via `log.ts`, `audit()` is not the debug log; uptime and mobile crashes deferred
- [`docs/adr/0022-dark-redesign.md`](./docs/adr/0022-dark-redesign.md) — the three "Dark New" canvases; shared palette and type; which side won where a canvas and an earlier ADR disagreed (no waitlist, pricing follows `plans.ts`, ZUR-23's audit settings stay out)
- [`docs/adr/0028-organization-owner.md`](./docs/adr/0028-organization-owner.md) — one Owner per org (a pointer, not a Role): only they see Billing, close the org or transfer it; set at signup
- [`docs/adr/0029-console-record-and-restyle.md`](./docs/adr/0029-console-record-and-restyle.md) — the Console's Record page, Instrument Sans + rounded corners, Settings admin-only, export on Record; what the canvas drew that we don't hold stays out
- [`docs/adr/0019-legal-pages.md`](./docs/adr/0019-legal-pages.md) — Terms/Privacy on quirna.com; they describe what the code actually collects, so a new processor or retention change updates `privacy.html` in the same PR
- [`docs/adr/0030-servidor-mcp.md`](./docs/adr/0030-servidor-mcp.md) — `@quirna/mcp`: two tools, never one more; `isError` means the tool could not run, never that the answer was no — every unauthorized outcome fails closed in the text, opening with `NOT AUTHORIZED`; that text is public surface

**Infrastructure and security.** [`docs/adr/0027-seguridad-del-vps.md`](./docs/adr/0027-seguridad-del-vps.md) is the living record of how the production VPS is secured: who can reach what, how each layer is configured, and which credentials exist. It is also where to answer "how is X set up?". Rules:

- Any change to the VPS, Coolify, Traefik, the firewalls (UpCloud or host), SSH, Tailscale, Cloudflare, or any credential or user updates ADR-0027 **in the same PR**. A change made from a panel with no code gets its own PR that updates the ADR, the same day.
- Every rule in ADR-0027 has a check in `scripts/security-scan.sh`. A new rule means a new check in the same PR.
- The server is the source of truth. Before repeating something from the ADR as fact, run `scripts/security-scan.sh` or check the host. If they disagree, fix the ADR.

Mobile Expo version constraints: [`apps/mobile/AGENTS.md`](./apps/mobile/AGENTS.md).

**Reviewing a change.** [`docs/review-checklist.md`](./docs/review-checklist.md) lists the business rules the ADRs set that a diff can break; `.github/workflows/pr-review.yml` checks every PR against it. An ADR that sets such a rule adds its line to the checklist in the same PR.

Checks: `bun run check` (Biome), `bun run typecheck`, `bun run typecheck:mobile`, `bun test`.
