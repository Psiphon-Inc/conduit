/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import { base64urlnopad } from "@scure/base";

import type { PairingConfiguration } from "@/src/inproxy/pairingConfiguration";
import type {
    PersonalCompartmentId,
    PersonalCompartmentReconciliationResult,
} from "@/src/pairing/compartmentId";

/**
 * Personal pairing link reset (, Figma `1406:21585` lane 2).
 *
 * A reset succeeds only when the **acknowledged** identity becomes a new ID:
 * Android native readback (newer revision, `persisted`/`applied`, new ID) or,
 * for hosted-only platforms, an `active` hosted personal conduit reporting the
 * rolled ID. Requested/desired identity is never reported as success.
 */
export type PersonalPairingResetFailureReason =
    /** Nothing acknowledged to reset, or this platform cannot reset. */
    | "unavailable"
    /** The hosted account changed (or signed in/out) during the attempt. */
    | "stale"
    /** The hosted roll endpoint rate-limited this account. */
    | "rate-limited"
    /** The hosted roll request failed. */
    | "request-failed"
    /** Desired identity could not be stored (SecureStore failure). */
    | "storage"
    /** The new ID was not acknowledged before the deadline. */
    | "not-acknowledged";

/**
 * What a reset changes: this device only (Android signed out), this device and
 * the hosted account (Android signed in; Cloud personal stations restart
 * server-side), or the hosted account only (web/iOS).
 */
export type PersonalPairingResetScope =
    | "device"
    | "device-and-account"
    | "account";

export class PersonalPairingResetError extends Error {
    readonly reason: PersonalPairingResetFailureReason;
    readonly retryAfterSeconds: number | null;

    constructor(
        reason: PersonalPairingResetFailureReason,
        retryAfterSeconds: number | null = null,
    ) {
        // Never include identities: messages may reach diagnostics.
        super(`Personal pairing reset failed: ${reason}`);
        this.name = "PersonalPairingResetError";
        this.reason = reason;
        this.retryAfterSeconds = retryAfterSeconds;
    }
}

/**
 * One confirm dialog = one attempt. Retrying from the same dialog reuses the
 * hosted `Idempotency-Key` (the server replays the same new ID instead of
 * rolling twice) and the revision baseline captured by the first try.
 */
export interface PersonalPairingResetAttempt {
    readonly idempotencyKey: string;
    /** Native readback revision acknowledged before the first try. */
    baselineRevision: number | null;
    /** Signed-out Android candidate; regenerated if a try was not acknowledged. */
    localCandidate: PersonalCompartmentId | null;
}

export function createPersonalPairingResetAttempt(
    random: (bytes: number) => Uint8Array,
): PersonalPairingResetAttempt {
    return {
        idempotencyKey: `pairing-reset-${base64urlnopad.encode(random(18))}`,
        baselineRevision: null,
        localCandidate: null,
    };
}

/** Only a newer revision that persisted/applied the expected ID acknowledges a reset. */
export function isPairingResetAcknowledged(
    readback: PairingConfiguration | null,
    expectedId: PersonalCompartmentId,
    baselineRevision: number,
): boolean {
    return (
        readback != null &&
        readback.revision > baselineRevision &&
        readback.status !== "applying" &&
        readback.personalCompartmentId === expectedId
    );
}

export const ANDROID_RESET_ACK_TIMEOUT_MS = 45_000;
export const HOSTED_RESET_ACK_TIMEOUT_MS = 120_000;
const HOSTED_DEFAULT_POLL_SECONDS = 5;
const HOSTED_MIN_POLL_SECONDS = 2;

export interface NativePairingObserver {
    read(): PairingConfiguration | null;
    /** Calls `listener` after every readback cache change; returns unsubscribe. */
    subscribe(listener: () => void): () => void;
}

export interface Timers {
    /** Runs `callback` after `ms`; returns a function that cancels it. */
    schedule(callback: () => void, ms: number): () => void;
}

const defaultTimers: Timers = {
    schedule: (callback, ms) => {
        const handle = setTimeout(callback, ms);
        return () => clearTimeout(handle);
    },
};

/** Resolves once native readback acknowledges `expectedId`; rejects `not-acknowledged` at the deadline. */
export function waitForNativePairingAcknowledgement(
    observer: NativePairingObserver,
    expectedId: PersonalCompartmentId,
    baselineRevision: number,
    timeoutMs: number,
    timers: Timers = defaultTimers,
): Promise<PairingConfiguration> {
    return new Promise((resolve, reject) => {
        let settled = false;
        let unsubscribe = () => {};
        const finish = (outcome: () => void) => {
            if (settled) return;
            settled = true;
            cancelTimeout();
            unsubscribe();
            outcome();
        };
        const check = () => {
            const readback = observer.read();
            if (
                isPairingResetAcknowledged(
                    readback,
                    expectedId,
                    baselineRevision,
                ) &&
                readback
            )
                finish(() => resolve(readback));
        };
        const cancelTimeout = timers.schedule(
            () =>
                finish(() =>
                    reject(new PersonalPairingResetError("not-acknowledged")),
                ),
            timeoutMs,
        );
        unsubscribe = observer.subscribe(check);
        check();
    });
}

export interface HostedRollResult {
    readonly personalCompartmentId: PersonalCompartmentId;
    readonly pollAfterSeconds: number | null;
}

