# Android performance instrumentation

The canonical before/after procedure is the
[performance measurement playbook](measurement-playbook.md). This page only
documents the lower-level tools.

Performance instrumentation is opt-in at bundle time. Normal `npm run android`
builds do not mount the frame sampler, use the mock provider, or install the
isolated `ca.psiphon.conduit.perf` package.

## Build targets

```sh
# Seven deterministic moving lights: use for strict before/after comparisons
npm run perf:build:android:mock

# Three orbs, two active lanes, 19 moving lights: use as a stress test
npm run perf:build:android:stress
```

Both targets make an embedded production bundle, enable `[PERF]` sampling, and
build only `arm64-v8a` by default. They always animate: the script sets
`EXPO_PUBLIC_E2E_REDUCED_MOTION` to empty explicitly, so the mock target
(`EXPO_PUBLIC_E2E=true`) never inherits the Android mock E2E build's reduced
motion (`isE2EReducedMotion`, `scripts/e2e-build.sh android-mock`) from the
shell or an env file — perf runs measure real orb motion. The device's own
Reduce Motion setting still applies, so keep it off on the perf phone. They install alongside the normal development
app, so running the protocol no longer destroys normal app state.

For a shipping-size comparison, build the same ABI set on both revisions. The
current universal APK configuration is:

```sh
PERF_MOCK=1 \
PERF_ARCHITECTURES=armeabi-v7a,arm64-v8a,x86,x86_64 \
PERF_APK_OUT=conduit-perf-universal.apk \
npm run perf:build:android
```

## Physical-device runner

```sh
PERF_DEVICE=<serial> npm run perf:run:android -- \
  --apk="$PWD/conduit-perf-mock.apk" \
  --label="<git-sha>-baseline" \
  --workload=baseline-seven-light \
  --runs=3
```

The runner requires exactly one attached ADB device. Every repetition fresh
installs the perf package, uses Maestro to complete onboarding and start the
mock, settles for 30 seconds, resolves the measured tap targets, resets
counters, idles for 20 seconds, runs the measured interaction with ADB taps,
then idles for 20 seconds.

The measured interaction follows the current Home (since the 2.6 orb rebuild
an orb tap shines the orb and focuses its station card; there is no orb
modal) and mirrors `maestro/flows/performance/mock-interaction.yaml`: tap the
This Device card header (`home-card-this-device-toggle`) to collapse it, wait
one second, then tap the centre orb (`orb-primary`) to shine it and expand
the card again.

Results are written to `artifacts/perf-android/<label>/`: raw `gfxinfo`,
`meminfo`, and logcat captures; one JSON document per run; setup screenshots;
and `summary.json` containing three-run medians. The summary also records the
workload, APK SHA-256 and byte size, device/build metadata, animation scales,
thermal status, brightness, and battery-saver state.

Tap targets are found by testID, not calibrated coordinates: before counters
reset (outside the capture window) the runner reads `uiautomator dump`
(React Native exposes testID as the Android resource-id, which Maestro's `id:`
selectors also match) and taps the centre of each element's bounds. Each run
JSON records the points under `interaction` with their source. If the dump is
unavailable (for example uiautomator cannot reach an idle state while the orbs
animate), set all of `PERF_CARD_TOGGLE_X`, `PERF_CARD_TOGGLE_Y`,
`PERF_ORB_TAP_X` and `PERF_ORB_TAP_Y` to device pixels. There are no built-in
default coordinates, so a changed layout fails loudly instead of tapping the
sky.

## Card blur on the E2E build (logcat jank)

When only the E2E variants can be built (the `e2e-real-smoke` device runs),
compare the glass-card backdrop blur on and off from the job's logcat:

- `maestro/flows/performance/home-scroll-blur.yaml` (real E2E build; its orbs
  animate, the mock build is reduced-motion): fresh install → Home → station
  ON (waits up to 90 s for `conduit-running`; if it never goes live it logs
  that and saves `perf-scene-idle`, then continues) → This Device expanded →
  20 slow up/down swipe pairs at x = 12% between 35% and 70% of the height,
  bracketed by the `perf-start` / `perf-end` screenshots.
- `scripts/perf-logcat-jank.sh <logcat.txt> [--from=… --to=…]` prints the
  Choreographer skipped-frame events/total and the HWUI Davey count with
  p50/p95/max, for `ca.psiphon.conduit`'s PID(s) only.
- The OFF build is the same commit with `CARD_BACKDROP_BLUR_ENABLED = false`
  in `src/components/ui/GlassCardBlur.tsx`.

## Card blur device proof (pixels)

`maestro/flows/performance/home-card-over-orb.yaml` (mock or real E2E
build) screenshots the Home feed's top glass card over the centre orb, with
the station off and on, plus at rest (`card-over-orb-rest`,
`card-over-orb-off`, `-off-deeper`, `card-over-orb-on-rest`,
`card-over-orb-on`, `-on-deeper`). What the card area over the orb shows:

- a soft orb blob under a 40% white veil: the blur works;
- a crisp orb edge: no blur (target not found);
- a flat card with no orb: wrong sampled content.

## Interactive instrumentation

For exploratory development builds, these older commands remain available:

```sh
npm run perf:reset
npm run perf:report
npm run perf:session
```

They are useful for diagnosis, but their output is not a substitute for the
fresh-install, fixed-workload, three-run comparison protocol.
