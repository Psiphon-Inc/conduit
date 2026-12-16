# Conduit Maestro UI tests

End-to-end UI tests for the Conduit app, written as
[Maestro](https://docs.maestro.dev/) flows. They drive a **real E2E build**
against the **dev Conduit server**, using RevenueCat **TestStore** for storeless
purchases and Clerk **email-code** sign-in for auth.

- App id: `ca.psiphon.conduit`
- Runs on **Android and iOS** (native-first; web is a later phase), locally or on
  **Maestro Cloud**

## Layout

```
maestro/
  config.yaml          # appId, flow order, shared env defaults
  flows/
    smoke/             # cold-launch reaches an interactive shell;
                       # startup-sequence records splash → loader → Home
    onboarding/        # first launch + Home tour (first-run, tour-skip,
                       # tour-back, tour-use-controls, second-launch,
                       # replay-from-settings, first-on-toast, upgrade-tour,
                       # swipe-pages)
    local/             # Android-only: local conduit (real + mock proxy)
    hosted/            # setup, sign-in, purchase, dashboard, account
    cross-feature/     # Android cross-feature acceptance (not in config.yaml)
  tour/                # Android screenshot tour (see below): tour.yaml runs
                       # every section in order; sections/ holds one flow
                       # per skin and section (what CI uploads)
  subflows/            # reusable building blocks invoked via runFlow
    reset-app, launch, wait-for-ready, onboarding-complete,
    first-launch-to-tour, go-to,
    sign-in-e2e, purchase-plan, delete-account, select-text,
    wait-for-local-pairing-ready, swipe-to-end,
    sign-in-from-home, sign-out, open-personal-pairing,
    read-pairing-preview, reset-pairing-link,
    fresh-install-local-pairing, assert-no-identity-choice,
    reveal-pairing-qr,
    open-settings-root, select-appearance,
    open-home-station-settings, scroll-to-public-peers,
    process-death, seed-earlier-install
```

Subflows are composed with `runFlow` and never run on their own.

## Status

The harness, app instrumentation, E2E email-code auth path, local simulator
runner, and cloud runner are in place. Hosted sign-in, purchase, and real-proxy
stateful flows require the external dev services listed below plus the
appropriate account/subscription preconditions.

## Build requirements

Flows need a dedicated **E2E build** (`EXPO_PUBLIC_E2E=true`), pointed at the
**dev** Conduit server via your gitignored `.env.e2e` / local env. The
`scripts/e2e-build.sh` and `scripts/e2e-cloud.sh` helpers load `.env.e2e` when it
exists, then force the build-only E2E flags inline. Use a device/emulator with
**no enrolled biometrics**.

`EXPO_PUBLIC_*` vars are inlined at build time, so a config change needs a rebuild.

Android builds use Gradle's local build cache (`~/.gradle/caches`), which
survives the script's clean steps and reuses task outputs only when their
inputs match. Pass `--no-cache` (or set `CONDUIT_GRADLE_BUILD_CACHE=0`) for a
build without it, e.g. `scripts/e2e-build.sh --no-cache android-mock`.

- **Android (real proxy):**
    ```sh
    scripts/e2e-build.sh android-real
    # -> conduit-e2e-real.apk
    ```
- **Android (mock proxy, deterministic local flows):**
    ```sh
    scripts/e2e-build.sh android-mock
    # -> conduit-e2e-mock.apk
    ```
- **iOS / Maestro Cloud:** a **simulator** `.app`, zipped (not a device IPA)
    ```sh
    scripts/e2e-build.sh ios
    # -> conduit-sim.zip
    ```

> The installed Play/dev build does NOT have the testIDs or E2E behaviour - you
> must install one of the builds above for the flows to pass.

**Motion.** The real Android E2E build (the build used for manual device walkthroughs) and the
iOS simulator build animate like a release build: Reanimated motion, modal
morphs and the live orb scene. Only the **mock** build is built with
`EXPO_PUBLIC_E2E_REDUCED_MOTION=1` (`isE2EReducedMotion`,
`src/common/e2e.ts`): Reanimated `ReduceMotion.Always` and a still orb scene,
so idle animation loops cannot saturate the UI thread and starve Maestro's
input driver; mock runs stay input-stable. Flows on the real build should wait
for animations (`waitForAnimationToEnd`) where a morph precedes a tap. Test
markers and test inputs (testID markers, the E2E email field, the orbs'
Pressable harness) stay on `EXPO_PUBLIC_E2E` in both builds.

Android E2E APKs are release builds marked `debuggable` (via
`-PconduitE2eDebuggable=true`): the RevenueCat SDK hard-blocks Test Store
(`test_*`) API keys in non-debuggable builds with a fatal "Wrong API Key"
dialog. The iOS simulator build has the same restriction compiled into the
RevenueCat pod under `#if !DEBUG`; Release simulator builds cannot use a Test
Store key until that is addressed (e.g. building the pod with DEBUG defined
for E2E).

## Running locally

```sh
scripts/dev-sim.sh up
scripts/dev-sim.sh test maestro/flows/smoke/launch-ios.yaml
npm run dev:rebuild     # reinstall current app if the simulator falls back to a stale embedded bundle

# Always pass --device: with both an Android emulator and an iOS sim available,
# Maestro grabs whichever it finds first.
maestro --device <udid> test maestro/flows/smoke/launch-android.yaml
maestro --device <udid> test maestro                       # whole suite
maestro --device <udid> test --include-tags=smoke maestro
maestro --device <udid> test --exclude-tags=destructive maestro
MAESTRO_DEVICE=<ios-udid> npm run e2e:smoke:safe:ios
MAESTRO_DEVICE=<android-udid> npm run e2e:safe:android
```

`scripts/dev-sim.sh` also loads `.env.e2e` before starting Metro or building the
local iOS app. If `.env.e2e` changes, `doctor` / `test` restart Metro so the next
bundle is built with the new dev-service values. Use `dev:test` for the
Metro-backed local loop; the raw `e2e:*` wrappers assume an E2E build is already
installed and do not manage Metro.

## Running on Maestro Cloud

```sh
scripts/e2e-cloud.sh            # build binaries + run non-destructive suite on Cloud
scripts/e2e-cloud.sh --ios
scripts/e2e-cloud.sh --android-real --skip-build
scripts/e2e-cloud.sh --android-mock
scripts/e2e-cloud.sh --android-real --destructive
```

By default, Android Cloud uses the **real** APK (`conduit-e2e-real.apk`). The
mock APK is opt-in only via `--android-mock`; it exists as a deterministic UI
harness for mock-proxy flows, not as the primary validation target.

Safe Cloud jobs stage exact flow folders instead of relying on broad tag
selection. Android real currently runs `launch-android`, `first-run`,
`hosted/setup` and the screenshot tour as fourteen section flows
(`tour/sections/*`, see below); iOS runs the corresponding safe iOS flows.
Passing `--destructive` adds separate purchase-only jobs rather than making
the safe jobs destructive. The staged workspace keeps the repository layout
(`config.yaml`, `subflows/`, the selected flows, and `tour/subflows/` for
any tour flow), so relative `runFlow` paths resolve as they do locally.

The release pipeline runs `scripts/e2e-cloud.sh --android-real
--destructive` on release tags, and the job fails when any flow fails. That
run uploads 18 flows (17 in the Android upload, plus the separate
purchase-only upload), and Maestro Cloud runs only a few of them at a time,
so the job can take well over an hour: each `maestro cloud` call waits up to
`CONDUIT_CLOUD_WAIT_MINUTES` (default 180; the CLI's own default is 60) and
fails if its flows haven't finished, so the CI job's timeout must allow at
least that. A wait timeout is never retried (a retry would upload, and run,
everything again); only a transient status-fetch error is, and that retry
can likewise duplicate a run the first upload already started.
Maestro Cloud stops a single flow after **20 minutes** and screenshots
every step, so it runs much slower than a phone; keep each flow well under
that (the tour sections aim for about 12 minutes or less). Tour switches
(`TOUR_SKIP_PURCHASE`, `TOUR_KEEP_ACCOUNT`, `TOUR_SKIN`) set in the
script's environment are passed on to the Android uploads, and the script
leaves out the sections they would make empty (the other skin's with
`TOUR_SKIN`; the active-Cloud sections with `TOUR_SKIP_PURCHASE=1`),
logging how many of the fourteen it uploads. A section that still runs
empty logs `tour section skipped: …`.

Flows that sign in on the dev backend and may purchase (`hosted/purchase`,
tour sections 6 and 7) carry an `onFlowComplete` hook
(`subflows/cleanup-account-on-failure.yaml`): if the flow ended before its
own account deletion, it relaunches without clearing state and deletes the
account from Settings › Account when it can. It runs nothing after a pass,
with `TOUR_KEEP_ACCOUNT=1` or after a deliberate `TOUR_STOP_AT` stop, and
every step is optional, so it never changes the flow's result. It cannot
run when Maestro Cloud stops a flow at its time limit.
`scripts/e2e-cloud.sh` needs the Maestro Cloud project ID and API key in its
environment: `CONDUIT_MAESTRO_CLOUD_PROJECT_ID` and
`CONDUIT_MAESTRO_CLOUD_API_KEY` (preferred), or `MAESTRO_CLOUD_PROJECT_ID`
and `MAESTRO_CLOUD_API_KEY`. The Maestro CLI copies every `MAESTRO_*`
environment variable into the flows' env, and Maestro Cloud records that env
with each run, so the script moves both into unexported shell variables,
unsets the `MAESTRO_*` originals (and any other `MAESTRO_*` or Clerk secret
variable) and passes them only as `--project-id` / `--api-key`.

When `CONDUIT_E2E_CLERK_SECRET_KEY` (dev `sk_test_...`) and
`CONDUIT_E2E_CLERK_EMAIL_DOMAIN` are also set, `scripts/e2e-cloud.sh` uses
`scripts/e2e-clerk-tickets.mjs` to create one disposable verified Clerk user
and single-use sign-in token per hosted flow, passes each single-use ticket
only to the upload that consumes it (`TEST_SIGN_IN_TICKET` /
`TEST_TICKET_*`), and revokes tokens + deletes any remaining users on exit.
The Clerk secret key is never passed to `maestro` or printed to logs.
`scripts/e2e-cloud.test.js` and `scripts/e2e-clerk-tickets.test.js` (part of
`jest`) check all of this against local stubs.

## Tags

- `smoke` — fast happy-path checks (cold launch, sign-in, purchase happy path).
- `onboarding`, `local`, `hosted` — by feature area.
- `hosted/setup.yaml` is non-destructive and only verifies the hosted setup
  screen is reachable; sign-in and purchase flows are separate.
- `local-mock` / `local-real` — Android local conduit against the mock vs real
  proxy build.
- `destructive` — creates/deletes real accounts on the dev backend (purchase +
  delete-account). Exclude on shared envs unless self-cleaning.
- `requires-hosted-state` — manual follow-up flows that expect an already signed
  in / active hosted account.
- `requires-dev-hcb` — flows that depend on dev HCB server behaviour beyond
  sign-in (e.g. the identity sync flows below need the
  `personal-compartment-id/replace` endpoint). Run them explicitly; they are
  not part of any safe suite.
- `oauth` — opt-in provider canaries for Google/Apple social sign-in. These are
  excluded from safe/Cloud defaults because they depend on external provider UI,
  browser/native account state, consent prompts, and provider-side security
  checks.
- `android` / `ios` — platform-specific entry flows.
- `startup` — `smoke/startup-sequence.yaml`, device evidence of the cold-start
  sequence (below). Not tagged `smoke`, so `e2e:smoke` skips it; a
  whole-workspace run includes it (it is self-sufficient).
- `slow` — long waits (e.g. `local/quiet-hours-boundary.yaml`, ~4 min across a
  Quiet hours boundary); never part of the safe suites, which list flows
  explicitly.
  `local/station-soak.yaml` keeps a real station running for `SOAK_MINUTES`
  (default 30), with `soak-<nn>-home` / `soak-<nn>-dashboard` screenshots and
  a `SOAK slice=…` console line every 5 minutes; local devices only, never
  Maestro Cloud (20-minute flow limit).
- `cross-feature` — cross-feature acceptance flows (`flows/cross-feature/`, see below). Never
  part of the safe suites; `config.yaml` does not list `flows/cross-feature/`, so a
  whole-workspace run skips them. Run each by path.
- `airplane-mode` / `os-theme` — the flow changes a device setting (airplane
  mode / system dark theme) and restores it in `onFlowComplete`.

## Auth

By default (for local dev HCB without domain restrictions), sign-in uses Clerk
**test mode**: a unique `<prefix><ts>+clerk_test@example.com` test email (the
unique part is the prefix **before** the `+clerk_test` subaddress) verified
with the fixed OTP `424242`. No real email is sent and no secret is injected.
The dev Clerk instance must have **Email verification code** enabled and a JWT
template whose name matches `EXPO_PUBLIC_CLERK_HCB_JWT_TEMPLATE` (read in
`src/hosted/auth/clerk.tsx`; see `.env.e2e.example`).

Against a dev HCB that restricts sign-in by verified email domain and rejects
`+clerk_test`, pass `CONDUIT_E2E_CLERK_SECRET_KEY` (`sk_test_...`) and
`CONDUIT_E2E_CLERK_EMAIL_DOMAIN` (e.g. `example.test`) to `scripts/e2e-cloud.sh`
(or pass a minted ticket directly via `TEST_SIGN_IN_TICKET` / `TEST_TICKET_*`).
The E2E sign-in form submits the ticket via Clerk's `strategy: "ticket"` flow
(`e2e-ticket-input`, masked with `secureTextEntry`) instead of email-code.

For manual debugging with a fixed test account, run the preserve flow with
`TEST_EMAIL`; if that address already exists, the app falls back from email-code
sign-up to email-code sign-in and leaves the account intact:

```sh
TEST_EMAIL=qa+clerk_test@example.com \
  npm run dev:test -- maestro/flows/hosted/sign-in-preserve.yaml
```

Use `maestro/flows/hosted/sign-in.yaml` for generated test emails only; that
flow deletes the account at the end.

### OAuth canaries

The default hosted login path intentionally uses Clerk email-code test mode so
the main suite exercises our real Clerk session handoff without depending on
Google/Apple UI state. Real provider OAuth should live in separate
`oauth`-tagged canary flows once the Clerk dev instance has Google/Apple social
connections enabled and the simulator/cloud device has suitable provider test
accounts. Google is the better first canary; Apple native sign-in is more
platform-state dependent and may need physical-device coverage before release
confidence.

### Identity sync flows (dev HCB)

`flows/hosted/identity-sync-reset.yaml` and `flows/hosted/identity-sync-choice.yaml`
are the acceptance flows for device/account pairing identity sync (the case
table and the Choice prompt are described in `docs/personal-pairing-api.md`).
Android only, on the **mock-proxy** E2E APK pointed at **dev HCB** with `replace`
deployed. Tags: `hosted`, `requires-dev-hcb`, `destructive` (they create Clerk
accounts), `android`.

- **Approval:** disposable Clerk test accounts on dev HCB.
  Each run generates one `qaidsyncreset<epoch>+clerk_test@example.com` /
  `qaidsyncchoice<epoch>+clerk_test@example.com` address (OTP `424242`), keeps it
  in `output.email` and signs in to that SAME account again later. Accounts are
  left in place (no delete step).
- **No purchase, ever.** Dev HCB creates real hosts on purchase. The flows only
  sign in (Home `hosted-cta` → E2E fields; `sign-in-from-home.yaml`), use
  Account › Sign out, the Personal Pairing page/modal, Reset link, and
  `reset-app`. Never tap `hosted-purchase`, a plan, or Cloud setup.
- **No identities in output.** The link is compared only by the page's
  ID-derived excerpt (`pairing-page-link`, `previewPairingLink`): 8 token
  characters encoding the first ID characters, stored in `output.*` by
  `read-pairing-preview.yaml` and compared with `assertTrue` or a text
  selector. Never copy, print or assert the full link or ID.
- **Mark links used by QR reveal, not Copy.** On Android 13+ a Copy shows a
  clipboard preview chip that can take the next tap and open the system
  clipboard editor, which fails the flow and puts the full link in screenshots.
  `reveal-pairing-qr.yaml` reveals the page's QR (which also marks the link
  used) and hides it again straight away.
- **What they cover.** `identity-sync-reset`: fresh account keeps the local link
  (row 1), signed-in reset rolls it, a signed-out reset is pushed with
  `replace` on sign-in to the same account with no Choice (row 2), and a second
  fresh install adopts it silently (row 4), proving HCB holds it.
  `identity-sync-choice`: an account holding another link plus a used local link
  opens the Choice (row 5); Keep (proved by a later unused install adopting it,
  row 4), Decide later (no re-ask on foreground, asked again on the next app
  start) and Use your account's link.
- **Timing.** Sync runs on session start and every foreground with no on-screen
  completion marker, so "no Choice" is checked over a 30 s window
  (`assert-no-identity-choice.yaml`, an optional wait that normally times out
  as a warning) and outcomes by the page excerpt. The reset flow pauses 60 s
  before the signed-out push so HCB's shared roll/replace limit (one per account
  per minute) has lapsed.
