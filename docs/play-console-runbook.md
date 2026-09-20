# Play Console runbook

Everything needed to get Quirna from this repo into Play internal testing, in
the order it has to happen. Written 2026-09-18 for ZUR-17. The decisions behind
it live in ADR-0009 (individual account, no in-app purchases) and ADR-0024 (the
icon).

## Where this stands

**Updated 2026-09-20: the app is on Play internal testing and push works.**

Build `v3` — profile `production`, distribution `STORE`, finished 2026-09-19
00:17 — was installed from Play on a real device and received an approval
notification. That settles the first unknown this runbook wrote down for
itself: push is now proven end to end on a standalone build, not in Expo Go.
Which also means the FCM V1 service account key is uploaded to EAS, since a
standalone build has no Firebase project to borrow.

So steps 1, 2, 3 and 7 are done. They stay written because they are needed
again the day the Firebase project, the package name or the keystore changes.

Done in the repo:

- Icons, splash and store art — `apps/mobile/assets/images/`,
  `apps/mobile/assets/store/` (ADR-0024, ZUR-49).
- `EXPO_PUBLIC_API_URL=https://api.quirna.com` on the `preview` and
  `production` build profiles. Without it a build falls back to
  `http://127.0.0.1:3000` and every request fails on the device.
- `submit.production.android` points at `./play-service-account.json`
  (gitignored) and the `internal` track.
- `apps/mobile/google-services.json`, committed, with `app.json` pointing at it
  through `android.googleServicesFile`.

Done outside the repo: developer account created with `hello@quirna.com`, USD
25 paid, identity verification completed. FCM V1 key uploaded to EAS. App
created in Play Console, with an AAB released to the internal testing track.

Still missing: **the Data safety form** and **the tester list**. Neither stops
an install today — internal testing is already serving one.

## Order of operations

FCM first, because it changes the build. Everything else can happen while the
build runs.

```
FCM credentials → build → create app in Play → listing + Data safety → upload → testers
```

That path has been walked once, to a device with working push. What follows is
the reference for walking it again, not a queue of open work.

## 1. FCM credentials (blocks push, not the build)

Expo Go talks to Expo's own Firebase project. A standalone build does not:
without FCM V1 credentials the app installs, opens and signs in, and
`getExpoPushTokenAsync` fails — which in this product means the approval never
reaches the phone.

1. <https://console.firebase.google.com> → add project (any name; `quirna`).
   Google Analytics is not needed.
2. Add an **Android app** with package name `com.quirna.app`. Download
   `google-services.json`.
3. Project settings → **Service accounts** → **Generate new private key** →
   download the JSON.
4. `google-services.json` lives in `apps/mobile/`, committed, and `app.json`
   points at it: `"android": { "googleServicesFile": "./google-services.json" }`.
   Only needed again if the Firebase project or the package changes.
5. Upload the service account key: from `apps/mobile`, `bunx eas-cli
   credentials -p android` → *Push Notifications: Manage your FCM V1 Service
   Account Key* → upload the file from step 3.

`google-services.json` **is** in git, on purpose: EAS Build uploads only what
git doesn't ignore, so an ignored file means a build that can't find it. It is
not a credential — the API key inside is bound to the package, and Firebase
documents it as safe to ship. The **service account key** is the credential:
it goes to EAS in step 5 and then gets deleted locally, never committed.
`apps/mobile/.gitignore` blocks the usual filename (`*-firebase-adminsdk-*.json`).

## 2. Build

From `apps/mobile`:

```sh
bunx eas-cli build --platform android --profile production   # AAB for Play
bunx eas-cli build --platform android --profile preview      # APK, sideloadable
```

The **first** build generates the upload keystore that Play then ties to the
app forever. EAS keeps it; back it up with `bunx eas-cli credentials -p
android` → *Download keystore* and store it somewhere that is not this laptop.

`preview` is worth building alongside: it produces an APK you can install by
hand today, without waiting for anything in Play.

## 3. Create the app in Play Console

