# Personal pairing configuration contract

- Android SecureStore/query identity is **desired** configuration. One session-scoped
  owner (`useHostedPersonalCompartmentSync`) reconciles it when an account session
  appears, including fresh login, auth-provider restore, and persisted-session
  bootstrap, and again on every app foreground (identity sync, below). Authentication and
  hosted snapshots do not wait for reconciliation. Only the account
  personal-compartment endpoints' validated values (reserve `200`/`409` current,
  replace/roll success) are authoritative for reconciliation; snapshots are never
  copied into local identity. iOS/web keep hosted selection and do not run this sync.
- A sync burst has at most three attempts: immediately, then after 1 second and
  4 seconds following the preceding failed attempt (a `429` waits
  `retry_after_seconds` instead). Existing session recovery may refresh and retry a
  401 once within an attempt. Only one burst runs at a time for the current account.
  Known-offline state prevents new attempts; errors retain local proxy identity and
  do not fail sign-in. Exhausted/interrupted bursts restart on offline-to-online
  transition or non-active-to-active transition. A burst with no local ID yet ends
  without consuming attempts and restarts when one appears. Events during a burst
  coalesce; polling and same-account token refresh do not reset its budget. A
  completed sync is repeated on the next app foreground (not on reconnect or
  polling); an open or deferred Choice suppresses both until the next session
  start. Retries and completion are in-memory, not durable.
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
- `PersonalPairingShareModal` is the centred pairing modal (Figma `1164:2`)
  opened from Home's PP button (morphing from it) and from Settings via
  `openPersonalPairingModal(source?)`. Copy writes the share link and toasts
  “Pairing link copied”; Share opens the system sheet and returns to the modal;
  unavailable Share falls back to copying the raw token with an inline notice.
  Both actions are disabled while the acknowledged ID is `null` (Android
  `applying`/missing readback, or hosted pairing not ready). The language picker
  expands inline (no stacked modal). Reset is not offered here (see the page below).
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
          consent (restart-on-change semantics), so no runtime-owner confirmation follows.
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
    - Sign-in after a signed-out reset (identity sync): the reset is remembered
      (`pendingResetId`) and pushed on the next sign-in to the linked account
      with `replace` (fallback `roll` on an HCB without it), so the pre-reset
      link stops working. Signing in to a *different* account follows the
      identity-sync case table instead.
    - Without readback (storage load failure, no dispatch) the reset times out
      (45 s) rather than claiming success.
    - The mock module acknowledges immediately; old-link rejection by peers is
      only provable with a real build and controlled peers.

## Device/account pairing identity sync

**The stored local ID is what the
Android station runs; fresh accounts take it; once linked, account-side changes
are adopted without a prompt; a prompt (Choice) appears only when the account
holds a different ID and the local one was used.** Android only; web/iOS have
no local identity and keep the hosted-only reset behaviour.

### Stored state (new SecureStore key only)

`personalPairingIdentity` (`SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY` in
`src/personalCompartmentId.ts`) holds one JSON record
`{ version: 1, link, usedId, pendingResetId, reshareNotice? }`:

- `link`: `{ accountId, linkedId }`, the last ID this device and that account
  agreed on. One record; an account switch replaces it; sign-out keeps it.
- `usedId`: the last local ID the station ran with (native readback `applied`,
  observed in `ConduitActionsProvider`) or the user shared (Copy, Share sheet
  unless dismissed, raw-token fallback, or QR reveal; `usePairingShare`,
  `PairingQR`), via `markPersonalPairingLinkUsed(id)`. Local is “used” iff
  `usedId == local`.
- `pendingResetId`: set by a signed-out reset (or a legacy migration on a linked
  account) to its new ID; cleared when pushed (reserve/replace success links
  it), on any adopt, and superseded by any other local write.
- `reshareNotice`: optional boolean, present (`true`) after a manual link reset
  (`reconcileAndroidPersonalCompartmentId(..., { reshareNotice: true })`) or an
  automatic migration that rotated a legacy keypair-derived ID which had already
  been used, shared, or linked; omitted once the user copies, shares, or reveals
  the QR for the confirmed replacement link (or dismisses the Home pairing
  modal). Web/iOS persist the same post-reset flag scoped to the hosted account
  ID under `ASYNCSTORAGE_HOSTED_PERSONAL_PAIRING_RESHARE_ACCOUNT_KEY`.

