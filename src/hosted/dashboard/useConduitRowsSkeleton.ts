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

import { DASHBOARD_SKELETON_TIMEOUT_MS } from "@/src/hosted/dashboard/dashboardLoadState";

/**
 * Whether YOUR CONDUITS shows its skeleton: only while the rows are still
 * waiting for their first data (`conduitRowsWaiting`), at most
 * `timeoutMs`. Once settled (data arrived or the timeout passed) it never
 * returns to the skeleton for the life of the page, so switching the
 * This Device / Cloud selector never re-skeletons or reorders the rows.
 */
export function useConduitRowsSkeleton(
    waiting: boolean,
    timeoutMs: number = DASHBOARD_SKELETON_TIMEOUT_MS,
): boolean {
    const [settled, setSettled] = React.useState(false);
    React.useEffect(() => {
        if (settled) return;
        if (!waiting) {
            setSettled(true);
            return;
        }
        const timer = setTimeout(() => setSettled(true), timeoutMs);
        return () => clearTimeout(timer);
    }, [settled, timeoutMs, waiting]);
    return waiting && !settled;
}