App name `Quirna` · language English (United States) · **App** · **Free**.
Free is irreversible — an app published as free can never become paid. That is
the intent (ADR-0009: no in-app purchases; payment happens in the web Console
through Polar).

## 4. Store listing

Ready to paste.

**App name** (30 max)

```
Quirna
```

**Short description** (80 max)

```
Approve or reject what your systems are about to do, from your own phone.
```

**Full description** (4000 max)

```
Quirna puts a person in front of anything that matters.

Your systems ask before they act. A refund, a production deploy, a payout, a
database migration — whatever you decide is worth a human decision. The request
reaches the people who are allowed to decide, on their own phones, and nothing
happens until they say yes.

HOW IT WORKS

• Your code calls Quirna instead of acting. The action waits.
• The approvers you named get a notification, wherever they are.
• They see what is about to happen: what, who asked, which environment, when it
  expires. Then they approve or reject.
• Your code gets the answer and continues, or doesn't.

BUILT FOR DECISIONS THAT LEAVE A RECORD

• Policies decide who approves what, and how many signatures a request needs.
• Every decision is signed at the moment it is made and can be verified later
  against Quirna's public keys.
• Requests expire on their own, so a forgotten approval is never an open door.
• Request approval from your code or from Slack; decide on your phone.

THIS APP IS FOR APPROVERS

Quirna is set up by your team in the web console at quirna.com. This app is
where you receive requests and decide on them. You will need an account in an
organisation that already uses Quirna.
```

**Assets**

| Slot | File |
| --- | --- |
| App icon (512×512) | `apps/mobile/assets/store/icon-512.png` |
| Feature graphic (1024×500) | `apps/mobile/assets/store/feature-graphic-1024x500.png` |
| Phone screenshots (2-8) | `apps/mobile/assets/store/screenshots/` — five, in order |

**Contact** · `hello@quirna.com` · <https://quirna.com>
**Privacy policy** · <https://quirna.com/privacy> (verified 200)

### Screenshots

Five, captured 2026-09-18 on the emulator, upload in this order:

1. `01-pending.png` — Pending, three live requests across all three tiers
2. `02-detail.png` — the detail of a critical request, with Reject / Approve
3. `03-approved.png` — the signed receipt after approving
4. `04-activity.png` — Activity, today and yesterday, approved/rejected
5. `05-launch.png` — the locked Launch screen

All are 1080×2160, 24-bit PNG with **no alpha**, exactly 2:1. Both constraints
are Play's and both are easy to trip: the Pixel 3a's native 1080×2220 is
2.055:1, and Play refuses a screenshot whose long side is more than twice its
short side, so the bottom 60px are cropped. `adb exec-out screencap` writes
RGBA, which Play also refuses.

**To recapture them**, follow ADR-0022's recipe — AVD
`Pixel_3a_API_34_extension_level_7_arm64-v8a`, a scratch API with
`QUIRNA_DB_PATH` pointing outside `data/`, `bun run apps/cli/src/index.ts
bootstrap` plus `examples/src/seed.ts`, then Expo Go against
`EXPO_PUBLIC_API_URL=http://10.0.2.2:<port>` — with three additions learned
the hard way:

- Expo Go on Android throws on importing `expo-notifications`. A Metro
  `resolveRequest` shim pointing at an inert stub makes it boot. Temporary,
  never committed.
- Expo Go draws a floating **Tools button** over the app's own settings gear.
  Turn it off in the dev menu (`adb shell input keyevent 82` → Tools button)
  before capturing anything.
- The system keyboard stays up after entering a passcode. `adb shell ime
  disable com.google.android.inputmethod.latin/...` removes it; re-enable it
  afterwards.

The bootstrap seeds two `sandbox.pending` requests with a ten-year timeout,
which render as `875999h 53m` and look broken in a screenshot. Delete them from
the scratch database before capturing.

## 5. Data safety form

Answers below follow what the code actually does — `utils/auth.ts`,
`utils/push.ts` and the `registerDevice` call. Re-check them if that changes.

