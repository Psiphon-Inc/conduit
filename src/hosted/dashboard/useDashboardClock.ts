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

import { useAppIsActive } from "@/src/hooks";

/** Day windows: re-evaluate "now" each minute so labels and buckets roll over. */
export const DASHBOARD_CLOCK_MS = 60_000;
/** Live: re-evaluate every 5 s (Cloud staleness and the fallback grid). */
export const DASHBOARD_LIVE_CLOCK_MS = 5_000;

/**
 * The Dashboard's "now". It ticks only while the Dashboard is focused and
 * the app is foregrounded (the same gate as Cloud polling), so neither
 * window re-renders the page in the background; regaining focus or the
 * foreground refreshes it immediately.
 */
export function useDashboardClock(input: {
    readonly isFocused: boolean;
    readonly live: boolean;
}): number {
    const appIsActive = useAppIsActive();
    const active = input.isFocused && appIsActive;
    const intervalMs = input.live
        ? DASHBOARD_LIVE_CLOCK_MS
        : DASHBOARD_CLOCK_MS;
    const [nowMs, setNowMs] = React.useState(() => Date.now());
    React.useEffect(() => {
        if (!active) return;
        setNowMs(Date.now());
        const timer = setInterval(() => setNowMs(Date.now()), intervalMs);
        return () => clearInterval(timer);
    }, [active, intervalMs]);
    return nowMs;
}
