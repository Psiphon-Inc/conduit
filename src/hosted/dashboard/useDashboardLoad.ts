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
import React from "react";

import type { DashboardWindow } from "@/src/hosted/dashboard/dashboardChart";
import {
    DASHBOARD_SKELETON_TIMEOUT_MS,
    type DashboardLoad,
    type DashboardRetainedChart,
    resolveDashboardLoad,
} from "@/src/hosted/dashboard/dashboardLoadState";
import type {
    DashboardStation,
    DashboardViewState,
} from "@/src/hosted/dashboard/dashboardViewState";

/**
 * The Dashboard's load state (`resolveDashboardLoad`) plus the two pieces
 * of memory it needs: the last chart shown (dimmed during a window switch)
 * and the skeleton timeout. The timeout starts when the skeleton appears,
 * restarts on a station switch and on Retry, and is dropped once the
 * skeleton leaves. `retry` restarts it and calls `onRetry`.
 */
export function useDashboardLoad(input: {
    readonly station: DashboardStation;
    readonly window: DashboardWindow;
    readonly view: DashboardViewState;
    readonly fetching: boolean;
    readonly onRetry: () => void;
    readonly timeoutMs?: number;
}): DashboardLoad & { readonly retry: () => void } {
    const { station, window, view, fetching, onRetry } = input;
    const timeoutMs = input.timeoutMs ?? DASHBOARD_SKELETON_TIMEOUT_MS;

    // Recorded during render (idempotent: the same view writes the same
    // value), so the render that switches window still sees the old chart.
    const retainedRef = React.useRef<DashboardRetainedChart | null>(null);
    if (view.body.kind === "chart") {
        const current = retainedRef.current;
        if (
            current?.station !== station ||
            current.window !== window ||
            current.series !== view.body.series
        ) {
            retainedRef.current = { station, window, series: view.body.series };
        }
    }

    const [attempt, setAttempt] = React.useState(0);
    const attemptKey = `${station}#${attempt}`;
    const [timedOutKey, setTimedOutKey] = React.useState<string | null>(null);
    const timedOut = timedOutKey === attemptKey;

    const load = resolveDashboardLoad({
        station,
        view,
        fetching,
        retainedChart: retainedRef.current,
        timedOut,
    });
    const skeleton = load.state.kind === "loading";

    React.useEffect(() => {
        if (!skeleton) return;
        const timer = setTimeout(() => setTimedOutKey(attemptKey), timeoutMs);
        return () => clearTimeout(timer);
    }, [attemptKey, skeleton, timeoutMs]);

    // Data (or an empty/error state) arrived: a later skeleton for this
    // station starts a fresh timeout.
    const settled = view.body.kind !== "loading" || load.previousChart !== null;
    React.useEffect(() => {
        if (settled) setTimedOutKey(null);
    }, [settled]);

    const onRetryRef = React.useRef(onRetry);
    onRetryRef.current = onRetry;
    const retry = React.useCallback(() => {
        setAttempt((value) => value + 1);
        onRetryRef.current();
    }, []);

    return { ...load, retry };
}