**Does your app collect or share user data?** Yes.
**Is all data encrypted in transit?** Yes (HTTPS only).
**Do you provide a way to request data deletion?** See the warning below.

| Data type | Collected | Shared | Required | Purpose |
| --- | --- | --- | --- | --- |
| Personal info → Email address | Yes | No | Required | App functionality, Account management |
| Device or other IDs | Yes | No | Required | App functionality (the push token that delivers requests) |

Name is deliberately **not** on that list. The app only ever sends an email
address, an OTP code and a push token (`utils/api.ts`); names arrive from the
server for display. Signing up — where a name would be typed — happens in the
web Console, not here: the login screen tells you to create the organisation
there first.

Not collected: location, contacts, photos, files, financial info, health,
messages, calendar, browsing history, installed apps, ad identifiers. There is
no advertising, no analytics SDK and no crash reporter in the app (ADR-0018).

"Shared" in Play's sense means transferred to a third party. Expo's push
service and the VPS are processors acting on Quirna's behalf, which Play does
not count as sharing — but Expo's push service **is** how the notification
text reaches the device, and the approval message is in it. Worth saying so in
the privacy policy if it does not already.

> **⚠️ Open item — account deletion.** Play requires apps that let users create
> accounts to offer account deletion, either in-app or through a URL a user can
> reach without signing in. Today a user cannot delete their own account: only
> an org admin can remove them (`DELETE /v1/dashboard/users/:id`), and the
> privacy policy points at a deletion request by email. The cheapest honest fix
> is a `quirna.com/delete-account` page describing the request path, given as
> the deletion URL in the form. Decide this before submitting the form; it is a
> common rejection reason.

## 6. The rest of the App content section

- **Target audience**: 18+. Not designed for children.
- **Ads**: no ads.
- **Content rating questionnaire**: business/productivity, no objectionable
  content. Expect "Everyone" / PEGI 3.
- **Government apps**: no.
- **Financial features**: no. The app approves actions that *may* be financial;
  it does not move money, lend, or trade. Do not tick these.
- **Data deletion**: see the warning above.
- **News app**: no.
- **COVID-19 apps**: no.

## 7. Service account for `eas submit`

Play Console → **Setup → API access** → link/create a Google Cloud project →
create a service account → grant it **Release manager** (or Admin restricted to
releases) → create a JSON key → save it as
`apps/mobile/play-service-account.json` (already gitignored).

Then:

```sh
bunx eas-cli submit --platform android --latest
```

The very first upload sometimes has to be done by hand in the Play UI, before
Play has any release to compare against. If `eas submit` refuses, drag the AAB
into the internal testing track once and use the CLI from then on.

## 8. The 12 testers, 14 days

The account is personal and was created after 2023-11-13, so production access
requires **12 unique opted-in testers running the app in closed testing for 14
consecutive days**, and since 2026 Google also looks at whether those testers
actually used it. Twelve is the threshold to *apply*, not an approval.

So the calendar floor for a public listing is 14 days + review, counted from
the day the twelfth tester opts in — not from the day the build lands. Internal
testing has no such rule and is the right track for the first installs.

That is also what the private beta runs on, and why publishing `@quirna/mcp`
does not wait for a public listing (ZUR-69): someone installs the package,
reads that the app is in private beta, writes to `hello@quirna.com`, and their
address joins the tester list — which internal testing allows up to 100 of.

## What could still surprise us

- ~~**Push**: nothing in this runbook proves push works end to end on a
  standalone build.~~ Settled 2026-09-20: build `v3` installed from Play
  received an approval notification on a real device.
- **Deep links**: the scheme is `quirna://`. Approval notifications that open a
  specific request depend on it surviving the standalone build; verify on the
  device, not the emulator.
- **Biometrics**: `USE_BIOMETRIC` / `USE_FINGERPRINT` are declared. Play does
  not treat them as sensitive permissions, so no declaration form is needed.
