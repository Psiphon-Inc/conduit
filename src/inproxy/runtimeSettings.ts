import type { PairingConfiguration } from "@/src/inproxy/pairingConfiguration";
import {
    type InproxyParameters,
    InproxyParametersSchema,
    type InproxyStatusEnum,
} from "@/src/inproxy/types";

/** Runtime settings use UTC HH:MM and integer bytes/s; identity is not editable here. */
export type RuntimeSettingsValues = Readonly<
    Omit<InproxyParameters, "privateKey" | "personalCompartmentId">
>;

/** Selection guards are checked before storage and again immediately before native dispatch. */
export interface RuntimeSelectionGuard {
    check(): "current" | "superseded" | "confirmation-required";
    /** Record storage completion without granting restart consent or changing the control baseline. */
    persisted(): void;
    /** Advance the baseline only after the final consent check permits dispatch. */
    dispatching(): void;
}

/** Dispatch acknowledgement is deliberately not an effective numeric-limit acknowledgement. */
export type RuntimeDispatchResult =
    | "dispatched"
    | "superseded"
    | "confirmation-required"
    | "unsupported";

/** The provider owns storage/native I/O; the runtime owner owns consent and edit ordering. */
export interface RuntimeSettingsSelection {
    select(
        params: InproxyParameters,
        guard: RuntimeSelectionGuard,
    ): Promise<RuntimeDispatchResult>;
    /** Re-read stored settings after a storage read failure; never writes defaults. */
    reload?(): void;
}

/** Outcomes of a release or confirm; queued never means applied. */
export type RuntimeEditResult =
    | "queued"
    | "confirmation-required"
    | "invalid"
    | "duplicate"
    | "no-op"
    | "not-ready";

/** Observable runtime settings state; observed pairing never contains numeric limits. */
export interface RuntimeSettingsSnapshot {
    readonly baseline: RuntimeSettingsValues;
    readonly desired: RuntimeSettingsValues;
    readonly persisted: RuntimeSettingsValues | null;
    readonly dispatched: RuntimeSettingsValues | null;
    readonly phase:
        | "idle"
        | "editing"
        | "confirming"
        | "applying"
        | "dispatched"
        | "failed";
    /**
     * `load-failed`: stored settings could not be read. Controls show validated
     * defaults, but release is blocked (so defaults never overwrite storage)
     * until `reload()` reads storage successfully.
     */
    readonly error:
        | "invalid"
        | "selection-failed"
        | "restart-failed"
        | "load-failed"
        | null;
    readonly station: InproxyStatusEnum;
    /**
     * Local connected peers (Public + Personal) from the current activity
     * gauges; `null` until the running station reports its first statistics.
     * A running station restarts without a prompt only when this is `0`.
     */
    readonly connectedPeers: number | null;
    readonly observedPairing: Readonly<PairingConfiguration> | null;
    readonly ready: boolean;
    readonly dirty: boolean;
    readonly restartConfirmed: boolean;
}

function runtimeValues(params: InproxyParameters): RuntimeSettingsValues {
    const { privateKey: _key, personalCompartmentId: _id, ...values } = params;
    return values;
}

function sameRuntimeValues(a: RuntimeSettingsValues, b: RuntimeSettingsValues) {
    // SAFETY: runtimeValues removes only identity keys; both objects have the same schema-owned keys.
    return (
        (Object.keys(a) as (keyof RuntimeSettingsValues)[]).every(
            (key) => a[key] === b[key],
        ) &&
        (Object.keys(b) as (keyof RuntimeSettingsValues)[]).every(
            (key) => a[key] === b[key],
        )
    );
}

type RuntimeEdit = {
    version: number;
    draftVersion: number;
    params: InproxyParameters;
    /**
     * Restart consent for this edit: granted by `confirm()`, or waived when the
     * consent decision found a running station with no connected peers. Once
     * set it is never withdrawn, so peers connecting mid-apply never prompt.
     */
    confirmed: boolean;
};

