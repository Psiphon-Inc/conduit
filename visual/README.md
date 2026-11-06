# Visual golden-state harness

Deterministic screenshot capture and comparison for Conduit's orb rendering,
built for the React Native Skia migration
(`docs/plans/react-native-skia-migration.md`). Baselines are generated locally
when a visual comparison is needed and are intentionally not committed.

## Layout

```text
visual/
|-- baselines/native/{mobile,desktop}/<scenario>.png  local, gitignored goldens
|-- tolerances.json                                  optional per-scenario tolerances
|-- capture.mjs, compare.mjs, lib.mjs                toolchain
`-- README.md

artifacts/visual-diff/          gitignored
|-- current/<renderer>/...      latest captures
|-- diff/...                    difference heat maps
`-- reports/report.{json,html}  comparison reports
```

Scenarios are defined once, in
`src/components/orb-scene/visualScenarios.ts`. The capture scripts read the
registry from the running lab page, so there is no second copy to keep in
sync. Scenario ids are baseline filenames — renaming one orphans its golden.

## Quick start

```sh
# 1. Serve the web app (no browser window is opened; port 8090)
npm run visual:serve

# 2. Generate a local baseline, then capture the renderer into artifacts/
npm run visual:update-baselines
npm run visual:capture-native

# 3. Compare captures against the local goldens
npm run visual:compare
open artifacts/visual-diff/reports/report.html
```

Point the tools at a different server with `CONDUIT_WEB_URL=http://...`.

`visual:compare` compares `current/native` against the locally generated
native goldens.

## The lab route

`/orb-lab` is a development-only web route (enabled under `__DEV__` or
`EXPO_PUBLIC_VISUAL_LAB=1`; it redirects home otherwise and is a no-op on
native). All state lives in the URL, so any view is shareable:

```text
/orb-lab?scenario=two-first-contact&skin=classic-dark&progress=0.45
/orb-lab?scenario=swap-050&skin=current&viewport=desktop
/orb-lab?scenario=light-touching&skin=classic-dark&chrome=0
```

The lab uses the production SVG/native/Reanimated renderer only. Params: `scenario`,
`progress` (0..1 frozen scrub), `play=1` (live animation), `viewport`
(`mobile | desktop | fit`), `bg` (`black | white | mauve`), `theme` (0-3
override), `skin` (`current | classic-dark`), `chrome=0` (controls hidden, used
for capture).

