# Personal pairing configuration contract

- Android SecureStore/query identity is **desired** configuration. One session-scoped
  owner (`useHostedPersonalCompartmentSync`) reconciles it when an account session
  appears, including fresh login, auth-provider restore, and persisted-session
  bootstrap. Authentication and hosted snapshots do not wait for reconciliation.
  Only the account personal-compartment endpoint's validated 200 value or 409
  current value is authoritative for reconciliation; snapshots are never copied
  into local identity. iOS/web keep hosted selection and do not run this sync.
- A sync burst has at most three attempts: immediately, then after 1 second and
  4 seconds following the preceding failed attempt. Existing session recovery may
  refresh and retry a 401 once within an attempt. Only one burst runs at a time
  for the current account. Known-offline state prevents new attempts; errors retain
  local proxy identity and do not fail sign-in. Exhausted/interrupted bursts restart
  on offline-to-online transition or non-active-to-active transition. A burst with
  no local ID yet ends without consuming attempts and restarts when one appears.
  Events during a burst coalesce; polling and same-account token refresh do not
  reset its budget. A successful sync is not repeated until the account session
  changes or the provider remounts. Retries and completion are in-memory, not durable.
- Sign-out invalidates sync immediately, before upstream auth cleanup; account
  changes and provider teardown also invalidate old work. Auth-provider hint deletion
  failure is diagnostic-only: hosted session cleanup still runs, and runtime auth
  caches clear in `finally` without immediately restoring from the stale hint.
  Late endpoint results
  cannot publish identity. Initialization, fallback persistence, and reconciliation
  share a serialized SecureStore queue. A write already in progress cannot be
  canceled, so a superseded write restores the prior value before another queued
  reader/writer runs; failed restoration is retried before subsequent operations.
  This is in-process ordering, not a crash-atomic storage transaction. Reconciliation
  cancels older identity queries and only caches a successfully persisted, still-current
  result. A fallback is generated only after confirmed absence, never during a read.
- `reconcileAndroidPersonalCompartmentId` returns the shared
  `PersonalCompartmentReconciliationResult`: `committed`, `stale` (scope lost), or
  `unavailable` (storage failure or unsupported web persistence). Optional native
  parameters represent an absent compartment ID as `undefined`, never `null`.
- Hosted snapshots never independently select Android sharing identity. Reconciliation
  changes desired configuration only; native readback remains the sharing authority.
- Android `proxyState.data.pairingConfiguration` is native readback:
  `{ revision, status: "persisted" | "applying" | "applied", personalCompartmentId }`.
  Revisions increase across service instances within a device boot. Older revisions
  are ignored; repeated current readback can refill a cleared cache. Missing readback
  or `applying` means no shareable identity.
- `applied` means the configuration passed to the core was accepted by a successful
  `startTunneling`/`restartPsiphon` return, **not** broker announcement or health.
  Each attempt requires fresh `getPsiphonConfig` readback; without it sharing remains
  unavailable, even if the core call returns successfully. A fresh null ID is valid readback.
  `persisted` means the core is stopped and the identity is read from native settings
  for next start. Failed restart remains unshareable until actual stop completes.
  Unchanged parameters still publish readback; listener registration and foreground
  refresh return the current readback, including restored native settings.
  Observation teardown/foreground refresh clears the share cache pending readback;
  service disconnection emits unavailable state. Native identity is never persisted
  in the React Query cache across app launches.
  Invalid proxy-state payloads clear the share cache and log a payload-free diagnostic;
  valid current readback can recover it without requiring a newer revision.