- **Mock only.** The station stays off. On the real APK a running station marks
  the local link used (native readback `applied`), which changes the case.

### Cross-feature flows (`flows/cross-feature/`)

Device half of the cross-feature checks. Each flow's header comment names
the variant it needs, what it asserts and what it cannot prove on a device.
Android only, each flow starts with `reset-app`, one flow per device-lab job.

- `restart-confirm` (both builds) — release on a running station: consent
  with Cancel/Confirm or direct apply with 0 peers (`output.restartBranch`);
  stopped edits never ask; persisted.
- `process-restart` (both builds) — `killApp` process death with the
  station off (strict), resume, a running-station kill attempt recorded as
  `output.runningDeath` (`killed` on mock, `not-killed` on real), force
  stop; preferences and Quiet hours restored.
- `name-leave-background` — Station name saved on leave, never on
  background (process death after background loses the draft).
- `theme-overlay` — Appearance changes with the app's control, overlays
  usable in each theme. `theme-live-os` (`os-theme`) — OS theme flipped
  under open overlays with Match system.
- `offline-retry` (`airplane-mode`) — hosted setup offline/recovery; local
  edits offline. `restore-connectivity` is its safety net.
- `auth-cancel` — backing out of hosted setup signed out, no account.
- `paywall-leave` (`requires-dev-hcb`, `destructive`: one disposable
  Clerk test account) — leaves the plan step without purchasing; Account
  confirms Cancel; sign-out.
