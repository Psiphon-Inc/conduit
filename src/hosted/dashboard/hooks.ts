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
    DASHBOARD_LIVE_WINDOW,
    type DashboardWindow,
    isDashboardLiveWindow,
} from "@/src/hosted/dashboard/dashboardChart";
import {
    acceptedRegionalResponse,
    dashboardRegionalWindow,
} from "@/src/hosted/dashboard/dashboardRegionalRows";
import { type DashboardLiveData } from "@/src/hosted/dashboard/transforms";
import { createHostedSessionClient } from "@/src/hosted/sessionClient";
import {
    useHostedStatsLiveQueries,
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
 * focused and the app is foregrounded; the recent series polls only while
 * Cloud is the selected station (`polling`), the live counts whenever
 * YOUR CONDUITS lists Cloud rows (`livePolling`:
 * the rows list every conduit whatever the selection).
 *
 * YOUR CONDUITS shows one row per Cloud Conduit ID. For a hosted target the
 * stats API sums every active Cloud conduit of the account by scope
 * (`resolveCloudLiveAttribution`), so the selected target's live response
 * (`accountLive`) is the account's, and per-ID live queries would only
 * repeat it. The route passes `conduitProxyIds` only in `per-proxy` mode
 * (a proxy ID active under two scopes, where the API answers per proxy):
 * then every other ID uses `useHostedStatsLiveQueries` (same token, polling
 * gates and `fetchStatsWithRecovery`, which keeps the selected target on a
 * 401; a non-401 4xx stops that ID's polling), and `liveByProxyId` maps
 * each response only to the ID that asked for it.
 *
 * Regional breakdown (the world map): for 48h/7d/30d it comes from the
 * same recent response as the chart. Live has no breakdown of its own and
 * shows the last 48 hours, so while Cloud and Live are both selected a
 * separate 48h recent query runs, polled like a day window; it shares the
 * 48h chart's cache entry. `regionalRecent` is only ever a response for
 * the regional window (never a placeholder kept from another window);
 * `regionalPending` says one is being fetched. Summary queries are not
 * used (summaries have no 48h window).
 */
export function useHostedDashboardStatsQueries(input: {
    enabled: boolean;
    isFocused: boolean;
    /** Poll the recent series (chart) only while Cloud is selected. */
    polling: boolean;
    /**
     * Poll the live counts (YOUR CONDUITS Cloud rows); defaults to
     * `polling`. Same focus/foreground gates and stats owner rules.
     */
    livePolling?: boolean;
    window: DashboardWindow;
    /**
     * Cloud conduit `proxy_id`s that need their own live query (`per-proxy`
     * attribution only; empty in `account` mode).
     */
    conduitProxyIds?: readonly string[];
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
    const shouldPollLive =
        input.isFocused && appIsActive && (input.livePolling ?? input.polling);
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
    const live = isDashboardLiveWindow(input.window);
    const regionalRecentQuery = useHostedStatsRecentQuery(
        statsDeps,
        statsSessionQuery.data,
        // Only ever used for Live: always that window's breakdown (48h).
        dashboardRegionalWindow(DASHBOARD_LIVE_WINDOW),
        statsEnabled && input.polling && live,
        shouldPoll && live ? DASHBOARD_RECENT_POLL_MS : false,
    );
    // Day windows: the chart's own response carries the breakdown. Only a
    // response fetched for the regional window counts: while another
    // window's placeholder shows, the breakdown is pending, not that one.
    const regionalQuery = live ? regionalRecentQuery : recentQuery;
    const regionalUsed = !live || input.polling;
    const regionalRecent = regionalUsed
        ? acceptedRegionalResponse(
              regionalQuery,
              dashboardRegionalWindow(input.window),
          )
        : null;
    const regionalPending =
        regionalUsed && regionalRecent === null && regionalQuery.isFetching;
    const liveQuery = useHostedStatsLiveQuery(
        statsDeps,
        statsSessionQuery.data,
        statsEnabled,
        shouldPollLive ? DASHBOARD_LIVE_POLL_MS : false,
    );

    // Every other Cloud Conduit ID: the owner's per-ID live queries (token
    // recovery without replacing the selected target; a non-401 4xx stops
    // that ID's polling).
    const otherLive = useHostedStatsLiveQueries(
        statsDeps,
        statsSessionQuery.data,
        input.conduitProxyIds ?? [],
        statsEnabled,
        shouldPollLive ? DASHBOARD_LIVE_POLL_MS : false,
    );
    // Refresh on open: the route refetches every Cloud row's live count.
    // Stable identity, so a token refresh or a re-polled snapshot does not
    // re-trigger the route's refresh.
    const refetchSelectedLive = liveQuery.refetch;
    const refetchOtherLive = otherLive.refetch;
    const refetchLive = React.useCallback(async () => {
        await Promise.all([refetchSelectedLive(), refetchOtherLive()]);
    }, [refetchOtherLive, refetchSelectedLive]);
    const selectedLiveData = liveQuery.data;
    const selectedProxyId = statsSessionQuery.data?.proxyId ?? null;
    const otherByProxyId = otherLive.byProxyId;
    const liveByProxyId = React.useMemo<
        ReadonlyMap<string, DashboardLiveData>
    >(() => {
        const map = new Map(otherByProxyId);
        // The selected ID's own response only (never another ID's numbers).
        if (selectedLiveData && selectedLiveData.stationId === selectedProxyId)
            map.set(selectedLiveData.stationId, selectedLiveData);
        return map;
    }, [otherByProxyId, selectedLiveData, selectedProxyId]);
    // The selected target's own response: account-wide in `account` mode.
    const accountLive =
        selectedLiveData && selectedLiveData.stationId === selectedProxyId
            ? selectedLiveData
            : null;

    return {
        statsEnabled,
        shouldPoll,
        statsSessionQuery,
        recentQuery,
        regionalRecent,
        regionalPending,
        liveQuery,
        liveByProxyId,
        accountLive,
        refetchLive,
    };
}
