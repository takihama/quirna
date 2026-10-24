# Slack app icon (ZUR-39)

The production Slack app still shows Slack's grey placeholder until someone
uploads the Quirna mark by hand. The icon cannot be set from
[`slack-app-manifest.json`](./slack-app-manifest.json) — Slack's manifest has
no icon field — so this file is the runbook for that one UI step.

## Asset

| What | Where |
| --- | --- |
| File | [`apps/mobile/assets/store/icon-512.png`](../apps/mobile/assets/store/icon-512.png) |
| Size | 512×512 PNG, opaque RGB |
| Field | `#16130F` (matches `display_information.background_color` in the manifest) |
| Mark | Hollow rounded square, stroke `#F6F4F0` — same figure as [`apps/site/public/favicon.svg`](../apps/site/public/favicon.svg) |

Source of truth for the mark is the site favicon. The store PNG is produced by
[`apps/mobile/scripts/generate-icons.ts`](../apps/mobile/scripts/generate-icons.ts)
(ADR-0024): same dark field and cream frame, with the inner square opened to
46% of the tile so it still reads at the 36–48px Slack draws in a channel. Do
not invent a second logo for Slack. Do not upload a lettermark, a gradient, or
the Expo template under `apps/mobile/assets/expo.icon` (that leftover is
ZUR-49, a separate PR).

## Upload steps (Daniel, Slack login required)

1. Open <https://api.slack.com/apps> and select the **production** Quirna app
   (the one wired to `api.quirna.com`, not the dev app).
2. Left sidebar → **Basic Information**.
3. Scroll to **Display Information**.
4. Under **App icon & Preview**, click the existing placeholder (or
   **+ Add App Icon**) and choose
   `apps/mobile/assets/store/icon-512.png` from this repo.
5. Confirm **Background Color** is `#16130F` (already in the manifest; change
   it only if Slack cleared it).
6. Click **Save Changes** at the bottom of Display Information.
7. Smoke-check in a connected workspace: the bot avatar in a channel card and
   in an approver DM should show the cream frame on the dark field, not the
   grey silhouette. Existing messages keep the old avatar until Slack refreshes
   them; a new `/quirna` request is enough to verify.

Editing this repo alone never reaches Slack. After a future mark change, re-run
`bun run scripts/generate-icons.ts` from `apps/mobile`, commit the PNGs, merge,
then repeat steps 1–7.

## Done when

- [ ] `icon-512.png` is uploaded on the production Slack app
- [ ] A fresh request in a test channel shows the Quirna mark, not the grey
      placeholder