The existing `androidPersonalCompartmentId` key and its plain-string format are
unchanged, so an older app version ignores the record and keeps working.
**Migration:** the first identity operation of this version creates the record;
an already stored local ID is marked used (no history: prompting beats
silently dropping a shared link). When no ID is stored yet, Android generates a
fresh 32-byte random ID via `expo-crypto.getRandomValues` (independent of the
Ed25519 station key pair; on native Android this calls `SecureRandom.nextBytes`
and throws on RNG failure rather than falling back to `Math.random()`, while web
pairing is hosted-only) and creates the identity record with `usedId: null` before
storing it, so a newly generated ID is never counted as used. If an existing
stored ID matches this device's legacy Ed25519 public key
(`inproxyKeyPair.publicKey`, or reconstructed from stored `mnemonic` +
`deviceNonce` if the key pair entry is absent), Android rotates it on load to a
fresh 32-byte random ID (failing closed if SecureStore cannot read or parse the
key material, or if writing the migration record fails): if that legacy ID had
already been used, shared, or linked (including pre-record upgrades),
`reshareNotice: true` is persisted on the identity record to show a prominent
dot indicator on Home's pairing button and the reset notice in the pairing modal
and page until the user copies, shares, or reveals the QR for the confirmed
replacement link, or dismisses the Home pairing modal (backing out of the
Personal Pairing page without sharing leaves the Home dot active; sharing and
notice acknowledgement stay gated until native readback matches the stored
desired ID; this reflects this device's confirmed link, while any linked Cloud
station updates on the next successful sync); if it was linked to a hosted
account, `pendingResetId` is set. Native Android (`InproxyParameters`)
also fails closed by stripping any legacy keypair-derived or undecodable ID
from core config and persisted readback so post-APK-update background restarts
never announce or share it before JS dispatches the replacement. The Android commit boundary
(`reconcileAndroidPersonalCompartmentId`, `linkPersonalPairingIdentity`) and
identity sync reject this device's legacy Ed25519 public key so it is never
re-adopted from HCB (it is replaced or rolled instead; recognition is
device-local, so accounts only rotate once the originating phone upgrades and
syncs). The migration source is the ID stored before any first write. An
unreadable record is rebuilt the same way. All record reads/writes share the
serialized SecureStore identity queue with local ID writes; routine bookkeeping
updates are best effort (a lost update only makes the next sync re-link), while
the legacy-ID migration record write must succeed before the stored ID is
overwritten so `reshareNotice` and `pendingResetId` are not silently lost.

### Triggers and state machine

Per account session (`CompartmentSyncScope`, in memory):
`idle` → `running` → `complete` | `choice` (or back to `idle` after an
exhausted/interrupted burst). Session start = a new account in the session
query (sign-in, restore, account switch) or a provider mount (app start).
Every app foreground (`AppState` non-active → active) turns `complete` back
into `idle` and runs a burst; `choice` (open or deferred) skips foregrounds
and reconnects until the next session start, which asks again. Sign-out
(`stop()`), account changes and teardown invalidate in-flight work and close
an open Choice. A Choice is tied to the local ID it was evaluated for
(`choiceLocalId`): any other local write (a reset while the Choice waited
behind another modal, or after Decide later) closes it and returns the scope
to `idle`, so the next foreground re-evaluates. Before publishing a Choice the
sync re-reads the stored local ID (the query cache can lag a write) and asks
only about that ID.

Each attempt posts the local ID via reserve (`POST
/v1/account/personal-compartment-id`); `account` is the success ID or the `409`
`current_personal_compartment_id`. `decidePersonalPairingIdentity`
(`src/pairing/identitySync.ts`) maps it to the case table:

