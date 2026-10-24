# ADR-0024: The app icon is the in-app mark, drawn by a script

## Status

accepted — 2026-09-18. Closes ZUR-49, which blocked the Android build in
ZUR-17. Extends ADR-0022: the dark redesign restyled every screen and left the
launcher icon untouched.

## Context

Everything the stores and the launcher showed was still the Expo template.
`assets/images/icon.png` was the blue chevron on a grid; `splash-icon.png` was
byte-for-byte identical to `expo-logo.png`, so the splash screen displayed
Expo's logo. Seven more template files sat unreferenced next to them.

Meanwhile the mark already existed, twice: `src/components/logo.tsx` draws a
solid rounded square with an outlined square inside it, and
`apps/site/public/favicon.svg` draws the same figure. Neither had ever been
exported to a PNG.

## Decision

**One drawing, rendered by `apps/mobile/scripts/generate-icons.ts`.** The
script holds the geometry and the palette (from `src/theme/tokens.ts`) and
writes all nine assets: the iOS/legacy icon, the three Android adaptive layers,
both splash variants, the web favicon, and the two Play listing files under
`assets/store/`.

The icon is generated rather than drawn by hand so it cannot drift from the
logo the app renders on its own lock screen. Changing the mark means editing
one file and re-running one command.

Rendering goes through headless Chrome. The repo has no image toolchain — no
ImageMagick, no `sharp`, no `cairosvg` — and Chrome is already the renderer the
project uses for screenshots (ADR-0022). `CHROME_PATH` overrides the macOS
default path.

### The one deliberate deviation: the glyph opens from 32.7% to 46%

`Logo` sizes the inner square at 32.7% of the tile with a 2.5% stroke. That is
correct for a 104pt mark on a screen and wrong for an icon: a launcher draws
the tile at 36-48px, where a 33% ring with a 1px stroke reads as a smudge.
Rendered side by side at 160/96/56/36px, 46% with a 3% stroke is the first
ratio that still reads as the mark at 36px.

The in-app `Logo` is **not** changed. It is a different context at a different
size, and the design canvas is right about it.

### What the platforms are handed

- `icon.png` is full bleed, 1024×1024, no rounded corners: iOS and Play apply
  their own mask, and baking corners in would round them twice.
- The Android foreground keeps the glyph inside the middle two thirds of the
  canvas — the only region the adaptive mask promises to show.
- The monochrome layer is the same glyph in white; Android keeps only its
  alpha.
- The splash ships a light *and* a dark tile. The plugin already declared a
  `#0B0D12` dark background with no image for it, which would have drawn the
  near-black `#16130F` tile on near-black paper.

## Consequences

The icon is now reproducible, versioned and tied to the component it came
from, and ZUR-49 no longer blocks the Play build.

It is also a placeholder with a decision behind it, not a logo: nobody has
designed a Quirna wordmark. ZUR-39 (the Slack bot's grey placeholder) is the
same gap and is closed by uploading `assets/store/icon-512.png` in Slack's
UI — the file cannot go in the manifest. Steps live in
[`docs/slack-app-icon.md`](../slack-app-icon.md). If a real identity arrives
later, it replaces the geometry in one script and every asset follows.

## Addendum — 2026-10-24: the Icon Composer package

The PNG pass above missed one template file: `apps/mobile/assets/expo.icon`,
the Icon Composer package, still held Expo's blue automatic-gradient fill, the
Expo symbol and its grid. Nothing referenced it yet, but iOS 26 builds would
have used it the moment `ios.icon` pointed there.

ZUR-49 now covers it too: `generate-icons.ts` writes the package (a solid
`#16130F` fill and one layer, `Assets/mark.svg`, the same glyph in cream; no
translucency or shadow) as plain text, no Chrome needed, and `app.json` sets
`ios.icon` to it. The top-level `icon` and the Android adaptive layers stay as
the PNG fallbacks.
