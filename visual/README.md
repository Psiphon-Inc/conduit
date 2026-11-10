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

### Network guard (`verifier-network-guard.mjs`) — defense in depth, not a sandbox

Every browser in `visual/` and `ci/web/` comes from
`launchGuardedChromium()`, which takes no options. It configures Playwright
and Chromium so the browser's traffic stays on the literal loopback hosts
`127.0.0.1`, `localhost` and `[::1]` unless a verifier fulfils a request with
an explicit mock. Code in the same Node process could undo it: it is not an
OS sandbox and does not replace one (see "Running the gate").

- Route guard: the first `context.route("**/*")` of every context aborts
  non-loopback requests; a verifier's own later handlers run first, so
  `route.fulfill` mocks keep working. Non-loopback WebSockets are closed.
- Deny proxy: Chromium sends every request except to the three literal
  hosts to a local proxy that answers 403 / refuses CONNECT (scheme and
  host recorded). The bypass list starts with `<-loopback>`, so
  `*.localhost` and other 127/8 addresses are proxied (refused) too; a later
  handler's `route.continue()` also ends there.
- No name resolution except the three hosts (`--host-resolver-rules`);
  WebRTC forced through the proxy; QUIC off.
- Narrow API: no launch options (`args`, `ignoreDefaultArgs`, `proxy`,
  `channel` …); context options from `ALLOWED_CONTEXT_OPTIONS` only (no
  proxy, client certificates, credentials, recording; downloads off); no
  tracing (`context.tracing`, `browser.startTracing`); no browser CDP
  session; a context CDP session sends only `NARROW_CDP_COMMANDS`; no
  `context.request`/`page.request` (Node-side HTTP past the route guard;
  `dispose` still works for `close`); no `browser.bind` (it starts a
  Playwright server on a host/port or pipe for remote clients), no
  `browser._newContextForReuse` or `_innerNewContext` (they skip the
  context guard). Every method of the pinned client Browser class is
  inventoried as refused, wrapped or allowed (`PLAYWRIGHT_BROWSER_MEMBERS`,
  pinned by a test that reads the class from the package).
- The gate preloads `verifier-network-guard-preload.mjs` into every child
  (`NODE_OPTIONS=--import=<file URL>` from `nodeOptionsImporting`, so a
  path with spaces, quotes or non-ASCII is one option; a path with a
  backslash cannot be imported as ESM and is refused; an inherited
  NODE_OPTIONS is dropped). A bare `chromium.launch()` is guarded and every
  other real egress member of the pinned Playwright is refused
  (`PLAYWRIGHT_EGRESS_MEMBERS`, inventoried from its prototypes and pinned
  by a test): `launch`, `launchPersistentContext`, `launchServer`,
  `connect`, `connectOverCDP`, `_connect`, `_connectToWorker` and the
  server launcher on chromium, firefox and webkit; `_android.devices`,
  `connect`, `launchServer`; `_electron.launch`; `request.newContext`. A
  member that no longer exists stops the preload (no stubs are invented).
  In-process code can still reach Playwright's protocol connection or load
  another copy of it; only the OS sandbox closes that.
- Node-side requests in tooling use `fetchLoopbackUrl` (loopback only, no
  redirects). The coverage test is a spelling-based scan of today's files;
  it prevents nothing.
- Deterministic online fixture (not a network layer): an init script that
  every guarded context gets before its first page makes `navigator.onLine`
  a read-only getter returning true in every frame and popup. Without it,
  Chromium in a sandbox with no external network reports offline, and the
  app (expo-network) shows its offline screens instead of the online cases
  verifiers check. It changes no network behaviour (every request and
  WebSocket above is refused exactly as before) and proves nothing about
  internet access or a live auth SDK. Offline UI is verified through the
  app's explicit offline fixtures (e.g. the lab's cloud-setup
  `setupStep=offline`), which do not read the browser's network state;
  `context.setOffline` is refused because the fixture would hide it.

### Screenshot privacy (`screenshot-privacy.mjs`)