- `diagnostics` (mock only: on the real APK Send uploads real logs) —
  confirm, Back/Cancel, Send → result toast. Hard-gated: run with
  `-e ALLOW_DIAGNOSTICS_SEND=1` (the app has no mock-only marker to check).

### Startup sequence evidence (`flows/smoke/startup-sequence.yaml`)

Device evidence for the startup sequence (native splash → JS loader → first
route; `src/app/index.tsx`, `src/components/canvas/PsiphonConduitLoading.tsx`).
It launches without clearing state, finishes onboarding
only if this install has not (no-op otherwise), then `stopApp` + `launchApp`
for a cold start of an onboarded app, inside `startRecording` /
`stopRecording` (`startup-sequence.mp4`) with screenshots
`startup-1-launch` (native splash or loader), `startup-2-loader`,
`startup-3-handoff` and `startup-4-home`. Review the recording: flat purple
splash with the white C, fade to the loader, the wordmark drawing the C and
typing “Conduit” once, the full logo held, a short fade and Home — never a
replay, a cut-off word, or the bottom nav before Home.

- Use the **real** E2E build (it animates). The mock build shows the static
  final frame with no minimum, so it only proves the hand-off.
- The native splash comes from `app.json` and needs a fresh native build;
  dev builds and Expo Go do not show it.
