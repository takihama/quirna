# Android FCM readiness for the 60-second demo

How to get the **0:17 push** in [`demo-60s.md`](./demo-60s.md) on a real
Android phone after production is healthy. This is the demo-focused checklist;
the full Play / FCM walk-through stays in
[`play-console-runbook.md`](./play-console-runbook.md).

Spelling: **Quirna**, never Kirna.

## Architecture (what has to be true)

```
Phone (EAS Android build, com.quirna.app)
  → gets Expo push token via getExpoPushTokenAsync (needs FCM on the *build*)
  → POST /v1/devices { push_token, platform: "mobile" }

API (api.quirna.com)
  → notifyPush → https://exp.host/--/api/v2/push/send
  → Expo delivers via FCM using the **FCM V1 service account uploaded to EAS**
```

The API never holds an FCM server key. If push fails, look at EAS credentials
and the phone build first — not Coolify env vars.

## Audit (2026-10-24) — gaps that block the demo push

### Ready in the repo (no secrets to mint)

| Item | Status |
| --- | --- |
| Android package `com.quirna.app` | Matches `app.json` and `google-services.json` |
| EAS project id `7a8fd8ba-7cb2-4c67-b4f1-7a59d3c49983` | In `app.json` `extra.eas.projectId`; Expo `@takihama/quirna` |
| `google-services.json` committed + `android.googleServicesFile` | Present (client config only; safe to ship) |
| `expo-notifications` plugin + per-tier channels `approvals-{tier}` | Mobile creates channels; API sends matching `channelId` |
| Enroll flow | Login `enrollDevice({ ask: true })`; each launch re-registers without prompting |
| Production / preview builds bake `EXPO_PUBLIC_API_URL=https://api.quirna.com` | `eas.json` |
| Push send path | `apps/api/src/callbacks.ts` `notifyPush` → Expo Push API |
| POST_NOTIFICATIONS (Android 13+) | Shipped by `expo-notifications` native manifest |
| Prior proof | Play runbook: push worked on production profile build (2026-09-20) |

### Blocks recording until Daniel / ops act

1. **Production API up** — DevSecOps Coolify redeploy. Without it the phone
   cannot enroll and the demo cannot create the approval. Code/docs do not wait
   on this; recording does.
2. **Confirm FCM V1 still attached in EAS** for `@takihama/quirna` /
   `com.quirna.app`. Interactive: from `apps/mobile`,
   `bunx eas-cli credentials -p android` → *Push Notifications: Manage your
   FCM V1 Service Account Key*. If missing or rotated, regenerate in Firebase
   (Project settings → Service accounts → Generate new private key) and upload;
   delete the JSON locally. Never commit `*-firebase-adminsdk-*.json`
   (already gitignored). Details:
   [`play-console-runbook.md`](./play-console-runbook.md) §1.
3. **Install a standalone Android build** — Play internal testing **or**
   `bunx eas-cli build --platform android --profile preview` (APK). **Expo Go
   does not receive Android remote pushes** (SDK 53+). The inbox still polls;
   the 0:17 shot will not.
4. **Re-enroll after relaunch** — if the production DB was wiped or sessions
   expired, sign out/in on the phone so `/v1/devices` gets a fresh
   `ExponentPushToken[…]`. Console → Users should show the approver as enrolled
   with push on (not “push off” / “No device”).
5. **Approver is in the Policy group** for the Kind used by
   `examples/agentic-payments` (`agent.payment` or the org default). Push
   targets skip viewers/auditors, muted devices, and the requester when the
   policy forbids self-approval.
6. **Optional rebuild** after the Quirna icon PRs (#145/#146) — aesthetics for
   the recording, not required for FCM itself. Current EAS store build on file:
   Android production versionCode **5** (build id
   `50b7d4cb-7be2-4444-b148-65034a9ca3e7`).

### Out of scope for this demo path

- **iOS / APNs** — needs a paid Apple Developer account and an APNs key on EAS
  (launch TODO §4 / ADR-0009). Record on Android until that exists.
- **Play Data safety / public listing** — internal testing already served a
  push once; not on the critical path for one recording device.

### Non-blocking notes (fixed or documented only)

| Note | Action |
| --- | --- |
| `notifyPush` used to audit `notified` even when Expo returned HTTP errors or ticket `status: "error"` (classic missing FCM key) | Fixed in this PR — now audits `notify_failed` with the Expo message |
| `app.json` plugin `defaultChannel: "approvals"` vs runtime `approvals-{tier}` | Harmless; API always sets `channelId` to a tier channel created at enroll |
| `docs/mobile-design.md` push copy vs `pushMessage()` | Design table drifts; demo and code use title `Approval needed`, body = approval message |
| No `EXPO_ACCESS_TOKEN` on the API | Optional for higher Expo rate limits; not required for a single demo device |

## Recording-day checklist (after API is healthy)

1. Confirm FCM V1 on EAS (step 2 above).
2. Phone has the production or preview build; not Expo Go.
3. Sign in as the approver against `https://api.quirna.com`; allow
   notifications when prompted.
4. Console: that user is enrolled, push on.
5. Dry-run `examples/agentic-payments` once (warms JWKS + settlement).
6. Create the approval for the take; watch the phone for
   **Approval needed** / `Pay 0.01 USDC for an agent purchase`.
7. If nothing arrives: check API audit for `notify_failed` on that approval
   id, then EAS FCM credentials, then whether `push_token` is set on the
   device row.

## Rebuild commands (when you need a fresh APK/AAB)

From `apps/mobile` (after FCM is confirmed):

```sh
bunx eas-cli build --platform android --profile preview      # sideload APK
bunx eas-cli build --platform android --profile production   # AAB → Play internal
```

Do **not** put Firebase admin JSON in the repo. Client `google-services.json`
stays committed on purpose (Play runbook §1).
