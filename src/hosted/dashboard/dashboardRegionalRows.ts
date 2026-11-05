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
import type { RecentWindow } from "@/src/hosted/contracts";
import type { DashboardWindow } from "@/src/hosted/dashboard/dashboardChart";
import type { DashboardStation } from "@/src/hosted/dashboard/dashboardViewState";
import {
    toDashboardRegionMetrics,
    toLocalRegionalWindowKey,
} from "@/src/hosted/dashboard/localTransforms";
import {
    type RegionalImpactRow,
    mergeRegionalActivity,
} from "@/src/hosted/dashboard/regional";
import type { DashboardRecentData } from "@/src/hosted/dashboard/transforms";
import { toRegionalBreakdownWindow } from "@/src/hosted/dashboard/windowMapping";
import type { InproxyRegionalBreakdownByWindow } from "@/src/inproxy/types";

/**
 * Window the regional breakdown (world map) covers for a Dashboard window:
 * the window itself, except Live (5m), which is too short for a breakdown
 * and shows the last 48 hours (as the pre-2.6 Dashboard did).
 */
export function dashboardRegionalWindow(window: DashboardWindow): RecentWindow {
    return toRegionalBreakdownWindow(window);
}

/**
 * The hosted recent response the regional breakdown may use for `window`:
 * only one fetched for that window. A response `keepPreviousData` kept
 * from another window while this one loads is never shown as this
 * window's (as `resolveCloudStats` does for the chart).
 */
export function acceptedRegionalResponse(
    recent: {
        readonly data: DashboardRecentData | null | undefined;
        readonly isPlaceholderData: boolean;
    },
    window: RecentWindow,
): DashboardRecentData | null {
    return recent.data &&
        !recent.isPlaceholderData &&
        recent.data.window === window
        ? recent.data
        : null;
}

/**
 * Regional breakdown rows (Personal and Public merged per region, by data
 * shared, largest first) for the selected station and window:
 *
 * - This Device: the native per-window breakdown for
 *   `dashboardRegionalWindow(window)`; none where This Device is not
 *   supported (web).
 * - Cloud: the hosted recent response for `dashboardRegionalWindow(window)`
 *   (the chart's own response, or the separate 48h response for Live),
 *   accepted only for that window (`acceptedRegionalResponse`).
 *
 * `null` while the Cloud response for the window is not available (yet);
 * empty when the source has no regions. The map is hidden without rows.
 */
export function selectDashboardRegionalRows(input: {
    readonly station: DashboardStation;
    readonly window: DashboardWindow;
    readonly thisDeviceSupported: boolean;
    readonly localBreakdown: InproxyRegionalBreakdownByWindow | null;
    readonly cloudRecent: DashboardRecentData | null | undefined;
}): RegionalImpactRow[] | null {
    if (input.station === "this-device") {
        if (!input.thisDeviceSupported || !input.localBreakdown) return [];
        const breakdown =
            input.localBreakdown[
                toLocalRegionalWindowKey(dashboardRegionalWindow(input.window))
            ];
        return mergeRegionalActivity(
            toDashboardRegionMetrics(breakdown.personal),
            toDashboardRegionMetrics(breakdown.common),
        );
    }
    if (
        !input.cloudRecent ||
        input.cloudRecent.window !== dashboardRegionalWindow(input.window)
    )
        return null;
    return mergeRegionalActivity(
        input.cloudRecent.personalRegionActivity ?? [],
        input.cloudRecent.publicRegionActivity ?? [],
    );
}
