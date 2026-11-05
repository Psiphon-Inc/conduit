# React Native Conduit native module

Personal pairing uses revisioned native readback, not the `paramsChanged`
dispatch promise. See [the pairing API contract](../../docs/personal-pairing-api.md).
`InproxyProvider` accepts a `ConduitModuleAPI` adapter or lazily resolves the
production adapter with `getConduitModule()`.

## Runtime settings and restart consent

`InproxyProvider` mounts one `InproxyRuntimeSettings` owner. Settings, Home and
Quiet hours share it via `useInproxyRuntimeSettings()` from
`runtimeSettingsReact.tsx`, returning `{ owner, state }`. Do not instantiate a
screen-local owner or call `selectInproxyParameters` directly from a user control.
The latter remains the provider's low-level hydration/identity reconciliation API.
Its legacy `Promise<void>` remains diagnostic-only on failure for existing pairing
callers; the runtime owner uses a private selection adapter that propagates failure
into `state.error`. No user control should infer success from the legacy promise.
If a hydration write fails after valid stored parameters were read, those validated
parameters remain a ready retry baseline; `persisted` is not advanced by the failed
write. A storage **read** failure exposes `load-failed` with a validated default
baseline using the current private key/compartment ID and core-safe Personal count.
It does not write defaults or dispatch automatically, and `release()` returns
`not-ready` until `owner.reload()` re-reads storage successfully, so stored values
are never overwritten by defaults. An explicit start still uses those defaults.
Starting from STOPPED adopts the stored next-start candidate only when it differs
(`adoptStartParameters`), keeping an unsaved preview when nothing changed.
iOS and `ERR_UNIMPLEMENTED`/`InproxyUnsupportedError` dispatches remain
informational at hydration, without a launch-time error diagnostic.
Web has no local runtime controls or native bridge; this hook is native-only.

- `owner.stage(patch: Partial<RuntimeSettingsValues>): void`: live preview only.
- `owner.release(patch?: Partial<RuntimeSettingsValues>): RuntimeEditResult`:
  validates and commits the preview. Returns `confirmation-required`,
  `queued`, `invalid`, `duplicate`, `no-op`, or `not-ready`. Home and
  Settings Station settings call this on slider release (no Save button).
  The Quiet hours page stages its switch, picks and slider moves in a
  page-local draft (no `stage`/`release`, no prompt while editing) and
  calls this once on **Done** with all five reduced fields; Cancel at the consent keeps that draft on the page.
- `owner.confirm(): RuntimeEditResult`: grants restart consent for that edit only.
- `owner.reload(): void`: after `load-failed`, re-read storage (never writes).
- `owner.cancel(): void`: discards the unsubmitted preview/confirmation and restores
  the baseline, with no persistence, dispatch or statistics reset for that edit.
  An already-applying edit cannot be cancelled/undone. Cancelling a newer preview
  invalidates all older pre-dispatch guards/completions, so an older stopped edit
  cannot reopen a confirmation after the station starts. An older write already
  in progress may still finish on disk (loaded on subsequent hydration); cancellation
  does not roll back that write or an already-delivered native intent.
  Cancellation clears an invalid draft error, but retains any outstanding
  `selection-failed`/`restart-failed` error, including across a declined retry
  confirmation, so retry is not mistaken for a no-op.
- `state.dirty`, `state.phase`, `state.error` and `state.ready` drive UI. Errors
  are `invalid`, `selection-failed`, `restart-failed` or `load-failed`; correct the
  input or call `release()` again to retry (`reload()` for `load-failed`).
  Never show a success toast/sound on `queued` or `dispatched`. `RestartConfirmation` is shared UI, with pending actions disabled.
  `EditableNumberSlider` has live `onChange`, optional release `onCommit`, and an
  optional controlled `stagedValue` for restoration without changing its baseline.
  Controlled values synchronize only outside an active drag; the thumb tracks the
  continuous finger position rather than rounded JS preview echoes, and after a
  successful release it keeps the committed value until the controlled value
  moves away from the echo present at release (no stale snap-back).
  Its step model is `src/components/sliderSteps.ts`: optional `steps` (uneven
  values, evenly spaced by index), a labelled `marker`, and a `ceiling` the
  thumb and the adjust actions stop at (the track still runs to `max`; a
  `ceilingHint` shows while the thumb is pushed past it and is announced when
  an increment is refused). Stacked sliders show step dots while the thumb is
  held (whole-number steps, thinned at narrow widths) and give a light haptic
  tick per step change on native.

