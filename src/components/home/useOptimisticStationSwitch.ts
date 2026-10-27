import React from "react";

import type { InproxyStatusEnum } from "@/src/inproxy/types";

/** A start/stop that never reaches the requested state rolls back after this. */
export const STATION_SWITCH_DEADLINE_MS = 30_000;

export type StationSwitchFailure =
    | "start-failed"
    | "stop-failed"
    | "upgrade-required"
    | "preparing";

/**
 * Optimistic LIVE/OFF state for the local station. The displayed value flips
 * immediately; it settles when the native status reports the requested state,
 * and rolls back (with `onFailure`) if the toggle throws or the report does
 * not arrive before the deadline. No start/stop confirmation; Cloud is never
 * involved. Only one request is in flight at a time.
 */
export function useOptimisticStationSwitch({
    status,
    toggle,
    onFailure,
    blockedReason = null,
    deadlineMs = STATION_SWITCH_DEADLINE_MS,
}: {
    readonly status: InproxyStatusEnum;
    readonly toggle: () => Promise<void>;
    readonly onFailure: (failure: StationSwitchFailure) => void;
    /** Preconditions that prevent a request without moving the thumb. */
    readonly blockedReason?: "upgrade-required" | "preparing" | null;
    readonly deadlineMs?: number;
}): {
    readonly displayedOn: boolean;
    readonly pending: boolean;
    readonly setOn: (next: boolean) => void;
} {
    const actualOn = status === "RUNNING";
    const [requested, setRequested] = React.useState<boolean | null>(null);
    const latest = React.useRef({ actualOn, onFailure, toggle });
    latest.current = { actualOn, onFailure, toggle };
    const attempt = React.useRef(0);

    // Success: the report matches the request.
    React.useEffect(() => {
        if (requested !== null && actualOn === requested) setRequested(null);
    }, [actualOn, requested]);

    // Failure: no matching report before the deadline.
    React.useEffect(() => {
        if (requested === null) return;
        const current = attempt.current;
        const timer = setTimeout(() => {
            if (attempt.current !== current) return;
            if (latest.current.actualOn === requested) return;
            attempt.current++;
            setRequested(null);
            latest.current.onFailure(
                requested ? "start-failed" : "stop-failed",
            );
        }, deadlineMs);
        return () => clearTimeout(timer);
    }, [deadlineMs, requested]);

    const setOn = React.useCallback(
        (next: boolean) => {
            if (requested !== null) return;
            if (blockedReason) {
                latest.current.onFailure(blockedReason);
                return;
            }
            if (next === latest.current.actualOn) return;
            const current = ++attempt.current;
            setRequested(next);
            latest.current.toggle().catch(() => {
                if (attempt.current !== current) return;
                attempt.current++;
                setRequested(null);
                latest.current.onFailure(next ? "start-failed" : "stop-failed");
            });
        },
        [blockedReason, requested],
    );

    return {
        displayedOn: requested ?? actualOn,
        pending: requested !== null,
        setOn,
    };
}
