# Mobile app follows the Claude Design canvas

Source of truth for the phone UI: the Claude Design project
`3e320642-3456-4f86-ad26-ff956450302b`, file `Approvals.dc.html`
(https://claude.ai/design/p/3e320642-3456-4f86-ad26-ff956450302b?file=Approvals.dc.html).
This ADR records every technical decision taken to implement it in `apps/mobile`
and the API/SDK changes it forced. Read it before touching the phone, pushes, or
the approval payload. Domain words are in [`CONTEXT.md`](../CONTEXT.md).

## Status

accepted — 2026-09-05. **Visuals revised 2026-09-16** by
[`adr/0022-dark-redesign.md`](./adr/0022-dark-redesign.md): the phone now
follows `Approvals Dark New.dc.html`. The decide flow, data model and
endpoints below are unchanged; the Launch screen is hold-to-unlock, the
detail screen lost the "Identity verified" chip and the Approvals / Policy
rows, and the dark palette changed. Deviations listed at the end still apply.

## Screens on the canvas → routes

| Canvas screen | Route / file | Notes |
| --- | --- | --- |
| Launch (“Unlock”) | overlay in `src/app/_layout.tsx` → `screens/lock.tsx` | Shown whenever the app is signed in but locked (fresh start, back from background). Biometric prompt fires on mount; passcode sheet is the fallback. |
| Push notification | `utils/push.ts` + API `pushMessage()` | Title `Approval needed: <message>`, body `<requester> · <env> · N of M approvals collected`, subtitle `Expires in …`. Actions **Review** / **Later**. Tapping opens `/approval/:id`. Android: one notification channel per tier (`approvals-<tier>`) so a critical request rings/vibrates more insistently than routine — see "Push notifications" below. |
| Pending | `(app)/index.tsx` → `screens/pending.tsx` | Home. No tab bar (the canvas has none): two icon buttons push Activity and Settings. Polls every 4 s, countdowns tick every 1 s. |
| Request detail | `approval/[id].tsx` → `screens/approval-detail.tsx` | Header chip = tier. “Requested by” card, “Exact parameters” card, hold-to-confirm footer. |
| Approval recorded | `Receipt` inside `approval-detail.tsx` | Full-screen overlay after a decision; “Back to requests” pops. |
| Activity | `(app)/activity.tsx` → `screens/activity.tsx` | `GET /v1/activity`, filters All / Approved / Rejected / Expired, grouped Today / Yesterday / date. |
| Settings | `(app)/settings.tsx` → `screens/settings.tsx` | Avatar, `Role · Org`, push toggle, Language, Appearance, Sign out, Terms / Privacy, version. |
| OS biometric prompt | `expo-local-authentication` | Real OS UI; not drawn by us. |

Screens the canvas does **not** draw (enroll, passcode setup/change) reuse the
Launch composition (`components/gate-screen.tsx`): mark, wordmark, form on paper.

## Visual system

- **Tokens** (`src/theme/tokens.ts`) are the canvas CSS variables verbatim, light
  and dark: `paper`, `card`, `solid`, `on-solid`, `ink`, `ok`, `ok-2`, `bad`,
  `crit`, `warn` and their `*-bg` tints. `ink(alpha)` reproduces
  `rgba(var(--ink-rgb), a)`, which the canvas uses for every grey.
- **Fonts**: Instrument Sans 400/500/600/700 and JetBrains Mono 400/500 from
  `@expo-google-fonts/*`, loaded with `expo-font` before the splash hides.
  React Native selects fonts by family, not weight, so `sans(600, 19, 1.25, -0.018)`
  maps to the `InstrumentSans_600SemiBold` family with size, line-height ratio
  and letter-spacing in em, mirroring the canvas `font:` shorthand 1:1.
- **Sizes and paddings** are copied from the canvas in px (card radius 20,
  border `ink 8%`, chips radius 8, buttons radius 15, section labels mono 10.5
  uppercase `.12em`, etc.). Shadows are approximated with RN shadow props.
- **Theme preference** (Match system / Light / Dark) and **language**
  (English / Español / Português) live in `utils/prefs.tsx`, persisted in
  SecureStore, exposed through `usePrefs()` → `{ tokens, t, lang, scheme }`.
  All copy goes through `src/i18n/strings.ts`; there are no hard-coded strings in
  screens.
- **Status bar** follows the resolved scheme. Splash background is paper
  (`#F6F4F0`, dark `#141312`); Android adaptive icon background is `solid`.

## Decide flow (changed from the previous ADR)

Canvas: hold **Approve**/**Reject** for 900 ms → OS biometric → receipt.

1. `HoldButton` sweeps a translucent fill over `HOLD_MS = 900`. Releasing early
   cancels. Completion triggers `verify()`.
2. `verify()` runs `LocalAuthentication.authenticateAsync` when the device has
   biometrics enrolled. On success it calls `POST /challenge` then `POST /decide`.
3. If biometrics are unavailable **or the prompt is cancelled**, the passcode
   sheet (`ConfirmPin`) opens. A correct passcode signs the decision instead.
   This is the “Use PIN” affordance from the Android prompt on the canvas.
4. Success shows the `Receipt` overlay (Approved / Rejected, action, stamp
   `HH:mm:ss · d MMM yyyy`). The inbox cache drops the item immediately.

Consequence: the passcode is no longer asked **before** biometrics on every
decision (the previous ADR did). It stays mandatory at enroll because it is the
only fallback when Face ID / fingerprint fails or is missing, and it still
protects the Launch screen the same way. Server-side nothing changed: identity is
the session token; the challenge nonce proves a recent `POST /challenge`.

## Data the canvas needs that the API did not have

Added in migration `006_tier_environment_requester`; all additive, defaults keep
old rows valid.

| Field | Where | Rule |
| --- | --- | --- |
| `tier` (`routine` / `elevated` / `critical`) | `kind_policies.tier`, `org_default_policies.tier`, `approval_requests.tier` | Policy sets the floor. `CreateApprovalInput.tier` may **raise** it (`maxTier`), never lower it. Invalid values are 400. |
| `policy_name` | `approval_requests.policy_name` | Snapshotted at create from the Kind Policy name, or `"Default policy"`. Shown as the chip under each card. |
| `environment` | `approval_requests.environment` (`''` = none) | Free text from the caller (`"Production"`, `"Staging"`). Rendered next to the tier and in the parameters list; omitted when empty. |
| `requester_name` | `approval_requests.requester_name` | Caller-provided display name. Fallback: org User with that id/email → humanised email local part (`billing-agent@…` → `Billing Agent`) → raw id. |
| `devices.push_enabled` | `devices` | Settings toggle. Muting keeps the token so re-enabling needs no OS prompt. |

`Approval` and `WebhookBody` (`@quirna/shared`) now carry `tier`,
`environment`, `requester_name` (approval) / `requester_id` (webhook) and
`policy.name` / `policy.tier`. Webhook signatures cover the raw body, so adding
fields is backwards compatible for verifiers that ignore unknown keys.

### Why identifiers stay a string map

The canvas shows “Exact parameters” as label / value rows with a mono flag. We
did not add a separate `parameters` field: `identifiers` already is that list.
The phone humanises keys (`est_network_fee` → `Est network fee`) and decides
mono vs proportional with `looksMono()` (ids, hashes, addresses, amounts). It
then appends Environment, Approvals `n / m`, Policy and Expires in, which the
canvas lists explicitly.

### By-line

Canvas cards read `Treasury Agent · Treasury Vault`. Without a summary field we
render `requester_name · humanKind(kind)` (`Treasury Agent · Treasury withdraw`).
The “Requested by” card shows `humanKind(kind) · requester_id` as the meta line
and the green **Identity verified** chip, which is true by construction: every
request arrives through an authenticated org API key.

## New / changed endpoints

| Endpoint | Change |
| --- | --- |
| `POST /v1/approvals` | Accepts `tier`, `environment`, `requester_name` (all optional). |
| `GET /v1/approvals/:id/…` | Unchanged; payload richer. |
| `GET /v1/activity` (session) | Terminal requests where the user was nominated (group member) or decided, newest first, with `my_decision`. Limit 100. |
| `GET /v1/me` | Returns `user.name`, `user.role`, `org`, and `device.{push_enabled,push_registered}` for the Settings screen. |
| `POST /v1/devices` | `push_token` and/or `push_enabled`. Returns the device state. |
| `POST /v1/auth/signout` | Deletes the session and clears the device token. Idempotent; the phone calls it best-effort before wiping SecureStore. |
| `POST /v1/dashboard/policies/{default,kind}`, `POST /v1/admin/policies/*` | Accept `tier`. Dashboard modal also gained a Timeout (minutes) field. |

## Push notifications

- Sent on create **and after every non-terminal approve** so the copy
  “1 of 2 approvals collected” is true when the second approver reads it.
- Targets (`pushTargets`): devices of group members with a live session and
  `push_enabled = 1`, excluding users who already decided and the requester when
  the policy forbids self-approval.
- Android channel per tier — `approvals-routine` (DEFAULT importance, short
  buzz, `ok2` light color), `approvals-elevated` (HIGH, one buzz, `warn`
  light color), `approvals-critical` (MAX, longer repeated buzz, `crit`
  light color) — registered on boot (`configureNotifications`). Colors are
  the same hex `tierInk` uses in `theme/tokens.ts` (light scheme): it's the
  closest an OS notification gets to the canvas's tier-colored UI, since
  neither Android nor Expo's push API support per-message icon/accent
  tinting. Category `approval` with `review` / `later` actions is also
  registered on boot. The API sends `channelId: androidChannelForTier(tier)`
  (`@quirna/shared`; the mobile app keeps its own copy of the format
  string since it doesn't depend on that package), `categoryId: "approval"`,
  `priority: "high"` for critical tier.
- Tap handling: `getLastNotificationResponseAsync` on cold start plus
  `addNotificationResponseReceivedListener`; `later` is ignored. Both push
  `/approval/:id` only once the user is signed in; the Launch overlay still
  gates it.
- Expo Go: remote pushes are not supported on Android Expo Go since SDK 53 and
  need a dev build; polling keeps the inbox correct regardless.

## Local environment vs production

- Local: `QUIRNA_DEV=1` prints OTPs / enroll links in the API terminal and
  returns `dev_otp` so the phone pre-fills the code. No Resend. Mail domain
  defaults to `quirna.local` for CLI/example addresses.
- Production: `QUIRNA_DEV=0`, `RESEND_API_KEY`, `QUIRNA_INVITE_FROM` on
  a verified domain, `QUIRNA_MAIL_DOMAIN`, and optionally
  `QUIRNA_SIGNING_PRIVATE_JWK` to pin the webhook key. See `.env.example`.
- Test data: `bun run cli bootstrap` creates “Northwind Labs”, Alice (admin) and
  Bob, one group, and Kind Policies matching the canvas (Large Withdrawal
  critical 2-of-2 45 min, Customer Data Access, Bulk Communication, Key Rotation,
  Refunds). `bun run example:seed` then creates the four canvas requests.

## Deliberate deviations from the canvas

- **Change passcode** row added to the first Settings card. Not on the canvas,
  but the passcode is the biometric fallback and needs a way to be rotated.
- **Error and empty states** (network errors, “No decisions yet”) use canvas
  typography but are not drawn on the canvas.
- **A reason line on Sign in** (`sessionEnded` / `sessionUnreadable`). The
  canvas draws Sign in as a first run, but the screen is also where a phone
  lands when the API rejects its token or when this device could not read the
  session it had stored. Being asked for an emailed code with no explanation is
  the part users report as a bug; the line sits where the code hint goes and a
  live hint wins over it. See the auth bullets in `product-shape.md`.
- The iOS status-bar mock, home indicator and “jump” buttons on the canvas are
  prototype chrome, not app UI.
- **Activity "Awaiting" state.** On a multi-approval request, once you cast
  your own decision the request leaves Pending (nothing left for you to do)
  even though the request itself is still open. Rather than let it vanish
  until someone else finishes it, Activity shows it with `status: "pending"`
  (not a new terminal status — the approval row is still legitimately
  pending) alongside a 4th filter chip ("Awaiting") and copy like "you
  approved · awaiting other approvers". Not on the canvas, which only drew
  Approved/Rejected/Expired. `GET /v1/activity` returns these rows in
  addition to terminal ones; `ActivityItem.status` had to go back to
  admitting `"pending"` for it (`packages/shared/src/index.ts`).

## Files removed

Expo template leftovers that imported packages not in `package.json`
(`expo-image`, `expo-symbols`, `expo-web-browser`): `animated-icon*`,
`app-tabs*`, `hint-row`, `themed-*`, `web-badge`, `external-link`,
`constants/theme.ts`, `hooks/use-theme.ts`, `global.css`. Also the previous
`brand`/`gate` palettes and `AppText`/`DecideBar`/`PrimaryButton`, superseded by
`theme/tokens.ts` and `components/ui.tsx`.

## Verification done

- `bun test`: 44 tests pass, including `apps/api/src/activity.test.ts` (tier
  floor/raise, requester name fallback, activity, HTTP auth/isolation, push
  targets and copy, device toggle, sign-out).
- `bun run typecheck:mobile` passes (typed routes regenerate on `expo start`).
- End-to-end smoke on a scratch SQLite: bootstrap → seed → inbox → 1-of-2
  approve stays pending → reject → activity → push toggle.
- Not verified here: rendering on a physical device (needs Expo Go on the same
  Wi-Fi) and real Expo push delivery.