/** One provider-scoped runtime settings owner shared by Settings, Home and Quiet hours. */
export class InproxyRuntimeSettings {
    private parameters: InproxyParameters;
    private snapshot: RuntimeSettingsSnapshot;
    private listeners = new Set<() => void>();
    private version = 0;
    private draftVersion = 0;
    private pending: RuntimeEdit | null = null;
    private active: RuntimeEdit | null = null;
    private latestPairingRevision = -1;
    private disposed = false;
    private applyError:
        | "selection-failed"
        | "restart-failed"
        | "load-failed"
        | null = null;

    constructor(
        parameters: InproxyParameters,
        private selection: RuntimeSettingsSelection,
    ) {
        this.parameters = { ...parameters };
        const baseline = runtimeValues(parameters);
        this.snapshot = {
            baseline,
            desired: baseline,
            persisted: null,
            dispatched: null,
            phase: "idle",
            error: null,
            station: "UNKNOWN",
            connectedPeers: null,
            observedPairing: null,
            ready: false,
            dirty: false,
            restartConfirmed: false,
        };
    }

    /** Stable subscription functions for useSyncExternalStore; snapshots exclude private keys. */
    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };
    /** Baseline is loaded or dispatch-permitted JS configuration, not native numeric readback. */
    getSnapshot = (): RuntimeSettingsSnapshot => this.snapshot;

    private publish(update: Partial<RuntimeSettingsSnapshot>) {
        if (this.disposed) return;
        this.snapshot = { ...this.snapshot, ...update };
        this.snapshot = {
            ...this.snapshot,
            dirty: !sameRuntimeValues(
                this.snapshot.desired,
                this.snapshot.baseline,
            ),
        };
        this.listeners.forEach((listener) => listener());
    }

    /** Hydration/identity reconciliation supersedes old edits and asynchronous completions. */
    replaceBaseline(
        params: InproxyParameters,
        options: { persisted?: boolean } = {},
    ): void {
        ++this.version;
        ++this.draftVersion;
        this.pending = null;
        this.parameters = { ...params };
        this.applyError = null;
        const baseline = runtimeValues(params);
        this.publish({
            baseline,
            desired: baseline,
            persisted:
                options.persisted === false
                    ? this.snapshot.persisted
                    : baseline,
            phase: "idle",
            error: null,
            ready: true,
            restartConfirmed: false,
        });
    }

    /**
     * Starting from STOPPED adopts the stored next-start candidate as the
     * control baseline. When it equals the current configuration (including
     * identity) nothing is replaced, so an unsaved preview or in-flight stopped
     * edit survives the start. Returns whether the baseline was replaced.
     */
    adoptStartParameters(params: InproxyParameters): boolean {
        if (
            sameRuntimeValues(runtimeValues(params), this.snapshot.baseline) &&
            params.privateKey === this.parameters.privateKey &&
            params.personalCompartmentId ===
                this.parameters.personalCompartmentId
        )
            return false;
        this.replaceBaseline(params, { persisted: false });
        return true;
    }

    /** Stored settings could not be read: block release until a reload succeeds. */
    storageLoadFailed(): void {
        ++this.version;
        this.pending = null;
        this.applyError = "load-failed";
        this.publish({ phase: "failed", error: this.applyError });
    }

    /** Retry reading storage after `load-failed`; a successful load replaces the baseline. */
    reload(): void {
        if (this.applyError !== "load-failed") return;
        this.selection.reload?.();
    }

    /** Block edits while identity or stored parameters are loading; old consent must not carry over. */
    beginHydration(): void {
        ++this.version;
        ++this.draftVersion;
        this.pending = null;
        this.publish({
            ready: false,
            desired: this.snapshot.baseline,
            phase: "idle",
            error: null,
        });
    }

    /** Live drag/picker feedback only: no persistence, native dispatch or stats reset. */
    stage(patch: Partial<RuntimeSettingsValues>): void {
        const desired = { ...this.snapshot.desired, ...patch };
        if (sameRuntimeValues(desired, this.snapshot.desired)) return;
        ++this.draftVersion;
        if (this.snapshot.phase === "confirming") this.pending = null;
        this.publish({ desired, phase: "editing", error: this.applyError });
    }

    /**
     * Commit the preview (slider release, picker change). A restart is asked
     * about only when it would disconnect someone: a running station with
     * connected peers, or a station whose state/peer count is unknown. A running
     * station with zero connected peers applies (and restarts) immediately;
     * a stopped station only persists.
     */
    release(patch?: Partial<RuntimeSettingsValues>): RuntimeEditResult {
        if (!this.snapshot.ready || this.applyError === "load-failed")
            return "not-ready";
        const desired = { ...this.snapshot.desired, ...patch };
        if (
            (this.pending &&
                sameRuntimeValues(
                    desired,
                    runtimeValues(this.pending.params),
                )) ||
            (this.active &&
                this.active.version === this.version &&
                sameRuntimeValues(desired, runtimeValues(this.active.params)))
        )
            return "duplicate";
        const parsed = InproxyParametersSchema.safeParse({
            ...desired,
            privateKey: this.parameters.privateKey,
            personalCompartmentId: this.parameters.personalCompartmentId,
        });
        if (!parsed.success) {
            this.pending = null;
            this.publish({ desired, phase: "failed", error: "invalid" });
            return "invalid";
        }
        if (
            sameRuntimeValues(desired, this.snapshot.baseline) &&
            this.applyError === null &&
            !this.active
        ) {
            this.publish({
                desired: this.snapshot.baseline,
                phase: "idle",
                error: null,
            });
            return "no-op";
        }
        this.pending = {
            version: ++this.version,
            draftVersion: ++this.draftVersion,
            params: parsed.data,
            confirmed: false,
        };
        this.publish({
            desired: runtimeValues(parsed.data),
            error: this.applyError,
            restartConfirmed: false,
        });
        if (!this.consentPermits(this.pending)) {
            this.publish({ phase: "confirming" });
            return "confirmation-required";
        }
        this.publish({ phase: "applying" });
        void this.drain();
        return "queued";
    }

    /** Consent applies only to the current committed edit, never a subsequent drag. */
    confirm(): RuntimeEditResult {
        if (!this.pending || this.snapshot.phase !== "confirming")
            return "duplicate";
        this.pending.confirmed = true;
        this.publish({ phase: "applying", restartConfirmed: true });
        void this.drain();
        return "queued";
    }

    /** Cancel an unsubmitted edit/confirmation. An already dispatched operation cannot be undone. */
    cancel(): void {
        if (this.snapshot.phase === "applying") return;
        // Cancel invalidates all pre-dispatch guards, including an older edit that
        // might discover it needs consent after a stopped-to-running transition.
        ++this.version;
        ++this.draftVersion;
        this.pending = null;
        this.publish({
            desired: this.snapshot.baseline,
            phase: "idle",
            error: this.applyError,
        });
    }

    /** Missing pairing retains readback; explicit null invalidates it on refresh/malformed state. */
    observe(
        station: InproxyStatusEnum,
        pairing?: PairingConfiguration | null,
    ): void {
        let observedPairing = this.snapshot.observedPairing;
        if (pairing === null) observedPairing = null;
        else if (
            pairing &&
            pairing.revision >= this.latestPairingRevision &&
            (!observedPairing || pairing.revision > observedPairing.revision)
        ) {
            this.latestPairingRevision = pairing.revision;
            observedPairing = pairing;
        }
        this.publish({ station, observedPairing });
    }

    /**
     * Provider-only: current local connected peers (Public + Personal gauges),
     * or `null` when unknown (station not running / no statistics yet). Read at
     * each consent decision; never re-prompts an edit already permitted.
     */
    observeConnectedPeers(count: number | null): void {
        const next =
            count === null || !Number.isFinite(count)
                ? null
                : Math.max(0, Math.floor(count));
        if (next === this.snapshot.connectedPeers) return;
        this.publish({ connectedPeers: next });
    }

    /**
     * The single restart-consent rule. Stopped: no restart, no consent needed.
     * Running with a known zero peer count: consent is waived for this edit
     * (recorded, so later peer arrivals cannot prompt retroactively). Running
     * with peers, an unknown count, or unknown station state: ask.
     */
    private consentPermits(edit: RuntimeEdit): boolean {
        if (edit.confirmed || this.snapshot.station === "STOPPED") return true;
        if (
            this.snapshot.station === "RUNNING" &&
            this.snapshot.connectedPeers === 0
        ) {
            edit.confirmed = true;
            return true;
        }
        return false;
    }

    /** Native restart failure is actionable even after the dispatch promise resolved. */
    restartFailed(): void {
        ++this.version;
        this.pending = null;
        this.applyError = "restart-failed";
        this.publish({ phase: "failed", error: this.applyError });
    }

    /** Surface low-level hydration/identity selection failure without fabricating an acknowledgement. */
    selectionFailed(): void {
        ++this.version;
        this.pending = null;
        this.applyError = "selection-failed";
        this.publish({ phase: "failed", error: this.applyError });
    }

    /** Invalidate work on provider teardown, without attempting to undo native work. */
    dispose(): void {
        this.disposed = true;
        ++this.version;
        this.pending = null;
        this.listeners.clear();
    }

    /** Reattach after React effect replay; storage hydration still establishes readiness. */
    activate(): void {
        this.disposed = false;
    }

    private async drain() {
        if (
            this.active ||
            !this.pending ||
            this.snapshot.phase === "confirming"
        )
            return;
        const edit = this.pending;
        this.pending = null;
        this.active = edit;
        const current = () => !this.disposed && edit.version === this.version;
        try {
            const result = await this.selection.select(edit.params, {
                check: () =>
                    !current()
                        ? "superseded"
                        : this.consentPermits(edit)
                          ? "current"
                          : "confirmation-required",
                persisted: () => {
                    if (current())
                        this.publish({ persisted: runtimeValues(edit.params) });
                },
                dispatching: () => {
                    if (
                        current() &&
                        (edit.confirmed || this.snapshot.station === "STOPPED")
                    ) {
                        this.parameters = edit.params;
                        const baseline = runtimeValues(edit.params);
                        // Keep this permitted selection on later dispatch/restart
                        // failure, but never promote a write awaiting new consent.
                        this.publish({ baseline });
                    }
                },
            });
            if (current()) {
                if (result === "confirmation-required") {
                    this.pending = edit;
                    this.publish({ phase: "confirming" });
                } else if (result === "unsupported") {
                    this.selectionFailed();
                } else if (result === "dispatched") {
                    this.parameters = edit.params;
                    const baseline = runtimeValues(edit.params);
                    const draftUnchanged =
                        edit.draftVersion === this.draftVersion;
                    this.applyError = null;
                    if (draftUnchanged) {
                        this.publish({
                            baseline,
                            error: null,
                            desired: baseline,
                            phase: "dispatched",
                            dispatched: baseline,
                        });
                    } else {
                        this.publish({
                            baseline,
                            error:
                                this.snapshot.error === "invalid"
                                    ? "invalid"
                                    : null,
                            dispatched: baseline,
                        });
                    }
                }
            }
        } catch {
            // Do not expose raw native/storage errors: they may contain private identity.
            //
            // Queued edits behind a failing edit (finding, intended): every
            // `release()` bumps `version`, so when `current()` holds no newer
            // edit can be pending and `selectionFailed()` (which clears
            // `pending`) drops nothing. When a newer edit *is* queued, this
            // older failure is deliberately not surfaced: the newer edit carries
            // the cumulative desired values, runs next from `finally`, and its
            // own outcome is reported. Limitation: if that newer edit is then
            // cancelled at its confirmation, the older failure stays unreported
            // and storage/native may already hold the older values (no rollback;
            // see README "Runtime settings and restart consent").
            if (current()) this.selectionFailed();
        } finally {
            this.active = null;
            void this.drain();
        }
    }
}