Every screenshot written with a `path` (page, locator or element handle) is
captured in memory with the private regions painted magenta
(`PRIVATE_SCREENSHOT_REGIONS`: revealed QR codes `[data-testid$="-qr-code"]`,
the pairing link preview `pairing-page-link`, the W6 code
`desktop-sign-in-code`), checked, then written; `page.pdf` is refused.
Screenshots without a `path` stay unmasked for pixel assertions and are
never persisted. Refusals (nothing written, `ScreenshotPrivacyError.code`):
`unsupported-option`; `unsupported-frame` (a visible iframe, frame, embed,
object, portal or fencedframe in the document or any open shadow root,
nested, or a child frame in Playwright's frame list whose owner is visible
or unresolvable); `private-content-outside-regions` (the app's QR module
path or credential-shaped text by the app's grammar, below, in rendered
text read per block as its inline flow (a code split over adjacent inline
spans is read whole, also around a `display: none` element, which has no
box; hidden-but-laid-out text, a block or a `<br>` break the flow), form
values and `placeholder`/`alt`, also in open shadow roots, outside every
region); `mask-not-proven` (see below); `qr-visible`. The checks run again on the
captured state before the write. Diagnostics name only fixed kinds and
allowlisted test IDs (`DIAGNOSTIC_TEST_IDS`, else "unknown"). Limits: text
drawn in canvas/images, closed shadow roots and unrendered attributes
(`aria-label`, `title`) are not read (QR codes in pixels are caught by the
finder check; frames in closed shadow roots only through the frame list);
text split over separately laid-out boxes (flex/grid items) is read per box;
this is not general data-loss prevention.