Skin is a URL-only preview: it never reads or changes the saved Settings choice.
Missing or invalid skin selects Classic Light (`current`). Classic Light retains the lab's original
`black` background (#231F20); Classic Dark defaults to true black (#000000).
An explicit `bg` overrides either. Readiness resets when the skin changes.
For full app inspection, use Settings → Appearance, then return Home or Account;
the selection applies immediately and survives a reload. QR codes and sign-in
brand badges intentionally retain their original high-contrast colors.

Run `CONDUIT_WEB_URL=http://localhost:8090 node visual/verify-skins.mjs` for a
browser smoke test of click/keyboard selection, reload persistence, failed-write retry, invalid
localStorage fallback, and non-persisting lab previews. It saves Settings/Home
screenshots and eight deterministic scenes per skin under
`artifacts/visual-diff/skins/`. Production exports must enable the lab with
`EXPO_PUBLIC_VISUAL_LAB=1` when building.

## Determinism

Scenarios render with `visualTest={ frozen: true, progress }`
(`src/components/orb-scene/visualTestControl.ts`), which pins every
autonomous animation source:

- the scene light clock (`useFrameCallback`) is stopped and set to
  `progress * 20s`
- entry fades, springs, theme timings, and mode transitions resolve to their
  targets instantly
- slot swaps sit mid-arc at exactly `progress`, using the same sine-arc
  geometry as the animated path
- provisioning markers orbit to `progress`
- connection lights are seeded (`connectionLightSeed`) instead of
  `Math.random`, and reduced-motion is pinned to a scenario-controlled value

`visualProgressForLightLfo()` solves for the progress that places a given
light at a target trajectory LFO (-1 spawn, -0.6 orb edge, 0 center), which
is how the `light-*` scenarios pin approach/contact/absorption states.

Capture waits for `[data-visualready="true"]`, set only after fonts resolve
and the frozen scene has settled, then screenshots the
`[data-visualstage="<renderer>"]` element. Repeat captures of the same
commit are byte-identical.

## Baseline policy

- `visual:capture-*` and `visual:compare` never write to `visual/baselines/`.
- Generate or refresh local goldens explicitly with
  `npm run visual:update-baselines`. The output is gitignored.
- There is intentionally no universal pass/fail pixel threshold: CanvasKit
  and DOM/SVG antialiasing legitimately differ. Add opt-in, scenario-specific
  tolerances to `visual/tolerances.json` after observing real output:

    ```json
    { "mobile/swap-050": { "maxChangedPct": 1.5 } }
    ```

    Comparisons exceeding an explicit tolerance (or missing images) fail the
    run; everything else is reported for human review. Human approval remains
    authoritative for metaball and glow states.

## Browser isolation

Capture always runs the Playwright-managed headless Chromium
(`npx playwright install chromium`) with a fresh ephemeral profile per run.
It never launches or reads your own Chrome installation or profiles. Note
that `npm run web` (unlike `visual:serve`) passes `--web` to Expo, which
auto-opens your default browser.

## Adding a scenario

1. Add an entry to `ORB_VISUAL_SCENARIOS` in
   `src/components/orb-scene/visualScenarios.ts` (unit tests validate ids,
   progress range, and orb references).
2. Inspect it interactively at `/orb-lab?scenario=<id>` and scrub `progress`
   to the state you want frozen.
3. Run `npm run visual:update-baselines` when you need a fresh local comparison
   set.

## Caveats

### Conduit 2.6 navigation shell evidence

Run the server on port 8093, then set `CONDUIT_WEB_URL=http://localhost:8093`
for `verify-navigation.mjs`, `verify-ux-foundations.mjs`, `verify-skins.mjs`
and `verify-hosted-promotion.mjs`. They write only to ignored
`artifacts/conduit-2.6/navigation/web/`. Navigation covers
320/390/1280/1440 in both skins, 600px cap, measured target geometry, backdrop
blur, keyboard/focus, delayed OAT tooltip, toast clearance, real Settings scroll
retention/active-tab scroll-to-top, tab-root restoration/Account back, 320px en-XA
fit and flow hiding. Foundations also verifies modal toast paint and keyboard action.
`navigation/geometry.json`
records browser measurements. Pixel native blur/performance acceptance is separate.

### Conduit 2.6 Home evidence

The 2.6 verifiers now write to `PACKAGE_EVIDENCE_ROOT` (`visual/lib.mjs`):
`artifacts/conduit-2.6/home/web/` by default, or `CONDUIT_EVIDENCE_ROOT` for
another folder, so earlier evidence is not overwritten.
`verify-home.mjs` covers the real web Home (header/logo geometry, Home cards 12
above the nav, 600 clamp) and `/orb-lab?scenario=home-states` (fixture station:
OFF/LIVE, optimistic rollback toast, Cloud owned/absent/signed-out, Cloud cards
without an X even after a stored dismissal, pairing modal centring/copy toast/Escape/focus return/morph, slider
preview → restart confirmation cancel/confirm, Quiet hours summary) at
320/390/1280/1440 in both skins. It measures APCA Lc for every Home text element
against its composited background (text hidden) and writes `home/home-report.json`.
Lab parameters are documented in `HomeStatesPreview.tsx`; `play=1` animates the
orb under the blurred nav as a web proxy only — Pixel frame pacing is a device check.
It also covers the Home orbs (`HomeOrbs`): Figma geometry, live/off labels, Cloud orb
only when owned, orb tap → card focus/collapse/scroll/PERSONAL emphasis, no
modal/toggle/“Tap to Turn On”, and 600ms/shine motion. Run it with
`CONDUIT_EVIDENCE_ROOT=artifacts/conduit-2.6/home/web`.

### Conduit 2.6 integrated web acceptance

`verify-web-acceptance.mjs` sweeps the integrated web app — every real route
plus the visual-lab states web cannot reach (Android local station, Cloud
owned, the tall Cloud + Station settings Home) — at 320×640, 390×844,
1280×800 and 1440×900 in both skins. It records one row per check instead of
stopping at the first failure: deep link, bottom nav at every width (no
sidebar), 600 clamp, horizontal overflow, targets ≥ 44, end-of-page
clearance under the floating nav and pinned Home cards, APCA over the whole
scroll height (`measureTextApca` with `occluders`/`exclude`/`unclippedOnly`;
75 body, 45 titles 24px+, 30 disabled via `apcaRequirement`; opaque, no text
opacity; primary text token `#1A0F30` light / `#F1F8FC` dark), nav labels
APCA at every scroll position, keyboard Tab order, a 2px focus ring that
focus actually paints (compared with a pre-focus snapshot) in the skin
accent, focused controls not under the nav (2.4.12-level: any overlap fails,
with the obscured % and a `focus-obscured-*.png` capture), pointer focus (a
mouse click and a touch tap on a menu button, Home cards, a Button, a row, a
switch, a segmented control, a Ryve modal button (mouse pressed and released
off it) and an Appearance radio leave no focus ring or pressed paint; the next Tab paints the accent ring;
`pointer-focus-*.png`),
hover paint and the OAT tooltip, Escape on dismissible vs
nondismissible modals with focus restore and trap, toast clearance, Reduce
Motion, resize and tab/back/forward/reload/deep-link history.

```sh
CONDUIT_WEB_URL=http://localhost:8117 node visual/verify-web-acceptance.mjs
# also run every other verify-*.mjs standalone as a child process (exit
# codes recorded); hosted-auth runs in full against a --no-dev server:
node visual/verify-web-acceptance.mjs --verifiers --auth-url=http://localhost:8118
# subsets: --only=home,settings  --sections=screens,hover,pointer-focus,motion,modals,resize,history
# --verifier-concurrency=<n>: verifiers at once (default 4; 1 = one by one)
```

#### Full gate, the fast way (`npm run web:gate`)

```sh
npm run web:gate                       # export, serve on :8191, sweep + verifiers
npm run web:gate -- --port=8192 --verifier-concurrency=2
npm run web:gate -- --dist=/tmp/conduit-web --keep-dist   # reuse an export
npm run web:gate -- --no-verifiers --only=home            # sweep subset only
```

`visual/web-gate.mjs` builds `expo export --platform web` once (with
`EXPO_PUBLIC_VISUAL_LAB=1`, so the `/orb-lab` fixtures exist in a production
bundle), serves it with `visual/static-server.mjs` (production routing as in
`ci/web/nginx.conf`: existing files as is, missing assets 404, every other path
falls back to `index.html`), runs the sweep and every verifier against it, then
stops the server and deletes the temporary export. The same server is the
`--auth-url`: the hosted-auth verifier needs a production bundle (no Expo
development overlay over the auth SDK), which the export already is. Set
`CONDUIT_EVIDENCE_ROOT` as usual; the evidence layout is unchanged. The sweep fingerprints
the checkout before the sweep and pooled verifiers start and again after both
finish, and fails if it changed; the temporary export therefore goes to the
system temp folder (or the ignored `artifacts/` folder if `TMPDIR` points into
the checkout), and `--dist` refuses a path inside the checkout that git would
report.

Verifiers run in a bounded pool alongside the sweep, slowest first (the
previous `report.json` timings, else the hints in `verifier-pool.mjs`). On an
18-core laptop the full gate takes about 7 minutes at the default 4 and about
5 at 6 (the slowest single verifier is then the limit), against about 33
sequentially on a dev server; each verifier's own duration barely changes
under the pool, since most of it is animation and settle time. Each still writes only its own
subfolder and `verifier-logs/<name>.log`; progress lines print on start and
finish, and the summary keeps alphabetical order. Lower
`--verifier-concurrency` on a small machine; `1` reproduces the old sequential
run.

When to use which server:

- **Export (`web:gate`)**: the full gate and anything that should behave like
  the deployed web app. It does not watch files: rebuild after a change.
- **Metro dev server** (`npx expo start --web --port <n>` and
  `CONDUIT_WEB_URL`): iterating on one verifier or screen, with fast refresh
  and development warnings. The verifiers are the same; the sweep's
  `--verifiers` mode still accepts any `CONDUIT_WEB_URL` and `--auth-url`
  (a `--no-dev` server for hosted-auth in full).

It writes `acceptance/{report.json,matrix.md,*.png}` (and
`verifier-logs/`) under `CONDUIT_EVIDENCE_ROOT` (default
`artifacts/conduit-2.6/web-acceptance/web/`) and exits 1 when any check fails or any
verifier exits non-zero. Each existing verifier still runs standalone;
every verifier using `measureTextApca` (and `verify-home.mjs`) accepts Lc 30
only for text inside a disabled control — text whose nearest interactive
ancestor (`APCA_CONTROL_SELECTOR`: button, input, link, `role` button/switch/
slider/link) is `disabled`/`aria-disabled`, never any disabled container;
`verify-home.mjs` and `verify-settings.mjs` now also record `apcaMin` (lowest
Lc per measured state) in their reports.
Classic Light text drawn straight on the sub-page backdrop (the
`sub-page-backdrop-current` `ScreenGradient`, with no painted surface in
between: no painting ancestor, and no absolutely positioned painted layer
under the text such as `BlurGlass`'s fill/blur sibling; never Home or
onboarding) needs only Lc 55 (
`classifyLightSurfaceException` in `lib.mjs`). Settings, Account, Personal
Pairing, Quiet hours and Dashboard log how many samples used it and their
lowest Lc, and store that as `apcaExceptions` in `report.json`. Classic
Light text whose nearest painted surface is a glass card (`glassCardMarker`,
`data-glass-card="current"`, looking through `data-glass-card-tint` inner
tiles) has the same Lc 55 floor. Home applies it
too, and every verifier above plus `verify-home.mjs` reports it as
`apcaExceptions["light-glass-card"]`.
`node --test visual/sub-page-backdrop-classifier.test.mjs` pins the
classifier against synthetic DOMs in headless Chromium; it needs no server.

- Goldens are captured on macOS Chromium at `deviceScaleFactor: 1`. Other
  OS/GPU stacks may rasterize differently; recapture baselines rather than
  comparing across machines.
- The `native` renderer is a placeholder panel until the migration's native
  orb primitives land (plan phases 5-8).