The owner serializes selections and coalesces queued releases to the latest.
A failure of an edit that already has a newer edit queued behind it is
deliberately not surfaced: the newer edit carries the cumulative values, runs
next and reports its own outcome; `selectionFailed()` in `drain()` only runs
for the latest committed edit, so it never drops a queued one (comment and
tests in `runtimeSettings.ts` / `runtimeSettings.test.ts`). If that newer edit
is then cancelled at its prompt, the older failure stays unreported and
storage/native may hold the older values (no rollback).
**Restart prompt only with connected peers:** a committed edit on a
running station needs its own consent only when local connected peers
(`state.connectedPeers`, Public + Personal gauges fed by the provider's
`observeConnectedPeers`) are above zero or still unknown (`null` until the
running station's first statistics), or when the station state is unknown.
With zero connected peers the release is `queued` and restarts at once
(statistics still reset) with no consent UI; that waiver sticks to the edit,
so peers arriving mid-apply never prompt retroactively. The count is read at
each decision (release, and a guard check when a stopped edit finds the
station running). Stopped stations persist without consent, as before. Older asynchronous completions cannot replace a newer edit, and a live
preview is not overwritten by an earlier dispatch. Identity hydration invalidates
old work and blocks release until loaded. Identity/private key are deliberately
excluded from the editable values and are preserved from the provider baseline.
Storage writes and dispatch remain on the provider's existing serialized queue.
Stop during apply never invokes start/toggle; native persists for next start when
stopped or stop-requested. No Cloud operations are involved.

### What the states actually prove

- **Desired**: staged numeric values, potentially invalid while dragging.
- **Baseline**: last loaded or dispatch-permitted JS configuration used to restore
  controls. After a full current write, both provider and owner baseline advance
  **only if dispatch is permitted** (confirmed or the station is still stopped).
  A restart failure keeps these permitted values for retry/next start,
  rather than reverting controls to old limits while disk/native retain new ones.
  It is not a measured effective numeric limit.
- **Persisted**: full JS AsyncStorage write completed. This is separate from native
  persistence and may remain true even if subsequent dispatch fails.
- **Dispatched**: `paramsChanged` resolved, acknowledging delivery of the service
  intent only. Native first persists, then calls `resetStats()`/`restartPsiphon()`
  when running and changed. Stopped/no-op/stop-requested changes do not restart.
- **Observed-effective**: `state.station` and `state.observedPairing` are separate
  observations, never inferred from dispatch. Pairing readback supplies revision,
  `persisted` / `applying` / `applied`, and acknowledged compartment ID **only**.
  Numeric limits are **not read back by existing interfaces**; even a newer
  `applied` revision does not prove that a particular numeric edit was applied or
  that broker/peer limits are healthy. There is no request-to-revision correlation.
  A status-only event retains the last pairing readback, matching the provider's
  pairing query. Explicit refresh/malformed-state invalidation clears it; stale
  revisions are still rejected and the current revision can refill a cleared cache.

Native dispatch has a **15-second deadline**. An unresolved `paramsChanged` becomes
`selection-failed`, releasing both the provider queue and pending confirmation UI.
The user can inspect the station, edit/retry with fresh consent, or leave Settings.
Late promise resolution/rejection cannot publish old values over a newer retry.
The deadline does not cancel a native intent or prove whether it applied, and is
not a timeout for local storage I/O. No success is inferred from the timeout or
from a status event while waiting.
Background suspension/scheduling can make the JS deadline fire late or early
relative to native work/readback; it is not a native execution deadline.

Consent is rechecked before storage and immediately before dispatch. If a stopped
station becomes running during storage with connected peers (or an unknown
count), dispatch waits for confirmation (with zero peers it proceeds); JS
storage may already contain the desired values, but no restart was dispatched.
In this case only the `persisted` marker and the provider's separate next-app-start
candidate advance. The running controls/provider `inproxyParameters` retain their
pre-edit baseline. Cancel restores that baseline with `dirty: false`, while storage
still holds the requested values; releasing the same edit again requires consent,
not a no-op. **No storage rollback is performed on cancel.** The next app-initiated
start passes the stored candidate, and an explicit start from STOPPED promotes it
to the control baseline. Native starts using only their last native configuration
cannot see the JS-only write until the app supplies it in a start/change intent.
Neither an in-flight storage write nor a native intent can be recalled. Native
state may race the last JS observation; the current bridge cannot provide an
atomic check-and-apply or a numeric acknowledgement. Tests prove ordering and
readback boundaries, not live peer limits. Device acceptance is separate.

### Shared reduced usage and persistence

`InproxyParametersSchema` owns the contract: Public integer 1–25, Personal integer
0–25, combined at most 30; positive integer upstream/downstream bytes/s. Personal
**>=1 when a compartment ID is set (tunnel-core constraint), 0 only without an ID**.
Positive Personal peers require an ID. This is a confirmed spec/core conflict:
the earlier unrestricted “Personal >=0” wording is incompatible with the pinned core's
`psiphon/config.go` validation (“invalid InproxyMaxPersonalClients when personal
compartment IDs are provided”). Preserve the prior `eeef516` safety behavior; do
not expose zero with an ID or increase either per-type cap above 25.

Reduced usage is all five fields together or all `undefined`: `reducedStartTime`,
`reducedEndTime` (UTC `HH:MM`, unequal), `reducedMaxClients`,
`reducedLimitUpstreamBytesPerSecond`, and `reducedLimitDownstreamBytesPerSecond`.
Reduced clients/rates cannot exceed their corresponding normal values (tunnel-core
rejects reduced clients above normal; the schema also forbids reduced rates above
normal), so the Quiet hours sliders span the full normal ranges (Public peers
1–25, speed 1–40 MB/s) and stop at a “Normal: N” marker. Reduced speeds move in
0.5 MB/s steps below 5 MB/s (`QUIET_HOURS_SPEED_STEPS_MBPS`), plus the exact
normal speed when it falls between steps (`quietHoursSpeedSteps`, e.g. a stored
2.3 MB/s), so the marker, the ceiling, the accessibility value and actions and
the saved value agree; every step is a whole number of bytes/s, which is what storage, the native parameters (`Int`)
and tunnel-core's `InproxyReducedLimit*BytesPerSecond` carry. There is
no weekday model. Decimal `MBToBytes` and `bytesToMB` multiply/divide by 1,000,000,
not 1,048,576.

Up/down rates remain independent through staging, dispatch and reload. Legacy
single-rate keys retain upstream values; `InproxyLimitDownstreamBytesPerSecond`
and `InproxyReducedLimitDownstreamBytesPerSecond` store downstream separately.
Absent downstream keys fall back to the legacy corresponding rate. Stored Personal
zero is raised to one by `resolveMaxPersonalClients` when an ID is configured;
Public/Personal retain the per-type cap of 25 and combined cap of 30. Storage is an
ordered set of AsyncStorage writes, not a
crash-atomic transaction; a write failure is actionable, not reported as success.

On load, `parseStoredRuntimeParameters` clamps legacy reduced clients/rates to
their normal limits. If the old schedule is incomplete/otherwise invalid (e.g.
equal times), it disables **only reduced usage**, preserving valid normal settings
and identity. The existing hydration selection persists the repaired values.
New edits are rejected rather than silently repaired.

### Quiet hours time policy

Decided before the Quiet hours UI was built; implemented in
`reducedUsageTime.ts` with tests in `reducedUsageTime.test.ts`.

- **Storage is UTC `HH:MM`, minute precision.** `reducedStartTime` /
  `reducedEndTime` are what native passes to tunnel-core as
  `InproxyReducedStartTime` / `EndTime`, which compares the **UTC** minute of
  day (evidence below). All 1,440 minutes are valid; the old 30-minute
  picker helpers (`TIME_STEP_MINUTES`, `formatTimeIndex`, `parseTimeIndex`)
  and the `ReducedUsageWindow` editor are deleted.
- **Display and editing are local wall-clock time.** The page and the Home /
  Settings row show local times in the device locale and 12/24-hour format
  (`formatQuietHoursTime`, `src/components/quietHours/quietHoursClock.ts`).
- **Daily only.** No weekday data or Days row.
- **Overnight ranges are valid** (start after end, e.g. 22:00–07:00, which
  may or may not be overnight once in UTC); **equal start and end are
  invalid** (schema; tunnel-core also rejects “reduced all day”). The page
  stages an equal pick but flags it inline at once (“From and To can’t be
  the same time.”, comparing both the local times and the UTC values) and
  keeps Done disabled, so it is never released.
- **Turning Quiet hours off clears all five reduced fields together**
  (`QUIET_HOURS_OFF`); turning it on sets all five together: the default
  **daytime** schedule 09:00–17:00 local (`QUIET_HOURS_DEFAULT_LOCAL`,
  `src/components/quietHours/quietHoursModel.ts`:
  overnight is when bandwidth and power are most available, so the default
  reduces sharing during the working day) and about half the normal Public
  peers and speed. The default lives only there; `reducedUsageTime.ts` holds
  no schedule default.
- **DST / time-zone changes: the stored UTC schedule stays fixed and the app
  shows the shifted local times truthfully.** Nothing re-stores the schedule
  when the zone or daylight saving changes. Every conversion uses the offset
  in force at the **next occurrence** of the time (`localTimeToUtc`,
  `utcTimeToLocal`), so the local times on screen are exactly when the
  station will next switch. Example (New York): a schedule picked in July as
  22:00–07:00 is stored `02:00`–`11:00`; from November it reads 21:00–06:00
  until the user picks again. The page does not explain this (the former
  `quiet-hours-dst-note` caption was removed); the schedule is still stored as fixed UTC and shifts by an hour
  on the local clock at a daylight-saving change.
    - Why not re-store on a zone/DST change: tunnel-core runs the schedule in
      the native service without the app, so a JS re-store would only reach
      native the next time the app runs, and applying it restarts the station
      (stats reset, and consent when peers are connected). Until then the
      station would run the old UTC times while the app showed the new local
      ones — exactly the untruthful state to avoid. There is no reliable
      background trigger in JS for `TIMEZONE_CHANGED`/DST without native
      changes. A fixed UTC schedule is what the station really does.
    - A picked local time inside a spring-forward gap (e.g. 02:30 on the
      change day) resolves an hour later, as `Date` does; an ambiguous
      fall-back time resolves to its first occurrence. Wall-clock → instant
      iterates the offset at the candidate instant, so ±13/14-hour zones
      resolve correctly next to a transition.
    - Within a day of a transition the stored UTC time can recur before the
      picked local time (23/25-hour local day); the page then shows that
      earlier, real switch time. Picks that would read equal to the other
      end, or store an equal UTC value, are flagged inline and keep Done
      disabled.
- `isReducedWindowAt` mirrors tunnel-core's window rule for explanation and
  tests only; it is never presented as evidence that native applied limits.

### Tunnel-core scope of reduced limits (read-only evidence)

Pinned AAR tunnel-core `4e4b4725e2` (`psiphon-tunnel-core`,
`git show 4e4b4725e2:<path>`):

- Native passes `InproxyMaxCommonClients` = Public peers and
  `InproxyReducedMaxClients` = reduced Public peers
  (`modules/expo-psiphon-tunnel-core/.../InproxyForegroundService.kt:1981`).
  `psiphon/config.go:1688-1690` maps the deprecated `InproxyReducedMaxClients`
  to `InproxyReducedMaxCommonClients` unconditionally (the field comment at
  `config.go:789-790` claiming it is ignored when `InproxyMaxCommonClients` is
  set does not match the code).
- **`reducedMaxClients` applies to common (Public) clients only.**
  `psiphon/common/inproxy/proxy.go:194-203` (“We currently do not support
  ReducedMaxPersonalClients … users always prefer to have them connected”);
  `psiphon/common/proxyLimits.go:37-39`; `getCommonLimitsLocked`
  (`proxyLimits.go:428-464`) substitutes the reduced cap only for common;
  `getPersonalLimitsLocked` (`:466-492`) never reduces personal max clients;
  `tryAcquireClient` (`:510-527`) checks personal slots against
  `maxPersonalClients` only. So the Personal peer **count** is unchanged
  during Quiet hours.
- **Reduced up/down rates apply to Public AND Personal peers.**
  `proxyLimits.go:37-39` (“the reduced rates apply to both common and
  personal pairing”); `getPersonalLimitsLocked` (`:480-489`) substitutes the
  reduced rates for personal connections; `applyScheduledRateLimitsLocked`
  (`:577-596`) rethrottles registered common and personal connections at each
  transition. `proxy.go:297-317` gives personal pairing the same normal rates
  as common (`LimitUpstream/DownstreamBytesPerSecond`). The UI's “Speed per
  peer” under DURING QUIET HOURS therefore slows Personal peers too. The page
  says both (`QUIET_HOURS_PERSONAL_NOTE_I18N`): “Personal peers keep their
  normal number. The lower speed applies to all peers.”
- The window is UTC: `isReducedLocked` (`:494-508`, start inclusive, end
  exclusive, overnight when start > end) on `time.Now().UTC()`, and
  `nextReducedTransitionLocked` (`:646-664`) schedules transitions in UTC.
- Reductions are soft: connected clients are not disconnected
  (`config.go:793-800`), and existing announcements are not cancelled
  (`proxy.go:622-623`), so the Public reduction takes effect as
  announcements cycle.

**No native observable for “quiet hours active”.** The bridge exposes no
reduced-schedule state or numeric limit readback. The only related signal is
the total announcing-worker count (`onInproxyProxyActivity announcing=…`
logged at `InproxyForegroundService.kt:2007`, `currentAnnouncingWorkers` in
activity stats), which is Public + Personal combined and drops only as
announcements cycle; the app does not display it. The Maestro boundary flow
(`maestro/flows/local/quiet-hours-boundary.yaml`) therefore proves the
schedule crosses a boundary with the station still running, not that limits
changed; Public-only reduction on device needs logcat or controlled peers.

## Usage

```js
import ConduitModule from "<specify correct import path>";

// Example of toggling in-proxy with parameters
const toggleInproxy = async (
    maxClients,
    limitUpstream,
    limitDownstream,
    privateKey,
) => {
    try {
        await ConduitModule.toggleInProxy(
            maxClients,
            limitUpstream,
            limitDownstream,
            privateKey,
        );
        console.log("In-proxy toggled successfully");
    } catch (error) {
        console.error("Failed to toggle in-proxy:", error);
    }
};

// Example of changing service parameters
const changeParams = async (
    maxClients,
    limitUpstream,
    limitDownstream,
    privateKey,
) => {
    try {
        const params = {
            maxClients: maxClients,
            limitUpstreamBytesPerSecond: limitUpstream,
            limitDownstreamBytesPerSecond: limitDownstream,
            inProxyPrivateKey: privateKey,
        };

        await ConduitModule.paramsChanged(params);
        console.log(
            "Parameters dispatched; numeric application is not acknowledged",
        );
    } catch (error) {
        console.error("Failed to change parameters:", error);
    }
};

// Example of sending feedback
const sendFeedback = async () => {
    try {
        const feedbackResponse = await ConduitModule.sendFeedback();
        if (feedbackResponse === null) {
            console.log("Feedback successfully enqueued.");
        } else {
            console.log("Feedback already pending:", feedbackResponse);
        }
    } catch (error) {
        console.error("Failed to send feedback:", error);
    }
};

// Log information examples
ConduitModule.logInfo("MyTag", "This is an info message");
ConduitModule.logWarn("MyTag", "This is a warning message");
ConduitModule.logError("MyTag", "This is an error message");
```

### Start/restart failure signal

`InproxyProvider` publishes native `inProxyStartFailed` / `inProxyRestartFailed`
reports as `{ action, sequence }` (`useInproxyLastFailure()` in
`proxyFailures.ts`). Home's optimistic LIVE/OFF switch rolls back immediately on
a report newer than its request; its deadline is only a backstop. The report
does not change runtime-settings state beyond the existing `restartFailed()`.
The sequence continues from the cached report: a provider remounted on
the same QueryClient seeds from `INPROXY_LAST_FAILURE_QUERY_KEY`, so it never
republishes a sequence a consumer already holds as its request baseline.

**Pending-stop reversal is not supported natively (documented limitation).**
The switch lets the user reverse a pending request once, but native has no
cancel for an in-flight stop: `toggleInProxy` is a plain toggle, and the
service's `handleToggle` stops whenever `isRunning` is still true and starts
only once it is false (`InproxyForegroundService.kt` `handleToggle`). A
reversal sent while the stop is still running is therefore another stop, and
one sent just after it completes is a start. Stop emits no failure report, so
the displayed state converges on the native status, or rolls back at the
30-second backstop (`STATION_SWITCH_DEADLINE_MS`).

### Events Emitted to React Native Host

All events emitted to the React Native host follow the same structure:

- **Top-Level Structure**: Each event contains two objects at the top level:
    - `type`: The type of event (e.g., `proxyState`, `proxyError`, `inProxyActivityStats`).
    - `data`: An object containing event-specific information, which may include an `action` field and arbitrary keys for further details.

#### 1. **Proxy State Updates**

This event is emitted when there is an update in the proxy's state.

- **Event Name (`type`)**: `proxyState`
- **Data Included (`data`)**:
    - `status`: The current status of the proxy service (`RUNNING`, `STOPPED`, `UNKNOWN`).
    - `networkState`: The current network state (`HAS_INTERNET`, `NO_INTERNET`).
        - **Note**: `networkState` will be `null` if the `status` is `STOPPED` or `UNKNOWN`.

#### 2. **Error Events**

These events are related to error conditions that occur within the proxy service. Each error event includes an `action` field in `data`, along with potential additional arbitrary keys.

- **Event Name (`type`)**: `proxyError`
- **Data Included (`data`)**:
    - `action`: Specific action corresponding to the error (e.g., `inProxyStartFailed`, `inProxyRestartFailed`).
    - Arbitrary keys with additional error details, which may vary based on the error context.
- **Possible Actions**:
    - `inProxyStartFailed`: Emitted when the proxy fails to start.
    - `inProxyRestartFailed`: Emitted when the proxy fails to restart.
    - `inProxyMustUpgrade`: Emitted when an in-proxy upgrade is required.

**Note**: The `data` object may include further arbitrary keys, providing additional context or information about the error.

#### 3. **Proxy Activity Statistics**

This event provides statistics related to in-proxy activity.

- **Event Name (`type`)**: `inProxyActivityStats`
- **Data Included (`data`)**:
    - `elapsedTime`: Total time in milliseconds.
    - `totalBytesUp`: Cumulative bytes uploaded.
    - `totalBytesDown`: Cumulative bytes downloaded.
    - `currentConnectingClients`: Number of connecting clients.
    - `currentConnectedClients`: Number of connected clients.
    - `dataByPeriod`: A map containing detailed activity statistics by time period.

### React Native Event Handling Example

Here’s an example of how you can handle these events in your React Native app:

```javascript
const emitter = new NativeEventEmitter(ConduitModule);

emitter.addListener("ConduitEvent", (event) => {
    const { type, data } = event;

    if (type === "proxyState") {
        console.log("Proxy State Updated:", data.status); // Pairing identity is private.
    } else if (type === "inProxyActivityStats") {
        console.log("Proxy Stats Updated:", data);
    } else if (type === "proxyError") {
        const { action, ...otherData } = data;
        console.log("Error Event:", action, otherData); // Handles error with action + arbitrary keys
    } else {
        console.log("Unknown Event:", event);
    }
});
```

## Mock Module

To help with developing and testing the UI, there is a mocked implementation of
the module available in `mockModule.ts`. Pass it as the provider's `module` prop:

```
import { ConduitModule } from "@/src/inproxy/mockModule";
<InproxyProvider module={ConduitModule}>...</InproxyProvider>
```

The mock simulates inproxy activity and emits events like the real module, but
without actual users connecting to an InProxy (and without running any native
code). The mock does have some different behaviours:

- The data generation process resets on app reload, since the underlying data
  generating process is not being persisted anywhere.
- The mock module does not invoke any notifications