Registered-region coverage (`regionCoverage`): the public scan skips
everything inside a registered region, so everything inside it that can
paint must be proven masked before anything is written, wherever it
paints: the region's own box (if it has one), the box of every shown
element inside it (open shadow roots included), and every line box of its
visible text (DOM Range client rects; a DOM with no text geometry at all
falls back to the text's parent box). Regions and every element inside
them are passed to Playwright's mask. Each area is reduced only by the
overflow clipping of ancestors with a supported clipping box (block,
inline-block, flex or grid display and a non-empty box); `display:
contents`, inline elements, table parts, zero-size boxes and unknown
displays never clip, whatever their computed overflow, and absolutely or
fixed positioned content escapes clips below its containing block. Every
area in the capture must show the mask color over each device pixel wholly
inside it (inset up to 2 CSS px). Refused (`mask-not-proven`): an area
with no whole device pixel, visible text with no geometry (or geometry
that fails), and any area not painted. Clipping is modelled
conservatively, so refusals that a fuller CSS model would avoid are
accepted false positives; nothing visible is dropped because of a computed
overflow alone. Pseudo-element content (`::before`/`::after`), canvas and
images inside a region are covered only as far as their element's box is.
This is a bounded contract over the geometry the DOM reports, not
data-loss prevention and not a defense against renderer exploits.

Credential grammar (`credential-grammar.mjs`), from the app's parsers
(pinned by `credential-grammar.test.mjs`): app-scheme links; http(s) links
with `/pair/` or a `claim`/`code`/`state`/`code_challenge`/
`desktop_account` parameter; any maximal run of 16+ URL-safe characters (the
shortest product credential: desktop sign-in code, account hint; letter-only,
digit-only and `-`/`_`-segmented included); any run of 43+ standard base64
characters (compartment ID); raw or after up to three rounds of percent,
`\uXXXX` or `\/` unescaping (more is refused). There are no "public word"
or source-text exceptions: an identifier of 16+ URL-safe characters (a test
ID, a label) in free text is redacted like a code. Limits: codes split by
spaces or over separate boxes, other encodings, and personal data that is
not credential-shaped.

Evidence text: structural first. APCA samples from private regions record
"[private region]"; the pool keeps a verifier's exit, verdict counts,
allowlisted finding codes (hosted-auth rejection classes) and a coded failure
name, never the text after a verdict or raw output; errors are
`classifyEvidenceError` codes; URLs lose userinfo, query and fragment;
artifact file names are fixed purpose labels and ordinals, never page
strings. Every report a verifier or the sweep writes goes through
`writeEvidenceJson` / `writeEvidenceText`, which apply `redactEvidenceText`
(the grammar above) to every string. The only exceptions are
field-specific and code-owned: object keys in `EVIDENCE_SCHEMA_KEYS`, and
the values of the keys a writer names in `trustedKeys` (the sweep's
`ACCEPTANCE_TRUSTED_KEYS`: screen ids, check names, fixed artifact names,
unit ids, verifier scripts and coded summaries; still never a link or an
escape). Verifier reports name no trusted keys, so their labels of 16+
URL-safe characters show as `[redacted]`. A source scan keeps `verify-*.mjs`
from writing JSON reports or screenshot buffers any other way and from
writing accessibility dumps. The sweep and the gate print only coded
errors at their outermost boundary.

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
# codes recorded; network guard preloaded); hosted-auth and the desktop
# handoff isolation run against the synthetic-auth export at --auth-url:
node visual/verify-web-acceptance.mjs --verifiers --auth-url=http://127.0.0.1:8192
# --only-verifiers=<script,…>: rerun some verifiers only (needs --verifiers)
# subsets: --only=home,settings  --sections=screens,hover,pointer-focus,motion,modals,resize,history
# --verifier-concurrency=<n>: verifiers at once (default 4; 1 = one by one)
```

Coverage (`web-acceptance-coverage.mjs`) is decided from planned vs
COMPLETED units of work (a screen at a width and skin, hover in a skin, the
modals at a width and skin, …) before `report.json`, `matrix.md`, the
summary or the exit code: a unit completes only when its audit returns
normally AND recorded at least one validation check of its own; one that
throws or checks nothing is recorded as a coded failed row (not a
validation check) and stays incomplete. "Full" needs every possible unit
completed and every verifier executed with exit 0; a scope, a skipped verifier or a
waiver makes it "partial"; an incomplete planned unit, a failed check, or a
planned verifier that did not run, is missing or exited non-zero fails the
run. There is no replay: `--from-report` and any unknown option are
refused, as are unknown `--only`/`--sections`/`--only-verifiers` names and
verifier options without `--verifiers`. Under the gate the report records
the gate's run id and nonce and the planned/completed facts. What is judged
is what is saved (`web-acceptance-report.mjs`): the verdict is recomputed
from the facts as serialized and as read back from report.json, and the
matrix is rendered from the file read back; a mismatch fails the run as
`report-serialization-mismatch`.

#### Full gate (`npm run web:gate`): two phases under a trusted host adapter

The gate is not run by hand and never as one container. A trusted host
adapter runs it as two jobs, each in a fresh container, and only the host's
own final receipt is authoritative about isolation. Without `--phase` the
gate refuses before writing anything (fail by default).

Supported host contract (the adapter in the external sandbox,
`run-web-gate.sh --input=<id> --tag=<t> [--accept-unverified=verify-hosted-auth.web.mjs]`,
implements it; another CI may implement the same boundary):

1. derive the source and tooling commits from the input; mount
   `/work/conduit` (checkout, `.git`, `visual/` and `node_modules`)
   read-only in both jobs, with no `node_modules` above it;
2. **build job**, fresh container, network off, writable `/scratch` only:

    ```sh
    npm run web:gate -- --phase=build --scratch=/scratch/gate \
      --source-sha=<S> (--tooling-sha=<T> | --tooling-draft)
    ```

    It checks the inputs, archives the source to `<scratch>/build/source`
    and builds exactly `<scratch>/handoff/dist-plain/**` and
    `<scratch>/handoff/dist-synthetic-auth/**`. It writes no evidence,
    report or receipt and refuses every verify-only option (`--handoff`,
    ports, `--no-verifiers`, selectors, waivers);

3. the host confirms the build container is removed (every process in it
   gone), exports the handoff with a bounded, strict copy, fingerprints it,
   and mounts it read-only, once, into the next job; the build job never
   sees the verify job's evidence;
4. **verify job**, a new container with a fresh `/scratch`:

    ```sh
    npm run web:gate -- --phase=verify --scratch=/scratch/gate --handoff=/sbx/handoff \
      --source-sha=<S> (--tooling-sha=<T> | --tooling-draft) \
      [--no-verifiers] [--only=…] [--sections=…] [--only-verifiers=…] \
      [--verifier-concurrency=<n>] [--accept-unverified=verify-hosted-auth.web.mjs]
    ```

    It checks the handoff (existing, canonical, read-only, outside the
    scratch and the checkout, exactly the two export folders, each with a
    regular `index.html`, regular single-link files only, every path
    component printable ASCII without `\`), extracts a fresh app source from
    the read-only git objects only for verifiers that read it (no build
    script runs), serves the handoff exports, runs the sweep and verifiers
    from the read-only `visual/`, binds the acceptance report to this
    invocation (run id and nonce) and recomputes its verdict from its facts,
    rechecks the source, tooling and handoff, and writes
    `<scratch>/evidence/{web-gate-receipt.json,acceptance/**,verifier-logs/**}`;

5. the host validates the receipt (identity, fingerprints, exit) and binds
   the final coverage to exactly those two jobs.

The repository's receipt holds verification facts, not proof of isolation.
Its schema, with synthetic values:

```json
{
    "schema": "conduit-web-gate-receipt/4",
    "phase": "verify",
    "run": "run-synthetic",
    "source": {
        "commit": "<40 hex>",
        "tree": "<40 hex>",
        "contentFingerprint": "<64 hex>"
    },
    "tooling": {
        "kind": "commit",
        "commit": "<40 hex>",
        "tree": "<40 hex>",
        "fingerprint": "<64 hex>"
    },
    "handoff": {
        "provenance": "adapter-supplied",
        "exports": [
            { "variant": "plain", "fingerprint": "<64 hex>", "fileCount": 120 },
            {
                "variant": "synthetic-auth",
                "fingerprint": "<64 hex>",
                "fileCount": 121
            }
        ]
    },
    "coverage": {
        "level": "full",
        "passed": true,
        "gateReasons": [],
        "acceptance": { "coverage": "full", "passed": true, "reason": null }
    },
    "integrity": {
        "verifiedAtEnd": true,
        "changedDuringRun": [],
        "acceptanceExit": 0,
        "acceptanceClean": true
    },
    "exit": 0
}
```

A DRAFT tooling is `{ "kind": "DRAFT", "fingerprint": "<64 hex>" }`.
`integrity` is an addition to the proposed schema (the end-of-run
rechecks); `coverage.level` is `full`, `partial` or `none`.

Fingerprints (exports, source, tooling) are SHA-256 over every regular
file's path relative to the folder root (`/`-separated, sorted by byte
order, ASCII for the handoff), each fed as `path`, a NUL byte, the
lowercase hex SHA-256 of the content, and a newline; `fileCount` is the
number of files (folders are not counted). `web-gate-archive.test.mjs`
checks an independent Python reading of this rule against the gate's.

Refusals print fixed codes (`phase-required`, `option-not-accepted`,
`value-malformed`, `argument-malformed`, …) and never echo an argument,
value or path. Other rules, both phases:

- options: the gate's own plus, for verify only, `--verifier-concurrency`,
  `--only`, `--sections`, `--only-verifiers`, `--accept-unverified` (each
  with a value grammar); `--from-report`, `--auth-url`, `--verifiers`,
  `--evidence`, `--dist`, `--manifest`, `--keep-dist` and anything else
  are refused; commits are 40 hex digits;
- `--scratch`: absolute, empty or missing, not a symlink, no backslash,
  outside the checkout by canonical path;
- tooling: never copied. The sweep and verifiers run from the checkout's
  own `visual/`, which must not be writable by the gate (it refuses
  otherwise: this reflects the sandbox, it does not create it), hold only
  top-level `.mjs`/`.json`/`.md` files and the ignored `baselines/` (no
  nested folder such as a `node_modules` shadow, no link), and be exactly
  `visual/` of `--tooling-sha` (git blob ids) or an explicit
  `--tooling-draft` named by fingerprint; the only dependency folder on the
  resolution path is the checkout's real `node_modules`;
- app source: `git archive` of `--source-sha` after checking its tree
  holds regular files only; tracked `.env*.example` files removed, any
  other `.env*` refused; fingerprinted;
- exports (build): `expo export --platform web` under `env -i` with exactly
  `exportEnvironment` (scratch HOME/TMPDIR/caches, `CI=1`, `EXPO_OFFLINE=1`,
  `CONDUIT_BUILD_GIT_HASH=<short sha>`, the fake HCB
  `EXPO_PUBLIC_HOSTED_BASE_URL=http://127.0.0.1:18181`,
  `EXPO_PUBLIC_VISUAL_LAB=1`; `synthetic-auth` adds
  `buildSyntheticClerkPublishableKey()` for the reserved
  `clerk.example.invalid`), each step in its own process group with output
  discarded; a step fails unless its result is `clean`: exit 0, spawned,
  its group empty at its exit, that emptiness provable (only ESRCH from
  the probe counts as empty) and its pipes closed within a 1 s grace. A
  descendant that leaves the group without holding the pipes is not seen:
  removing the build container is the host's boundary, never this check;
- serving (verify, `static-server.mjs`): the export root must be a real
  folder; the root and every ancestor keep the identity they had at start,
  checked on every request; a symlink or special file anywhere is a 403;
  an unreadable component is a 500; files open without following a final
  link; no guarantee for the instant between check and open;
- the verdict (verify): the acceptance report counts only if it names this
  invocation; coverage and passing are recomputed from its facts
  (`verifyGateAcceptanceReport`); any change to source, tooling or handoff
  during the run fails it.

Hosted auth: the real auth SDK and Google OAuth cannot run behind the
network guard. `verify-hosted-auth.web.mjs` verifies the SDK-unavailable
fallback (an unhandled rejection there is a FINDING and exit 1) and exits 3
(UNVERIFIED) for the real-SDK scenarios. Only that executed exit 3 can be
waived (`--accept-unverified=verify-hosted-auth.web.mjs`), and a waived run
is reported as PARTIAL coverage: an offline-fallback result, not a real
auth SDK or OAuth result. A verifier that did not run (no synthetic-auth
export) or any exit 1 is never waivable. The receipt's `coverage` is full
only when the acceptance report says full and the verify phase was not
scoped (`--no-verifiers`, `--only`, `--sections`, `--only-verifiers`).

#### What each job's container must provide

No external network (the verify job needs its own loopback namespace for
the local servers; the fake HCB uses the fixed port 18181), an empty
environment from an allowlist, `/work/conduit` read-only (checkout, `.git`
objects for both commits, `visual/`, `node_modules`, toolchain), a
read-only browsers folder (`PLAYWRIGHT_BROWSERS_PATH`, verify only), writes
only to `/scratch`, every process removed with the container, and CPU,
memory, process, file-size and wall-clock limits. No Docker socket, nested
containers or extra privileges are needed inside. The network guard and
the gate's checks are defense in depth, not that sandbox; macOS Seatbelt
cannot provide it (no isolated loopback, no memory limit), so on macOS
only the logic tests run.

Scope: this is not data-loss prevention and not protection against a
renderer or kernel exploit; the build artifacts may hold arbitrary app
JavaScript (the verify job runs it in the guarded browser), but the build
process cannot write the verification facts. Text in images or canvas,
codes split by spaces or across separate flex boxes are not detected.

Each pooled verifier runs in its own supervised process group: a process
left in its group (killed), a group that cannot be proven empty or pipes
held past the grace make the verifier fail with a coded failure and no
exit status; only a clean lifecycle keeps its exit code (hosted-auth 3, a
FINDING's 1). Process groups are defense in depth; the container boundary
is what contains a process that leaves its group.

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