export interface AndroidResetDependencies {
    readonly pairing: NativePairingObserver;
    /** Current hosted account ID, or null when signed out / not configured. */
    currentHostedAccountId(): string | null;
    /** Rolls the account ID on the hosted backend (Cloud stations restart). */
    rollHosted(
        attempt: PersonalPairingResetAttempt,
        accountId: string,
    ): Promise<HostedRollResult>;
    /**
     * Serialized SecureStore commit of desired identity. `accountId` is the
     * account whose roll returned `id` (: link it), or null for a
     * signed-out reset (: pushed on the next sign-in to the linked account).
     */
    commitDesired(
        id: PersonalCompartmentId,
        isCurrent: () => boolean,
        accountId: string | null,
    ): Promise<PersonalCompartmentReconciliationResult>;
    /** Publishes desired identity to the inproxy owner, which dispatches it. */
    publishDesired(id: PersonalCompartmentId): Promise<void>;
    generate(): PersonalCompartmentId;
    /** Best-effort refresh of the hosted snapshot after a roll. */
    afterHostedRoll?(): void;
    readonly timeoutMs?: number;
    readonly timers?: Timers;
}

/**
 * Android reset. Signed in: the hosted account ID is rolled server-side and
 * the returned ID is committed locally (otherwise account reconciliation would
 * restore the old ID on the next sync). Signed out: a fresh random ID is
 * committed locally. Either way the desired ID reaches the native service
 * through the existing identity path (`paramsChanged`), which restarts a
 * running station; success waits for native readback of the new ID.
 */
export async function resetAndroidPersonalPairing(
    attempt: PersonalPairingResetAttempt,
    deps: AndroidResetDependencies,
): Promise<PersonalCompartmentId> {
    const current = deps.pairing.read();
    if (attempt.baselineRevision === null) {
        if (!current || current.status === "applying")
            throw new PersonalPairingResetError("unavailable");
        attempt.baselineRevision = current.revision;
    }
    const baselineRevision = attempt.baselineRevision;
    const accountId = deps.currentHostedAccountId();

    let nextId: PersonalCompartmentId;
    let isCurrent: () => boolean;
    if (accountId) {
        isCurrent = () => deps.currentHostedAccountId() === accountId;
        const rolled = await deps.rollHosted(attempt, accountId);
        if (!isCurrent()) throw new PersonalPairingResetError("stale");
        nextId = rolled.personalCompartmentId;
        deps.afterHostedRoll?.();
    } else {
        isCurrent = () => deps.currentHostedAccountId() === null;
        if (
            attempt.localCandidate === null ||
            !isPairingResetAcknowledged(
                current,
                attempt.localCandidate,
                baselineRevision,
            )
        ) {
            // A retry that was never acknowledged starts over with a new ID,
            // so the identity owner sees a change and dispatches it again.
            attempt.localCandidate = deps.generate();
        }
        nextId = attempt.localCandidate;
    }

    if (isPairingResetAcknowledged(current, nextId, baselineRevision))
        return nextId;

    const committed = await deps.commitDesired(nextId, isCurrent, accountId);
    if (committed === "stale") throw new PersonalPairingResetError("stale");
    if (committed === "unavailable")
        throw new PersonalPairingResetError("storage");
    await deps.publishDesired(nextId);
    await waitForNativePairingAcknowledgement(
        deps.pairing,
        nextId,
        baselineRevision,
        deps.timeoutMs ?? ANDROID_RESET_ACK_TIMEOUT_MS,
        deps.timers,
    );
    if (!isCurrent()) throw new PersonalPairingResetError("stale");
    return nextId;
}

export interface HostedPairingSnapshot {
    readonly accountId: string | null;
    /** Shareable only when an `active` hosted personal conduit reports it. */
    readonly acknowledgedId: string | null;
}

export interface HostedResetDependencies {
    read(): HostedPairingSnapshot;
    rollHosted(
        attempt: PersonalPairingResetAttempt,
        accountId: string,
    ): Promise<HostedRollResult>;
    /** Refetches the hosted conduits snapshot once. */
    poll(): Promise<void>;
    delay(ms: number): Promise<void>;
    now(): number;
    readonly timeoutMs?: number;
}

/**
 * Hosted-only reset (web/iOS). The roll returns the new desired ID at once,
 * while the personal conduit goes `provisioning` until its service restarts
 * with it; only then does the old link stop working. Success therefore waits
 * for an `active` personal conduit reporting the rolled ID.
 */
export async function resetHostedPersonalPairing(
    attempt: PersonalPairingResetAttempt,
    deps: HostedResetDependencies,
): Promise<PersonalCompartmentId> {
    const { accountId, acknowledgedId } = deps.read();
    if (!accountId || (!acknowledgedId && attempt.baselineRevision === null))
        throw new PersonalPairingResetError("unavailable");
    // Hosted has no revision; mark the attempt as started for retries.
    attempt.baselineRevision ??= 0;
    const isCurrent = () => deps.read().accountId === accountId;
    const rolled = await deps.rollHosted(attempt, accountId);
    if (!isCurrent()) throw new PersonalPairingResetError("stale");
    const pollMs =
        Math.max(
            HOSTED_MIN_POLL_SECONDS,
            rolled.pollAfterSeconds ?? HOSTED_DEFAULT_POLL_SECONDS,
        ) * 1000;
    const deadline =
        deps.now() + (deps.timeoutMs ?? HOSTED_RESET_ACK_TIMEOUT_MS);
    for (;;) {
        try {
            await deps.poll();
        } catch {
            // A failed poll is retried until the deadline.
        }
        if (!isCurrent()) throw new PersonalPairingResetError("stale");
        if (deps.read().acknowledgedId === rolled.personalCompartmentId)
            return rolled.personalCompartmentId;
        if (deps.now() + pollMs > deadline)
            throw new PersonalPairingResetError("not-acknowledged");
        await deps.delay(pollMs);
    }
}
