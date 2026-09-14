# ADR-0015: The Slack app is distributed by OAuth install, not through the App Directory

## Status

accepted — 2026-09-12

## Context

The production Slack app (created 2026-09-10 from
[`docs/slack-app-manifest.json`](../slack-app-manifest.json)) is installed in
exactly one workspace — ours. Before onboarding anyone else, there are two ways
a second workspace could get it, and they are not small variations of each
other:

1. **Direct OAuth install.** We hand the customer an install URL; their
   workspace owner approves the scopes; Slack redirects to
   `/v1/slack/oauth/callback` and we store the bot token. This already works —
   `buildSlackInstallUrl` builds the URL, `POST /v1/admin/slack-install-link`
   issues it, and the callback is live in production.
2. **Slack App Directory.** Public listing, which means Slack's review:
   privacy policy, support channel, security questionnaire, a "Add to Slack"
   landing page, and an unpredictable turnaround. In exchange, discoverability
   inside Slack itself.

The forcing question is whether App Directory discoverability is on the path to
our next ten customers. [ADR-0013](./0013-gtm-self-serve-sin-icp.md) says the
motion is self-serve *and* that we do not know who the customer is yet. A
directory listing is a distribution channel optimized for people searching
Slack's catalogue for a category — which presumes a category we have not
established, aimed at a buyer we have explicitly declined to name.

## Decision

**Each customer installs the app themselves through the same OAuth flow that
already exists. No App Directory submission.**

The install link is per-Organization by construction: `buildSlackInstallUrl`
encodes `org_id` and `default_kind` into the OAuth `state`, so the callback
knows which Quirna org the workspace belongs to. That is the piece a directory
listing would actually break — a generic "Add to Slack" button from Slack's
catalogue has no `state` and no org to attach to, so going public later means
building a self-serve association flow first (install → land on Quirna → pick
or create your org), not just filling in a review form.

That flow is worth building when there is demand for it. It is not worth
building before the first external workspace exists.

## Consequences

- **An org Admin connects their own workspace from the Console** — closed
  2026-09-13 (ZUR-38). `POST /v1/dashboard/slack/install-link` calls the same
  `buildSlackInstallUrl`, but takes `org_id` from the session instead of the
  body, so an admin cannot issue a link for an org that is not theirs. The
  Console's Settings page gains a Slack card: the workspaces already connected
  and a "Connect Slack" button that opens the link. `GET /v1/dashboard/overview`
  carries a `slack` field, `null` for anyone who is not an admin.

  This was the part that contradicted
  [ADR-0013](./0013-gtm-self-serve-sin-icp.md): Slack is the product's main way
  in, and while the only install path was an email request, most of the signal
  the Free tier is supposed to produce never got made. Until 2026-09-13 one of
  us had to pull the operator token out of Coolify and issue a link by hand.

  `POST /v1/admin/slack-install-link` stays, with its `org_id` in the body: it
  is how support repairs an install for someone who cannot reach their Console,
  and how the canvas org gets seeded.
- **The app stays unlisted, which is not the same as private.** Anyone holding
  an install URL can install it. The URL carries a signed `state` tied to one
  org, so a leaked link is an unwanted workspace attached to *that* org, not a
  general breach — but links should be treated as semi-secret and issued per
  customer.
- **The manifest is the source of truth for app config**, and it has to stay in
  step with `apps/api/src/slack.ts`. This already went wrong once: the
  `request_approval` message shortcut was implemented in the interactivity
  handler and never declared in the manifest, so the third entry point from
  [ADR-0006](./0006-slack-full-flow.md) silently could not fire in production.
  Adding a Slack-side capability means editing both.
- **Slack's own "Reinstall to Workspace" button still does not work for this
  app**,
  and the failure is confusing enough to write down. `handleSlackOAuthCallback`
  requires a `state` *we* issued (`consumeInstallState`), because that is what
  carries the `org_id`. Slack's button builds its own authorize URL with no
  state of ours, so the callback stops at "Missing code or state" and no
  integration row is written — after which `/quirna` fails with Slack's generic
  "the app did not respond", which looks nothing like the actual cause. Always
  install through a Quirna-issued link — which, since ZUR-38, means the
  Console's own "Connect Slack" button. Confirmed the hard way on 2026-09-12.
- **Installing through the link is also the repair** for a workspace registered
  by hand through `POST /v1/admin/slack-integrations`. Those rows carry their
  own `signing_secret` — the old dev app's — and every signature check fails
  with a 401 that Slack again reports as "did not respond". The OAuth path
  rewrites `signing_secret` to `""`, so it falls back to the app's global
  secret, and writes a real `bot_token` at the same time.
- **Revisit when:** a prospect asks for the directory listing by name, issuing
  links by hand becomes the reason onboarding is slow, or we decide to court
  inbound from inside Slack. The prerequisite is the install→org association
  flow described above, not the review itself.
- Nothing here blocks the App Directory later. Not submitting is reversible;
  the only cost of waiting is discoverability we currently have no way to use.
