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
import { createHostedApiClient } from "@/src/hosted/apiClient";
import { readHostedRuntimeConfig } from "@/src/hosted/config";
import {
    type DashboardWindow,
    isDashboardLiveWindow,
} from "@/src/hosted/dashboard/dashboardChart";
import { createHostedSessionClient } from "@/src/hosted/sessionClient";
import {
    useHostedStatsLiveQuery,
    useHostedStatsRecentQuery,
    useHostedStatsSessionQuery,
} from "@/src/hosted/statsQueries";

/** Recent series refresh while the Dashboard is focused and foregrounded. */
export const DASHBOARD_RECENT_POLL_MS = 60_000;
/** The Live (5m) recent series refreshes like the pre-2.6 5m window. */
export const DASHBOARD_LIVE_RECENT_POLL_MS = 10_000;
/** Live connected counts (YOUR CONDUITS) refresh faster. */
export const DASHBOARD_LIVE_POLL_MS = 10_000;

/**
 * Cloud queries for Dashboard v1: the stats session, the recent series for
 * the selected window (chart and total; every 60 s, Live every 10 s), and
 * live counts (YOUR CONDUITS). Polling runs only while the Dashboard is
 * focused, the app is foregrounded and Cloud is the selected station.
 * Summary and regional queries are not used: summaries have no 48h window and
 * country sections are gated.
 */
export function useHostedDashboardStatsQueries(input: {
    enabled: boolean;
    isFocused: boolean;
    /** Poll only while Cloud is the selected station. */
    polling: boolean;
    window: DashboardWindow;
}) {
    const config = React.useMemo(readHostedRuntimeConfig, []);
    const hostedClient = React.useMemo(
        () => createHostedApiClient({ baseUrl: config.baseUrl }),
        [config.baseUrl],
    );
    const sessionClient = React.useMemo(
        () => createHostedSessionClient({ baseUrl: config.baseUrl }),
        [config.baseUrl],
    );
    const statsDeps = React.useMemo(
        () => ({
            baseUrl: config.baseUrl,
            now: () => Date.now(),
            sessionClient,
            hostedClient,
        }),
        [config.baseUrl, hostedClient, sessionClient],
    );
    const appIsActive = useAppIsActive();
    const shouldPoll = input.isFocused && appIsActive && input.polling;
    const statsEnabled = input.enabled && Boolean(config.baseUrl);
    const statsSessionQuery = useHostedStatsSessionQuery(
        statsDeps,
        statsEnabled,
    );
    const recentQuery = useHostedStatsRecentQuery(
        statsDeps,
        statsSessionQuery.data,
        input.window,
        statsEnabled,
        shouldPoll
            ? isDashboardLiveWindow(input.window)
                ? DASHBOARD_LIVE_RECENT_POLL_MS
                : DASHBOARD_RECENT_POLL_MS
            : false,
    );
    const liveQuery = useHostedStatsLiveQuery(
        statsDeps,
        statsSessionQuery.data,
        statsEnabled,
        shouldPoll ? DASHBOARD_LIVE_POLL_MS : false,
    );

    return {
        statsEnabled,
        shouldPoll,
        statsSessionQuery,
        recentQuery,
        liveQuery,
    };
}