- Screenshot timing on device is approximate (each capture takes a few
  hundred ms); the flow asserts only that the loader leaves and Home is
  ready. Slow startup, startup errors, the missing-`onLoad` timeout, Reduce
  Motion and routing are Jest-only
  (`src/components/canvas/startupLoader.test.tsx`).
- `stopApp`/`launchApp` force-stop the package: run it with the station off.

### Screenshot tour (`tour/`)

The tour walks the whole Android app in Classic Light and Classic Dark and
takes a named screenshot (`<skin>-<nnn>-<name>`) at every screen and state,
starting from a cold start (000 native splash, 005 animated loader: real E2E
build only, best-effort timing) and the first launch (Welcome, Your privacy,
Stay up to date, the four Home tour steps; a fresh install follows the
system appearance, so Classic Dark, and Classic Light on a phone in dark
theme, select their appearance first and replay the pages and then the tour
from Settings › Support › Welcome screens and Home tour). It reuses the
subflows above.

It is split into seven sections per skin. Each section starts from a fresh
install and sets up its own state (`tour/subflows/section-start.yaml`:
first launch completed silently, the pass's appearance selected), so a
section can run alone and no section depends on another:

| #   | Section            | Screenshots                                        |
| --- | ------------------ | -------------------------------------------------- |
| 1   | `first-launch`     | 000–060: startup, first launch, Home tour          |
| 2   | `signed-out`       | 100–165: Home, Dashboard, Settings, pairing        |
| 3   | `this-device`      | 200–212: This Device off, on, collapsed, orb focus |
| 4   | `station-settings` | 220, 230–233, 249, 250                             |
| 5   | `dashboard-local`  | 240–244: Dashboard › This Device, station running  |
| 6   | `cloud-account`    | 310–360, 510–540: Cloud setup, purchase, Account   |
| 7   | `cloud-active`     | 410, 420–424: active Cloud (purchase runs only)    |

`tour/sections/<skin>-<n>-<section>.yaml` (fourteen files) run one section
each and are what `config.yaml` and the Android Cloud upload select;
Maestro Cloud runs them as separate, parallel flows. `tour/tour.yaml` runs
all sections in order (both skins, or one with `TOUR_SKIN`) for a device
run, with the same screenshot names. Everything is tagged `destructive`.

Screens that move all the time (a live Home: floating orbs, connection
lights; the Cloud setting-up spinner) never settle, and on an emulator every
settle check then runs to its timeout: one plain tap on a live Home took one
to three minutes on Maestro Cloud. Tour taps on such screens (and
`subflows/go-to.yaml`) use `waitToSettleTimeoutMs: 0` and
`retryTapIfNoChange: false`, each followed by an explicit wait for the
result; Station settings are opened while the station is still off.
Transient messages on a live Home (the “Hold to turn off” hint beside the
switch or above the orb, the first-on toast, “Conduit Cloud is on”) can be
shorter than one hierarchy read there, so
the tour captures them best effort and asserts the state instead.

**Accounts:** the two Cloud sections each sign in with their own disposable
dev-HCB Clerk test account (generated addresses include the skin and the
section, so parallel flows never share one) and **delete it** at the end;
`TOUR_KEEP_ACCOUNT=1` signs out instead and keeps it. Without
`TOUR_SKIP_PURCHASE=1` (the release Maestro Cloud run) both buy a
RevenueCat Test Store plan, which creates a real Cloud host on dev HCB
(whether deleting the account also removes that host is not yet
verified), so a full run creates four such hosts, each paired with its
account's deletion. A run that fails, or that `TOUR_STOP_AT` ends, between
sign-in and deletion leaves its disposable account behind.

Switches: `TOUR_SKIP_PURCHASE` (`1` never taps `hosted-purchase` /
`hosted-restore`, required for every other run on dev HCB), `TOUR_KEEP_ACCOUNT`
(`1` keeps the account), `TOUR_SKIN` (`current` or `classic-dark`; unset runs
both; a section file of the other skin does nothing) and
`TOUR_STOP_AT=<screenshot name>` (end on that screen; full or skin-less
name; `tour.yaml` fails at the end on a name it never reached, a section
file just ends). The first
three accept only unset/empty/`0`/`1` (or the two skins) and fail fast on
anything else. `TEST_EMAIL` / `TEST_EMAIL_DARK` pin the `cloud-account`
section's (disposable, deleted) account per skin, `TEST_ALIAS_PREFIX` prefixes generated addresses and `PLAN`
forces `plan-<PLAN>` before purchasing.

```sh
maestro --device <device-id> test maestro/tour -e TOUR_SKIP_PURCHASE=1
maestro --device <device-id> test \
  maestro/tour/sections/classic-dark-4-station-settings.yaml \
  -e TOUR_SKIP_PURCHASE=1
maestro --device <device-id> test maestro/tour \
  -e TOUR_SKIN=classic-dark -e TOUR_SKIP_PURCHASE=1 \
  -e TOUR_STOP_AT=classic-dark-233-quiet-hours-on
```

For a device run, one full pass per skin with `TOUR_SKIP_PURCHASE=1` and
`TOUR_SKIN=<skin>` took about 12–13 min before the split into sections
(each section now repeats a short fresh-install start, so expect a few
minutes more); the screenshots land in Maestro's
debug output under `tour/takeScreenshot/` (the tour writes relative names
only). Where only the final device screenshot is kept, run one job per
screenshot with `TOUR_STOP_AT`. The startup captures (000, 005) need the
real E2E build. E2E state markers show as a small black square top left.
The Ryve claim modal is only closed with X — never Open in Ryve, Get Ryve
or Reveal QR.

Screenshots by subflow (`tour/subflows/`): `startup-shots` 000, 005;
`first-launch` 007, 010, 020; `home-tour` 030–060; `home-signed-out`
100, 105, 107; `dashboard-signed-out` 110, 115; `settings` 130–135, 140;
`personal-pairing` 150, 160, 165; `local-conduit` 200, 210–212;
`station-settings` 220; `quiet-hours` 230–233; `dashboard` 240–244 (This
Device) and 420–424 (Cloud); `local-stop` 249, 250; `hosted-sign-in` 310, 320, 330;
`hosted-purchase` 340, 341, 345, 350 (purchase runs only);
`hosted-paywall-leave` 360 (`TOUR_SKIP_PURCHASE=1`); `hosted-conduit` 410
(purchase runs only); `account` 510–540.

## Cross-platform handling (Android <-> iOS)

Branch with `when: { platform: Android|iOS }`.

- **`hideKeyboard` is Android-only.** Conduit uses `react-native-keyboard-controller`;
  on iOS the submit/Continue tap dismisses the keyboard itself.
- **iOS text inputs:** wait on the screen marker (`hosted-setup-ready`), then tap
  E2E input accessibility labels by `text:`; native `TextInput` ids are not always
  surfaced as Maestro `id:` selectors.
- **Match list rows with `.*${NAME}.*`** — iOS merges row a11y labels.
- **Clipboard:** Maestro can't set the OS clipboard. Copy flows stage the value
  in a real field and use `select-text.yaml` (Android native toolbar / iOS
  triple-tap), or assert the share sheet — no test-only UI.
- **First-tap-eats-keyboard (iOS):** add an extra iOS-only tap when opening a row
  with the keyboard up.

## Gotchas

- **Never give a subflow an `env:` default for a value the caller provides.** A
  subflow-local `env:` entry _overrides_ the caller's value and any inherited
  variable. Subflows here have no `env:` blocks; they read inherited `output.*`
  (set by a parent via `evalScript`) and CLI `-e` vars directly.
- **Prefer `id:` over visible text.** Text selectors are brittle (i18n, Skia
  canvas icons have no text node).
- **`app-ready` is an E2E shell marker.** Hosted-specific flows should continue
  waiting on `hosted-setup-ready`, `hosted-active`, account, or dashboard markers
  before making hosted-state assertions.
- **State markers need visible bounds on Android.** E2E-only shell-root markers
  such as `local-pairing-ready`, `conduit-running`, and `hosted-api-offline` are
  intentionally nonzero so Maestro's Android visibility checks can resolve them.
  On the Pixel 7, though, `hosted-api-offline` (top 32 dp) and
  `local-pairing-ready` (top 40 dp) fall inside the status-bar band and
  Maestro reports them not visible; only `conduit-running` (top 48 dp) is
  reliable. Assert the offline screen's text or the pairing modal's Copy
  instead (`offline-retry.yaml`, `wait-for-local-pairing-ready.yaml`).
- **Do not gate mock local toggle on personal pairing.** `app-ready` only proves
  the shell mounted. `local/toggle` then taps the LIVE/OFF switch
  (`home-station-switch`) and waits for `conduit-running` in the mock APK.
  In 2.6 the orbs never toggle the station or open a modal: tapping
  `orb-primary` (This Device), `home-orb-left` (Cloud) or `home-orb-pool`
  (personal sharing) focuses that station card (`home-card-<id>-body`). `wait-for-local-pairing-ready.yaml` is for
  flows that actually open/share personal pairing.
- **Do not assert real proxy running without real preconditions.** The real APK
  Cloud baseline stops at safe app/onboarding/hosted setup coverage. Real
  `conduit-running` coverage needs a signed-in hosted state, active
  subscription/pairing, and proxy startup path established by the flow.
- **Do not scroll Home/Settings with `scrollUntilVisible`.** It swipes from
  the screen centre, and the station sliders (`EditableNumberSlider`) are
  gesture-handler Pans with `minDistance(0)` that block the ScrollView: a swipe
  that starts on a track drags the slider and the screen never moves. Use
  `swipe-to-end.yaml` or `swipe` along the left content margin (`7%`), with
  `repeat: { while, times }` for a bounded search.
- **Keep left-margin swipes out of the edge-back zone.** Android's
  gesture navigation treats a swipe that starts near the left screen edge
  as Back. On the Pixel 7 a tour swipe at `x = 7%` was taken as Back and
  left Settings; the tour's own swipes use `10%`.
  On the Pixel 7 (1080 px wide, 412 dp) that is 108 px ≈ 41 dp, inside the
  card content (which starts at about 33 dp), so use it only where no slider is mounted (the tour swipes only
  on Settings with Station settings collapsed, whose hidden content
  unmounts). The shared helpers (`swipe-to-end.yaml`,
  `scroll-home-to-top.yaml`, the cross-feature helpers) still swipe at `7%`; before
  `scroll-home-to-top.yaml` the tour taps the active Home tab, which
  scrolls Home to the top, so that helper normally does not swipe.
  The gesture zone grows with the back-sensitivity setting and on wide
  screens (a 1440 px Pixel 4 XL), and no margin lane is then safe both from
  it and from the sliders. Where a Back has a hidden effect — on Quiet
  hours with staged changes it opens “Discard changes?” — swipe from a
  non-interactive element instead (`swipe: { from: { id: … }, direction:
UP/DOWN, optional: true }`): the Quiet hours flows start from
  `quiet-hours-schedule` (up) or `quiet-hours-personal-note` (down), the
  tour's Home step from `home-bandwidth-helper`.
- **Tap Home rows only clear of the bottom Home card.** Maestro ignores
  occlusion, so a row "visible" behind the bottom Home card ("Set up Conduit
  Cloud") or the nav bar takes the tap on the card. Home pads its scroll
  content by that card's height, so `swipe-to-end.yaml` leaves the last row
  just above it; tap the last row after it.
- **Home station cards start expanded.** The first station card (This Device
  on Android) opens by default; tapping its header collapses it. Guard the tap
  with `when: notVisible: home-card-this-device-body`.
- **Sharing needs a station name.** After `reset-app` the station has no
  name, so personal pairing Copy/Share stay disabled and the modal's
  "Sharing from" row reads "Name your station"
  (`pairing-modal-name-needed`). `wait-for-local-pairing-ready.yaml` names it
  "E2E Station" in place (`pairing-modal-sharing-from` ›
  `pairing-modal-name-input` › Enter) before waiting for Copy.
- **Reaching a tab root.** Every route other than Home and Dashboard
  (Personal Pairing, Account, Station name, …) belongs to the Settings tab.
  Selecting a different tab replaces the entry with that tab's root
  (`router.replace`); tapping the ACTIVE tab pops a sub-page to its
  root (`router.dismissTo`) and scrolls a root to top
  (`src/components/AppBottomNav.tsx`). A root restores the scroll offset it
  had when last left (`src/layout/NavigationScroll.tsx`), so after a swipe to
  the end, `nav-home` then `nav-settings` brings Settings back scrolled down:
  tap the active tab until the title shows (`open-settings-root.yaml`,
  which first asserts that no Settings sub-page opened; it is a navigation
  helper, not evidence of tab-root behaviour).
  A sub-page's back row is `router.back()`, which after a deep link
  returns to the previous screen, not Settings. Hosted setup hides the
  navigation entirely (unmounted, so `nav-home` is not visible there).
- **Process death vs force stop.** `killApp` on Android is `am kill`: a
  system-initiated death of the backgrounded UI process (send it Home first)
  that leaves the station's `:ConduitService` foreground service running.
  With the REAL station running it did not kill the UI process (consistent
  with the UI process hosting `LoggingContentProvider` and
  `ConduitStateService`, which a client connection from `:ConduitService`
  keeps important; not verified with dumpsys): the relaunch resumes
  the previous route, so branch on the outcome (`process-restart.yaml`).
  Relaunch with `launchApp: stopApp: false` (`process-death.yaml`). The
  default `launchApp` and `stopApp` force-stop the package, which also kills
  the real station service (the mock keeps its running flag in
  AsyncStorage, so the builds differ after a force stop). A new process
  always opens Home (no navigation state restoration), which flows use to
  prove the kill happened.
- **No `hideKeyboard` on pages that save on leave.** On Android it can press
  Back when no keyboard is up, leaving (and saving) the page early. Press
  `back` in a bounded `repeat` that stops once a page-only element is gone
  (`name-leave-background.yaml`, `auth-cancel.yaml`).
- **Fields under the keyboard are not visible.** On hosted setup the email
  keyboard covers the E2E fields, so assert a typed value only after
  `hideKeyboard` (safe there: the keyboard is up after `inputText`, and
  leaving saves nothing) — `auth-cancel.yaml`, `sign-in-e2e.yaml`.
- **Device settings need `onFlowComplete`.** Flows that change airplane mode
  (`setAirplaneMode`) or the OS theme (`setDarkMode`, Maestro ≥ 2.9) restore
  them in the `onFlowComplete` hook, which runs on pass and on failure (not
  if Maestro itself dies). Record an unknown original state first, e.g.
  `assertDarkMode` inside an `optional` `runFlow` that sets an `output.*`
  flag (`theme-live-os.yaml`).
- **System time picker (Quiet hours).** From/To open Android's framework
  `TimePickerDialog`; `pick-system-time.yaml` switches it to keyboard mode
  (`android:id/toggle_mode`) and types into `android:id/input_hour` /
  `input_minute` (AM/PM spinner on 12-hour devices), then OK
  (`android:id/button1`). Callers set `output.pickHour24`, `pickHour12`,
  `pickAmPm`, `pickMinute` with `evalScript`; the AM/PM spinner is matched
  in any locale (“AM”, “am”, “a.m.”). Assert times with regexes that accept
  both clocks, any locale's AM/PM spelling and any space before it (plain,
  no-break or narrow no-break), e.g.
  `'.*(21:30|9:30.?[pP]\.?.?[mM]\.?).*'` (single-quoted in YAML, so the
  backslashes reach the regex) — it matches “21:30”, “9:30 PM”, “9:30 pm”,
  “9:30 p.m.” and “9:30 p. m.”.
- **Slider values: read, then move until they change.** A
  `swipe: { from: { id: <slider>-track }, direction: RIGHT }` starts at the
  track's centre, so it moves the thumb by about half a track and may stop
  short of the next step (a 1–2 range needs more than half). Released thumbs
  keep their position, so read the value with `copyTextFrom` first, repeat
  the swipe (bounded) while the value is unchanged, then compare numbers
  with `assertTrue` (`local/quiet-hours.yaml`).
- **Leaving another app (Ryve handoff).** After Conduit hands a link to
  another app, do not rely on system Back to return: the other app may keep
  the foreground (splash, own back stack). Use `stopApp: <other appId>`
  (never `clearState` it, never touch its UI), then
  `launchApp: { appId: ca.psiphon.conduit, stopApp: false }`, which brings
  Conduit's existing task back without restarting it
  (`local/ryve-handoff.yaml`).
- **Ryve claim status (Android).** Ryve reports which stations it has
  claimed over IPC; flows inject that report instead through the E2E-only
  targets on Settings › Rewards: `e2e-ryve-claim-status-claimed`,
  `-partial` (all stations but the last), `-unclaimed` and `-unknown`
  (nothing checked). Each goes through the native validation path, shows
  `e2e-ryve-claim-status-injected-<kind>` once accepted, and stands in for
  Ryve being installed until the app restarts (`local/ryve-claimed.yaml`,
  `hosted/ryve-claim-partial.yaml`).
- **Reset isolation:** destructive/account flows start from `reset-app`
  (`clearState` + iOS `clearKeychain`).

## Adding a new flow

1. Reuse subflows: `reset-app`, `launch`, `wait-for-ready`, `onboarding-complete`,
   `sign-in-e2e`, `go-to` (DEST), `purchase-plan`, `delete-account`, `select-text`,
   `wait-for-local-pairing-ready`, `swipe-to-end`.
2. Add a `testID` to any new control you tap (`area-action`, e.g. `settings-save`);
   keep changes to shared primitives as optional `testID` passthrough props.
3. Platform-gate keyboard/text-selection steps; match rows with wildcard regex.
4. Tag it; if it mutates backend state, make it clean up after itself.
