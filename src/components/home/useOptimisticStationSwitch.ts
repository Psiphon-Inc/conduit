import React from "react";

import type { InproxyFailureReport } from "@/src/inproxy/proxyFailures";
import type { InproxyStatusEnum } from "@/src/inproxy/types";

/**
 * Backstop only: native start failures arrive as `proxyError` reports and roll
 * back immediately. Stop has no failure report, and a start can also stall.
 */
export const STATION_SWITCH_DEADLINE_MS = 30_000;

export type StationSwitchFailure =
    | "start-failed"
    | "stop-failed"
    | "upgrade-required"
    | "preparing";

interface PendingRequest {
    readonly target: boolean;
    /** Native failure reports with a higher sequence belong to this request. */
    readonly failureSequence: number;
    readonly attempt: number;
}

/**
 * Optimistic LIVE/OFF state for the local station. The displayed value flips
 * immediately and settles when the native status reports the requested state.
 * A native start/restart failure report newer than the request rolls back at
 * once (with `onFailure`); a rejected toggle or the deadline backstop does too.
 * After any rollback the display follows the real status, so a slow start that
 * succeeds after the deadline reconciles to LIVE. A pending request may be
 * reversed once (one more toggle). No start/stop confirmation; Cloud is never
 * involved.
 *
 * Limitation: native cannot cancel an in-flight stop. `toggleInProxy` is a
 * plain toggle, so reversing a pending stop sends another stop while the
 * service still reports running, or a start once it has stopped. The display
 * converges on the native status or rolls back at the deadline backstop
 * (`src/inproxy/README.md`, “Start/restart failure signal”).
 */
export function useOptimisticStationSwitch({
    status,
    toggle,
    onFailure,
    failure = null,
    blockedReason = null,
    deadlineMs = STATION_SWITCH_DEADLINE_MS,
}: {
    readonly status: InproxyStatusEnum;
    readonly toggle: () => Promise<void>;
    readonly onFailure: (failure: StationSwitchFailure) => void;
    /** Latest native start/restart failure report from the provider. */
    readonly failure?: InproxyFailureReport | null;
    /** Preconditions that prevent a request without moving the thumb. */
    readonly blockedReason?: "upgrade-required" | "preparing" | null;
    readonly deadlineMs?: number;
}): {
    readonly displayedOn: boolean;
    readonly pending: boolean;
    readonly setOn: (next: boolean) => void;
} {
    const actualOn = status === "RUNNING";
    const [pending, setPending] = React.useState<PendingRequest | null>(null);
    const latest = React.useRef({ actualOn, onFailure, toggle, failure });
    latest.current = { actualOn, onFailure, toggle, failure };
    const attempts = React.useRef(0);
    const current = React.useRef<PendingRequest | null>(null);
    current.current = pending;

    const rollBack = React.useCallback((request: PendingRequest) => {
        if (current.current?.attempt !== request.attempt) return;
        current.current = null;
        setPending(null);
        latest.current.onFailure(
            request.target ? "start-failed" : "stop-failed",
        );
    }, []);

    // Success: the report matches the request.
    React.useEffect(() => {
        if (pending && actualOn === pending.target) setPending(null);
    }, [actualOn, pending]);

    // Native failure report newer than the request: roll back immediately.
    React.useEffect(() => {
        if (
            pending?.target === true &&
            failure &&
            failure.sequence > pending.failureSequence
        )
            rollBack(pending);
    }, [failure, pending, rollBack]);

    // Backstop: no matching report before the deadline.
    React.useEffect(() => {
        if (!pending) return;
        const timer = setTimeout(() => {
            if (latest.current.actualOn === pending.target) return;
            rollBack(pending);
        }, deadlineMs);
        return () => clearTimeout(timer);
    }, [deadlineMs, pending, rollBack]);

    const setOn = React.useCallback(
        (next: boolean) => {
            if (blockedReason && next) {
                latest.current.onFailure(blockedReason);
                return;
            }
            const inFlight = current.current;
            if (inFlight) {
                // Reverse a pending request with one more toggle; ignore repeats.
                if (next === inFlight.target) return;
            } else if (next === latest.current.actualOn) return;
            const request: PendingRequest = {
                target: next,
                failureSequence: latest.current.failure?.sequence ?? 0,
                attempt: ++attempts.current,
            };
            current.current = request;
            setPending(request);
            latest.current.toggle().catch(() => rollBack(request));
        },
        [blockedReason, rollBack],
    );

    return {
        displayedOn: pending?.target ?? actualOn,
        pending: pending !== null,
        setOn,
    };
}
