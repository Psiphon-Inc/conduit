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
import {
    keepPreviousData,
    useQueries,
    useQueryClient,
} from "@tanstack/react-query";
import React from "react";

import { useAppIsActive } from "@/src/hooks";
import { createHostedApiClient } from "@/src/hosted/apiClient";
import { readHostedRuntimeConfig } from "@/src/hosted/config";
import {
    type DashboardWindow,
    isDashboardLiveWindow,
} from "@/src/hosted/dashboard/dashboardChart";
import { liveDataByProxyId } from "@/src/hosted/dashboard/dashboardConduitRows";
import {
    type DashboardLiveData,
    toDashboardLiveData,
} from "@/src/hosted/dashboard/transforms";
import { hostedQueryKeys } from "@/src/hosted/queryKeys";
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

/** Module-level so `useQueries` keeps the combined array between renders. */
function liveResultsData(
    results: readonly { data: DashboardLiveData | null | undefined }[],
): (DashboardLiveData | null | undefined)[] {
    return results.map((result) => result.data);
}

/**
 * Cloud queries for Dashboard v1: the stats session, the recent series for
 * the selected window (chart and total; every 60 s, Live every 10 s), and
 * live counts (YOUR CONDUITS). Polling runs only while the Dashboard is
 * focused, the app is foregrounded and Cloud is the selected station.
 *
 * YOUR CONDUITS shows one row per Cloud Conduit ID, so live counts are read
 * per ID: the stats session's selected target uses the owner's live query
 * (with its token recovery); every other Cloud conduit `proxy_id` gets its
 * own live request with the same token and polling gates
 * (`liveByProxyId`). Those extra requests do not recover the token
 * themselves — the owner's live query does (a new token changes their keys);
 * a failed one leaves its row unknown (“–”).
 * Summary and regional queries are not used: summaries have no 48h window and
 * country sections are gated.
 */
export function useHostedDashboardStatsQueries(input: {
    enabled: boolean;
    isFocused: boolean;
    /** Poll only while Cloud is the selected station. */
    polling: boolean;
    window: DashboardWindow;
    /** Cloud conduit `proxy_id`s shown in YOUR CONDUITS. */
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

    const statsToken = statsSessionQuery.data?.statsToken ?? null;
    const selectedProxyId = statsSessionQuery.data?.proxyId ?? null;
    // Keyed on the IDs' text so a re-polled conduits snapshot with the same
    // IDs keeps the query list (and `refetchLive`) stable.
    const proxyIdsKey = (input.conduitProxyIds ?? []).join("\n");
    const otherProxyIds = React.useMemo(
        () =>
            proxyIdsKey === ""
                ? []
                : [...new Set(proxyIdsKey.split("\n"))].filter(
                      (id) => id !== selectedProxyId,
                  ),
        [proxyIdsKey, selectedProxyId],
    );
    const livePollMs = shouldPoll ? DASHBOARD_LIVE_POLL_MS : false;
    const otherLiveData = useQueries({
        queries: otherProxyIds.map((proxyId) => ({
            queryKey: hostedQueryKeys.statsLive(statsToken, proxyId),
            enabled: Boolean(statsEnabled && statsToken),
            staleTime: 10_000,
            placeholderData: keepPreviousData,
            retry: 1,
            refetchOnWindowFocus: false,
            refetchOnReconnect: true,
            refetchInterval: livePollMs,
            queryFn: async (): Promise<DashboardLiveData | null> => {
                if (!statsToken) return null;
                return toDashboardLiveData(
                    await hostedClient.getLive(statsToken, proxyId),
                );
            },
        })),
        combine: liveResultsData,
    });
    // Refresh on open: the route refetches every Cloud row's live count.
    // Stable identity (latest IDs/token read from a ref), so a token refresh
    // or a re-polled snapshot does not re-trigger the route's refresh.
    const queryClient = useQueryClient();
    const refetchSelectedLive = liveQuery.refetch;
    const otherLiveKeysRef = React.useRef<readonly (readonly unknown[])[]>([]);
    React.useEffect(() => {
        otherLiveKeysRef.current = otherProxyIds.map((proxyId) =>
            hostedQueryKeys.statsLive(statsToken, proxyId),
        );
    }, [otherProxyIds, statsToken]);
    const refetchLive = React.useCallback(async () => {
        await Promise.all([
            refetchSelectedLive(),
            ...otherLiveKeysRef.current.map((queryKey) =>
                queryClient.refetchQueries({ queryKey, exact: true }),
            ),
        ]);
    }, [queryClient, refetchSelectedLive]);
    const selectedLiveData = liveQuery.data;
    const liveByProxyId = React.useMemo(
        () => liveDataByProxyId([selectedLiveData, ...otherLiveData]),
        [otherLiveData, selectedLiveData],
    );

    return {
        statsEnabled,
        shouldPoll,
        statsSessionQuery,
        recentQuery,
        liveQuery,
        liveByProxyId,
        refetchLive,
    };
}