| Case | Decision | Code path | Jest |
| --- | --- | --- | --- |
| Reserve succeeds (account had none, or equal) | `link` | `link()` → `linkPersonalPairingIdentity` (stored ID unchanged; persists a cache-only ID; clears `pendingResetId`) | `row 1 — reserve succeeds…` |
| `account == deprecatedDefaultId` (this device's legacy keypair-derived ID) | `push-reset` | `pushSignedOutReset`: `replace(local, expected=account)` → link; `404/405` → `roll` (rejecting `deprecatedDefaultId`) → adopt rolled ID | `deprecated keypair-derived account ID…` |
| `pendingResetId == local`, `link` is this account, `account == linkedId` | `push-reset` | `pushSignedOutReset`: `replace(local, expected=account)` → link; `404/405` → `roll` → adopt rolled ID; `409` → re-evaluate with the new current; `409` without current → reserve again; `429` → wait `retry_after_seconds` | `row 2 — …` (replace, 404, 405, 409, 429) |
| `link` is this account, `local == linkedId`, `account != linkedId` | `adopt` (`reset-elsewhere`) | `adopt()` | `row 3 — reset on web while the phone stays foregrounded…` |
| Otherwise, local not used | `adopt` (`unused`) | `adopt()` | `row 4 — local never used…` |
| Otherwise, local used | `choose` | `publishChoice()`; scope `choice` | `row 5 — local used: Choice…` |

`adopt()` = `reconcileAndroidPersonalCompartmentId(account, isCurrent,
{ kind: "link", accountId }, { expectedLocalId: local })` (serialized,
stale-account discard, compare-and-set so it never reverts a concurrent reset)
and then publishes the ID as desired identity; the inproxy owner dispatches it
and **native readback** is the acknowledgement (sharing surfaces show readback
only, as for reset). Signed-in reset is unchanged (`roll`, adopt) and links the
rolled ID (`commitDesired(id, isCurrent, accountId)`); a signed-out reset
commits with `{ kind: "signed-out-reset" }`.

### Choice

`PersonalPairingIdentityChoiceController` (`useHostedPersonalPairingIdentityChoice()`)
exposes the snapshot (`{ id, revision, accountId, localId, accountCompartmentId,
keepAvailable, accountLinkChanged }`, in memory only) and operations;
`ConduitActionsProvider` opens `PersonalPairingIdentityChoiceModal`
(`src/components/identity/`) as a ModalStore entry when no other modal is open.

- **Use your account's link** → `adoptAccountLink` commits + links the
  account's ID (not published by the sync), the provider publishes it
  (`publishDesired`, the reset's path) and waits for native readback of it
  (newer revision, `persisted`/`applied`, 45 s); only then `complete` and the
  toast. Timeout → inline `not-acknowledged`, retryable (a retry finds the
  commit done and waits again).
- **Keep this phone's link** → first re-reads the stored local ID; if it is no
  longer the Choice's (a reset meanwhile) nothing is sent, the Choice closes
  (`stale`) and the next sync re-evaluates, so a revoked link is never pushed.
  Then `replace(local, expected=account)` with one `Idempotency-Key` per prompt
  revision; success links local (station unchanged), refreshes the Cloud
  snapshot, toast. `409` with a different current → if the new current ID is
  this device's deprecated legacy default ID, the prompt is invalidated (`stale`)
  so the next sync replaces or rolls it instead of offering it to adopt;
  otherwise the prompt updates (`accountLinkChanged`, new expected ID, new key)
  and asks again (so the user confirms Keep against the account's new link
  rather than the app overwriting a concurrent change on their behalf); `409`
  equal to local or without current (reserve then succeeds) → kept. `404/405` →
  `keepAvailable: false` for the session (offer account link or later). `429` →
  inline, Keep disabled for `retry_after_seconds`.
- **Decide later** (also idle scrim/Escape/Back) → closes unresolved: no sync,
  station keeps local, foregrounds skip until the next session start.
- Pending: nothing dismisses it, duplicate taps blocked, 400 ms minimum,
  failures inline and retryable. A vanished prompt (sign-out, account change,
  `stale`) closes without a toast.

### HCB contract and degraded behaviour

`POST /v1/account/personal-compartment-id/replace` (hosted-conduit
`spec/protocol.md`): bearer, `Idempotency-Key`, body
`{ personal_compartment_id, expected_personal_compartment_id }`; success as
roll (`personal_compartment_id`, optional `previous_personal_compartment_id`,
`hosted_personal_station_restart`, `poll_after_seconds`; unknown fields
ignored); `409 personal_compartment_id_conflict` with
`current_personal_compartment_id` (omitted when the account has none); `429
personal_compartment_id_rate_limited` with `retry_after_seconds` (shared with
roll); idempotency scoped per endpoint. Client:
`createHostedPersonalCompartmentIdClient` (`src/hosted/apiClient.ts`) →
`HostedPersonalCompartmentIdConflictError` /
`HostedApiClientRequestError(409, personal_compartment_id_conflict)` /
`HostedPersonalCompartmentIdReplaceUnsupportedError` (`404`/`405`) /
`HostedPersonalCompartmentIdRateLimitedError`.

Against an HCB without `replace`: a signed-out reset push falls back to
`roll` (the device adopts the rolled ID, so the pre-reset link still dies);
Keep is reported unavailable. Nothing fails sign-in or sync; errors retry with
payload-free diagnostics. Released app versions never call `replace` and keep
converging by adopting the reserve `409`.

### Privacy

IDs and links never appear in logs, diagnostics, errors or reports
(`timedLog` messages are static; error messages carry reasons only). The
Choice snapshot is in memory; the record lives in SecureStore. Lab/test
fixtures use redacted IDs.

Dependencies: `src/hosted/contracts.ts`, `src/hosted/sessionQueries.ts`,
`src/hosted/personalPairing.ts`, `src/hosted/personalCompartmentSync.ts`,
`src/hosted/apiClient.ts`, `src/pairing/identitySync.ts`, `src/pairing/reset.ts`,
`src/personalCompartmentId.ts`, `src/inproxy/types.ts`,
`modules/expo-psiphon-tunnel-core/index.ts`, existing proxy-state AIDL callbacks.