- `paramsChanged` keeps its existing dispatch-only promise. Desired React state and
  that promise are never application acknowledgements. Async parameter loads/selections
  discard superseded work before native dispatch.
  Runtime controls use the shared `InproxyRuntimeSettings` consent/edit owner;
  cancel does not dispatch the cancelled edit. Runtime edits cannot change the
  private key or compartment ID. Hydration/reconciliation invalidates pending
  consent before selecting a new identity. JS persistence and dispatch are
  distinct from native `persisted`/`applying`/`applied` pairing readback.
  Existing interfaces do **not** read back numeric limits or correlate a numeric
  edit with a pairing revision. Do not label requested limits as acknowledged
  effective limits, even after a newer `applied` revision. See
  [the runtime settings contract](../src/inproxy/README.md#runtime-settings-and-restart-consent).
- `InproxyProvider` accepts an optional `ConduitModuleAPI` adapter; by default it
  uses `getConduitModule()` to resolve native/simulator code at mount time. The
  existing `ConduitModule` facade and Expo bridge method signatures remain available.
- The share modal subscribes to current platform identity and wrapper URL while open.
  Pairing IDs are private; neither the ID nor previews belong in diagnostics.
- : `PersonalPairingShareModal` is the centred pairing modal (Figma `1164:2`)
  opened from Home's PP button (morphing from it) and from Settings via
  `openPersonalPairingModal(source?)`. Copy writes the share link and toasts
  “Pairing link copied”; Share opens the system sheet and returns to the modal;
  unavailable Share falls back to copying the raw token with an inline notice.
  Both actions are disabled while the acknowledged ID is `null` (Android
  `applying`/missing readback, or hosted pairing not ready). The language picker
  expands inline (no stacked modal). Reset is not offered here.
- Hosted (web/iOS) shareable identity is the ID of an `active` personal
  conduit only (`resolveHostedPersonalPairingState`, schema-validated). A
  `provisioning` conduit's ID — for example right after a roll — is desired,
  not acknowledged, and shares nothing.

## Personal Pairing page and link reset

`/(app)/personal-pairing` (`PersonalPairingPage` → `PersonalPairingScreen`)
shows the same acknowledged link as the Home modal through the shared
`usePairingShare` owner (Copy/Share/language) and `useConduitActions()`:
`personalCompartmentId`, `personalPairingWrapperBaseUrl`,
`canResetPersonalPairingLink`, `personalPairingResetScope`,
`resetPersonalPairingLink(attempt)`. Reset is offered only on this page.
`resetPersonalPairingLink` resolves only when the new ID is **acknowledged**
and rejects with `PersonalPairingResetError` (`unavailable`, `stale`,
`rate-limited`, `request-failed`, `storage`, `not-acknowledged`); one
`PersonalPairingResetAttempt` per confirm dialog.

- **Android, signed out** (scope `device`). Reset is offered only after the
  hosted experience reports the stored session resolved
  (`useHostedExperienceInitialSessionResolved`): before that a restored
  session still looks signed out, and a local reset would be reverted by the
  account sync that follows. A fresh 32-byte random ID is committed through
  the serialized SecureStore queue (`reconcileAndroidPersonalCompartmentId`,
  scoped to "still signed out") and published as desired identity
  (`QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID`), the same path hosted
  reconciliation uses: `InproxyProvider` re-hydrates and dispatches
  `paramsChanged`; the service persists, and when running calls `resetStats()`
    - `restartPsiphon()`. Success requires native readback with a revision newer
      than the one acknowledged before the reset, status `persisted` or `applied`,
      and the new ID.
        - Running: `applied` means the core restarted with the new ID (not broker
          health); the old ID is no longer configured, so the station can no
          longer serve it. The confirm states the restart; that is the restart
          consent (semantics), so no runtime-owner confirmation follows.
        - Stopped: `persisted` means the next start uses the new ID; nothing serves
          the old ID meanwhile.
        - Running, restart fails: the service stops; readback then reports
          `persisted` with the new ID. The reset **succeeds** (the old ID is no
          longer configured and the next start uses the new one) while the
          runtime owner reports `restart-failed` and the station is shown stopped,
          exactly as for any failed identity restart. The page does not restart it.
        - An unacknowledged signed-out retry generates another ID, so the owner
          sees a change and dispatches again.
- **Android, signed in** (scope `device-and-account`). The account ID is rolled
  server-side (`POST /v1/account/personal-compartment-id/roll`,
  `Idempotency-Key` per dialog) and the returned ID is committed locally,
  scoped to the same account, then acknowledged as above. A locally generated
  ID would be undone: the next account sync posts it, gets `409` with the
  account's old ID and restores it. Cloud personal stations restart with the
  new ID server-side (conduit `provisioning` → `active`); the confirm says so.
  Android success is local readback only; the Cloud rollout is refreshed
  (`pollConduitsOnce`) but not awaited.
    - A retry replays the same server ID (idempotency). If it equals the
      desired ID already published, the identity effect would not run again,
      so `publishDesired` consults the runtime owner's current snapshot:
      `load-failed` → `owner.reload()` (the loaded parameters are validated
      defaults; re-selecting them would overwrite stored settings, so storage
      is re-read and a successful read dispatches the stored values with the
      new ID); hydrating (`!ready`) → nothing, the pending hydration dispatches
      it; ready without error → re-select the loaded configuration
      (`selectInproxyParameters`, the provider's identity API), for which
      native publishes readback even when unchanged and a running station is
      not restarted again. With any other runtime error nothing is written and
      the attempt ends at the acknowledgement deadline.
- **Hosted only (web/iOS)** (scope `account`). Same roll; success requires an
  `active` personal conduit reporting the rolled ID, read straight from the
  query cache (`readHostedPairingSnapshot`) after each poll (every
  `poll_after_seconds`, ≥2 s, up to 120 s) so a final-poll acknowledgement is
  not missed. The confirm says the old link stops once the Cloud station has
  restarted with the new one; on timeout the dialog says the old link may
  still work, and a retry replays the same roll key.
- The roll deliberately omits `expected_personal_compartment_id`: whatever ID
  the account holds (even one the device never synced) stops working, and the
  device adopts the returned ID. Concurrent resets from two devices are bounded
  by the server's one-roll-per-minute limit and the idempotency key.
- 401 refreshes the session once; a session for another account never rolls,
  and results after an account change are discarded (`stale`). `429` maps to
  `rate-limited`. Request/response bodies and IDs are never logged.
- **Limits.**
    - Sign-in reconciliation gap: a signed-out Android reset followed by signing
      in to an account that already holds an ID adopts the account's ID
      (existing `409` reconciliation), which may be the pre-reset one, so the
      old link can work again. Reset never reconciles in the other direction.
    - Without readback (storage load failure, no dispatch) the reset times out
      (45 s) rather than claiming success.
    - The mock module acknowledges immediately; old-link rejection by peers is
      only provable with a real build and controlled peers.

Dependencies: `src/hosted/contracts.ts`, `src/hosted/sessionQueries.ts`,
`src/hosted/personalPairing.ts`, `src/pairing/reset.ts`,
`src/personalCompartmentId.ts`, `src/inproxy/types.ts`,
`modules/expo-psiphon-tunnel-core/index.ts`, existing proxy-state AIDL callbacks.
