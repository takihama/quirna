# Agent notes

Before changing product behavior, read:

- [`CONTEXT.md`](./CONTEXT.md) — domain language (Organization, Approval Request, Policy, Tier, …)
- [`docs/product-shape.md`](./docs/product-shape.md) — product, auth, dashboard, and local-dev decisions
- [`docs/approval-flow.md`](./docs/approval-flow.md) — create → push → decide → webhook / wait
- [`docs/mobile-design.md`](./docs/mobile-design.md) — the phone follows the Claude Design canvas; every UI/API decision it forced
- [`docs/adr/0001-slack-approval-creation.md`](./docs/adr/0001-slack-approval-creation.md) — Slack / public API create requests, never decide them
- [`docs/adr/0002-desktop-console.md`](./docs/adr/0002-desktop-console.md) — the desktop console follows its canvas: quorum paths, conditions, environments, roles, systems, settings

Mobile Expo version constraints: [`apps/mobile/AGENTS.md`](./apps/mobile/AGENTS.md).

Checks: `bun test` and `bun run typecheck:mobile`.
