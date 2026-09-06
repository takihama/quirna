# Checkpoint mobile

Expo Router app that implements the Claude Design canvas for Checkpoint approvals. Decisions and rationale: [`../../docs/mobile-design.md`](../../docs/mobile-design.md).

```bash
cp .env.example .env          # EXPO_PUBLIC_API_URL = http://<your LAN IP>:3000
bun run start                 # from this folder, or `bun run mobile` at the repo root
bunx tsc --noEmit             # typecheck
```

## Layout

```
src/
  app/                 expo-router routes (no tab bar; Pending is home)
    _layout.tsx        fonts, prefs, auth, Launch overlay, notification taps
    (app)/             index (Pending), activity, settings
    approval/[id].tsx  request detail + receipt
    login / setup-pin / change-pin
  screens/             one component per canvas screen
  components/          ui.tsx (Card, chips, buttons, toggle), request-card, hold-button, confirm-pin, pin-pad, logo
  theme/               tokens.ts (canvas palette), fonts.ts (Instrument Sans / JetBrains Mono)
  i18n/strings.ts      en / es / pt
  utils/               api, prefs (theme + language), auth, pin, biometrics, push, approval-copy
```

## Rules

- Colors come from `useTokens()`; text styles from `sans()` / `mono()`. No literal hex in screens except the canvas exceptions already in `tokens.ts`.
- Copy comes from `usePrefs().t`. Add a key to all three languages.
- Nothing is decided from a notification. The decide path is hold → biometric (passcode fallback) → challenge → decide.
- Expo Go 54 only; see `AGENTS.md` for version constraints.
