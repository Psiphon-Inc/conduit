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
import { useLocalSearchParams, useRouter } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";
import React from "react";
import { useTranslation } from "react-i18next";
import { ScrollView } from "react-native";

import { useConduitKeyPair } from "@/src/auth/hooks";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { DashboardContent } from "@/src/components/dashboard/DashboardContent";
import { CardBlurScope } from "@/src/components/ui/GlassCardBlur";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import { orderedConduitsForDisplay } from "@/src/hosted/conduitDisplay";
import {
    DASHBOARD_LIVE_WINDOW,
    DEFAULT_DASHBOARD_WINDOW,
    buildDashboardBuckets,
    createLocalCalendar,
    isDashboardLiveWindow,
} from "@/src/hosted/dashboard/dashboardChart";
import { resolveCloudInput } from "@/src/hosted/dashboard/dashboardCloudInput";
import {
    type DashboardConduitRow,
    buildDashboardConduitRows,
    conduitRowsWaiting,
    resolveCloudLiveAttribution,
    skeletonConduitRowKinds,
} from "@/src/hosted/dashboard/dashboardConduitRows";
import {
    dashboardRegionalWindow,
    selectDashboardRegionalRows,
} from "@/src/hosted/dashboard/dashboardRegionalRows";
import {
    type DashboardStationSeries,
    localLiveBuckets,
    localLiveStationSeries,
    localStationSeries,
} from "@/src/hosted/dashboard/dashboardSources";
import {
    DASHBOARD_LIVE_STALE_AFTER_MS,
    DASHBOARD_STALE_AFTER_MS,
    parseStoredDashboardStation,
    resolveCloudView,
    resolveThisDeviceView,
} from "@/src/hosted/dashboard/dashboardViewState";
import { useHostedDashboardStatsQueries } from "@/src/hosted/dashboard/hooks";
import { useConduitRowsSkeleton } from "@/src/hosted/dashboard/useConduitRowsSkeleton";
import { useDashboardClock } from "@/src/hosted/dashboard/useDashboardClock";
import { useDashboardLoad } from "@/src/hosted/dashboard/useDashboardLoad";
import { useDashboardPreferences } from "@/src/hosted/dashboard/useDashboardPreferences";
import { useDashboardRegional } from "@/src/hosted/dashboard/useDashboardRegional";
import {
    DASHBOARD_HEAVY_CONTENT_FALLBACK_MS,
    useInteractionGate,
} from "@/src/hosted/dashboard/useInteractionGate";
import {
    useHostedExperienceInitialSessionResolved,
    useHostedExperienceLastAuthProvider,
    useHostedExperienceState,
} from "@/src/hosted/experience/hooks";
import { shouldRouteToHostedActiveExperience } from "@/src/hosted/experience/navigation";
import { isEntitlementAllowed } from "@/src/hosted/experience/stateMachine";
import { supportsLocalConduitExperience } from "@/src/hosted/platform";
import {
    useInproxyActivitySegments,
    useInproxyCurrentCommonConnectedClients,
    useInproxyCurrentPersonalConnectedClients,
    useInproxyRegionalBreakdownByWindow,
    useInproxyStatus,
} from "@/src/inproxy/hooks";
import { getProxyId } from "@/src/inproxy/utils";
import { useNavigationScrollPadding } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

/** This Device series while Cloud is selected (not computed, never shown). */
const EMPTY_LOCAL_SERIES: DashboardStationSeries = {
    connected: { buckets: [], personal: [], public: [] },
    data: { buckets: [], personal: [], public: [] },
    totalBytes: 0,
    hasHistory: false,
};

export default function HostedDashboardScreen() {
    const { i18n } = useTranslation();
    const router = useRouter();
    const isFocused = useIsFocused();
    const thisDeviceSupported = supportsLocalConduitExperience();
    // `?station=cloud` (Settings › Conduit Cloud) opens on that station.
    const stationParam = parseStoredDashboardStation(
        useLocalSearchParams<{ station?: string }>().station,
    );
    const { preferences, update } = useDashboardPreferences(
        thisDeviceSupported,
        stationParam === "this-device" && !thisDeviceSupported
            ? null
            : stationParam,
    );
    const window = preferences?.window ?? DEFAULT_DASHBOARD_WINDOW;
    const live = isDashboardLiveWindow(window);
    const station = preferences?.station ?? "this-device";
    const metric = preferences?.metric ?? "data";
    const cloudSelected = station === "cloud";
    const nowMs = useDashboardClock({ isFocused, live });
    const calendar = React.useMemo(() => createLocalCalendar(), []);
    const buckets = React.useMemo(
        () => buildDashboardBuckets(window, nowMs, calendar),
        [calendar, nowMs, window],
    );

    const scrollViewRef = React.useRef<ScrollView>(null);
    const navigationScroll = useNavigationScroll(scrollViewRef);
    const navigationPadding = useNavigationScrollPadding();

    // --- This Device (Android local station) ------------------------------
    const localStatus = useInproxyStatus();
    const localSegments = useInproxyActivitySegments();
    const localPersonalConnected = useInproxyCurrentPersonalConnectedClients();
    const localCommonConnected = useInproxyCurrentCommonConnectedClients();
    const localRegionalBreakdown = useInproxyRegionalBreakdownByWindow();
    const conduitKeyPair = useConduitKeyPair();
    const localProxyId = React.useMemo(
        () =>
            conduitKeyPair.data?.publicKey
                ? getProxyId(conduitKeyPair.data)
                : null,
        [conduitKeyPair.data],
    );
    // Live ends at the newest 10 s bucket the latest native snapshot (pushed
    // every ~5 s while running) covers completely, never at the clock tick.
    // Before the first native snapshot this is the query cache's creation
    // time (initialData: zeroed segments, nothing plotted).
    const localAnchorMs = localSegments.dataUpdatedAt || nowMs;
    const localBuckets = React.useMemo(
        () => (live ? localLiveBuckets(localAnchorMs, calendar) : null),
        [calendar, live, localAnchorMs],
    );
    const thisDeviceSelected = station === "this-device";
    const localSeries = React.useMemo(
        () =>
            !thisDeviceSelected
                ? EMPTY_LOCAL_SERIES
                : localBuckets
                  ? localLiveStationSeries(
                        localSegments.data,
                        localAnchorMs,
                        localBuckets,
                    )
                  : localStationSeries(
                        localSegments.data,
                        localAnchorMs,
                        buckets,
                    ),
        [
            buckets,
            localAnchorMs,
            localBuckets,
            localSegments.data,
            thisDeviceSelected,
        ],
    );

    // --- Cloud --------------------------------------------------------------
    const hostedState = useHostedExperienceState();
    const initialSessionResolved = useHostedExperienceInitialSessionResolved();
    const lastAuthProvider = useHostedExperienceLastAuthProvider();
    const cloudOwned = shouldRouteToHostedActiveExperience(hostedState);
    const hasHostedSession =
        hostedState.authPhase === "authenticated" &&
        hostedState.session != null;
    const cloudProvisioning =
        hasHostedSession &&
        isEntitlementAllowed(hostedState.entitlementSnapshot) &&
        hostedState.stationPhase === "provisioning";
    const conduits = React.useMemo(
        () =>
            orderedConduitsForDisplay(
                hostedState.conduitsSnapshot?.conduits ?? [],
            ),
        [hostedState.conduitsSnapshot],
    );
    const cloudRunning = conduits.some(
        (conduit) => conduit.status === "active",
    );
    const conduitProxyIds = React.useMemo(
        () => conduits.map((conduit) => conduit.proxy_id),
        [conduits],
    );
    // The hosted stats API sums all active Cloud conduits of the account per
    // scope; only in `per-proxy` mode does each ID need its own live query.
    const cloudLiveMode = React.useMemo(
        () => resolveCloudLiveAttribution(conduits).mode,
        [conduits],
    );
    const perProxyLiveIds = React.useMemo(
        () => (cloudLiveMode === "per-proxy" ? conduitProxyIds : []),
        [cloudLiveMode, conduitProxyIds],
    );
    const {
        statsEnabled,
        statsSessionQuery,
        recentQuery,
        regionalRecent,
        regionalPending,
        liveByProxyId,
        accountLive,
        refetchLive,
    } = useHostedDashboardStatsQueries({
        enabled: preferences !== null && cloudOwned,
        isFocused,
        // The chart's recent series polls only for the selected Cloud card;
        // live counts poll whenever YOUR CONDUITS lists Cloud rows (every
        // conduit is listed whatever the selection).
        polling: cloudSelected,
        livePolling: conduits.length > 0,
        window,
        conduitProxyIds: perProxyLiveIds,
    });

    // Refresh on open: focusing the page (or switching to Cloud) refetches
    // the Cloud series; focusing refetches the Cloud rows' live counts.
    const refetchRecent = recentQuery.refetch;
    const sessionReady = Boolean(statsSessionQuery.data);
    const statsReady = statsEnabled && sessionReady;
    React.useEffect(() => {
        if (!isFocused || !cloudSelected || !statsReady) return;
        void refetchRecent();
    }, [cloudSelected, isFocused, refetchRecent, statsReady]);
    React.useEffect(() => {
        if (!isFocused || !statsReady) return;
        void refetchLive();
    }, [isFocused, refetchLive, statsReady]);

    // Memoised on the facts it reads so `view.body.series` keeps its identity
    // between unrelated renders (and the chart does not re-plan).
    const rememberedSignIn = lastAuthProvider != null;
    const sessionSuccess = statsSessionQuery.isSuccess;
    const sessionData = statsSessionQuery.data;
    const sessionError = statsSessionQuery.error;
    const recentData = recentQuery.data;
    const recentPlaceholder = recentQuery.isPlaceholderData;
    const recentIsError = recentQuery.isError;
    const recentFetching = recentQuery.isFetching;
    const recentError = recentQuery.error;
    const recentUpdatedAt = recentQuery.dataUpdatedAt;
    // Live Cloud: the grid uses the server's bucket size and ends at the
    // snapshot (`generated_at`), so server buckets map one-to-one.
    // Keyed on the response only, so the grid (and the plotted series) keep
    // their identity between clock ticks.
    const liveCloudBuckets = React.useMemo(() => {
        if (!live || recentData?.window !== DASHBOARD_LIVE_WINDOW) return null;
        const generatedAtMs = Date.parse(recentData.generatedAt);
        if (!Number.isFinite(generatedAtMs)) return null;
        return buildDashboardBuckets(window, generatedAtMs, calendar, {
            liveBucketMs: recentData.bucketSeconds * 1000,
        });
    }, [calendar, live, recentData, window]);
    const cloudBuckets = liveCloudBuckets ?? buckets;
    const cloud = React.useMemo(
        () =>
            resolveCloudInput({
                initialSessionResolved,
                cloudOwned,
                hasHostedSession,
                provisioning: cloudProvisioning,
                rememberedSignIn,
                running: cloudRunning,
                statsEnabled,
                session: {
                    isSuccess: sessionSuccess,
                    data: sessionData,
                    error: sessionError,
                },
                recent: {
                    data: recentData,
                    isPlaceholderData: recentPlaceholder,
                    isError: recentIsError,
                    isFetching: recentFetching,
                    error: recentError,
                    dataUpdatedAt: recentUpdatedAt,
                },
                window,
                buckets: cloudBuckets,
            }),
        [
            cloudBuckets,
            cloudOwned,
            cloudProvisioning,
            cloudRunning,
            hasHostedSession,
            initialSessionResolved,
            recentData,
            recentError,
            recentFetching,
            recentIsError,
            recentPlaceholder,
            recentUpdatedAt,
            rememberedSignIn,
            sessionData,
            sessionError,
            sessionSuccess,
            statsEnabled,
            window,
        ],
    );

    const view =
        station === "this-device"
            ? resolveThisDeviceView(
                  thisDeviceSupported
                      ? {
                            kind: "supported",
                            status: localStatus.data,
                            series: localSeries,
                            updatedAtMs:
                                localStatus.data === "RUNNING"
                                    ? localSegments.dataUpdatedAt || null
                                    : null,
                        }
                      : { kind: "unsupported" },
              )
            : resolveCloudView(
                  cloud,
                  nowMs,
                  live
                      ? DASHBOARD_LIVE_STALE_AFTER_MS
                      : DASHBOARD_STALE_AFTER_MS,
              );

    // “Who are you helping?” map for the selected station and window. The
    // map is a large SVG: it mounts only once the page's interactions have
    // settled (or after a short fallback), never in the first paint, and
    // the skeleton has no placeholder for it.
    const heavyContentReady = useInteractionGate(
        preferences !== null && isFocused,
        DASHBOARD_HEAVY_CONTENT_FALLBACK_MS,
    );
    const regionalWindow = dashboardRegionalWindow(window);
    const regionalRows = React.useMemo(
        () =>
            heavyContentReady
                ? selectDashboardRegionalRows({
                      station,
                      window,
                      thisDeviceSupported,
                      localBreakdown: localRegionalBreakdown.data,
                      cloudRecent: regionalRecent,
                  })
                : null,
        [
            heavyContentReady,
            localRegionalBreakdown.data,
            regionalRecent,
            station,
            thisDeviceSupported,
            window,
        ],
    );
    // While Cloud's breakdown for a newly selected window loads, the
    // previous window's map stays, dimmed (never relabelled).
    const regional = useDashboardRegional({
        station,
        window: regionalWindow,
        rows: regionalRows,
        pending: heavyContentReady && cloudSelected && regionalPending,
    });

    // YOUR CONDUITS: every conduit whatever the selector — LOCAL (where this device runs a station), then each
    // Cloud ID (with a hosted session); one row per Conduit ID.
    const localRunning = localStatus.data === "RUNNING";
    const cloudRowsListed = hasHostedSession && conduits.length > 0;
    const conduitRows: DashboardConduitRow[] = buildDashboardConduitRows({
        local: thisDeviceSupported
            ? {
                  id: localProxyId,
                  running: localRunning,
                  personalConnected: localPersonalConnected.data,
                  publicConnected: localCommonConnected.data,
              }
            : null,
        cloud: cloudRowsListed
            ? { conduits, accountLive, liveByProxyId }
            : null,
    });
    // Skeleton only until any row has data; never again after (switching
    // the selector neither re-skeletons nor reorders the rows).
    const conduitsSkeleton = useConduitRowsSkeleton(
        conduitRowsWaiting({
            rows: conduitRows,
            localStatusKnown: localStatus.data !== "UNKNOWN",
            cloudResolving: !initialSessionResolved,
            cloudLiveExpected: cloudOwned,
        }),
    );

    // Loading skeleton only while the selected station has nothing to show
    // (no cache); a cached station shows at once and refreshes silently.
    // The skeleton is bounded by `DASHBOARD_SKELETON_TIMEOUT_MS` (the hosted
    // client has no request timeout), then error + Retry.
    const refetchSession = statsSessionQuery.refetch;
    const onRetry = React.useCallback(() => {
        void refetchSession();
        void refetchRecent();
    }, [refetchRecent, refetchSession]);
    const load = useDashboardLoad({
        station,
        window,
        view,
        fetching: cloudSelected && recentFetching,
        onRetry,
    });

    return (
        <CardBlurScope style={{ flex: 1 }}>
            <ScreenGradient />
            <SafeAreaView includeBottomInset={false}>
                {/* Until the stored station/window/metric are read
                (AsyncStorage, a few ms) the selectors' values are unknown,
                so nothing is drawn; the skeleton follows immediately. */}
                {preferences ? (
                    <ScrollView
                        ref={scrollViewRef}
                        {...navigationScroll}
                        contentContainerStyle={{
                            paddingTop: 8,
                            ...navigationPadding,
                            width: "100%",
                            maxWidth: APP_MAX_CONTENT_WIDTH,
                            alignSelf: "center",
                        }}
                    >
                        <DashboardContent
                            station={station}
                            window={window}
                            metric={metric}
                            view={load.view}
                            load={load.state}
                            previousChart={load.previousChart}
                            conduits={conduitRows}
                            regional={regional}
                            conduitsSkeleton={
                                conduitsSkeleton
                                    ? skeletonConduitRowKinds({
                                          hasLocal: thisDeviceSupported,
                                          cloudConduitIds: cloudRowsListed
                                              ? conduitProxyIds
                                              : [],
                                      })
                                    : null
                            }
                            nowMs={nowMs}
                            calendar={calendar}
                            locale={i18n.language}
                            onStationChange={(next) =>
                                update({ station: next })
                            }
                            onWindowChange={(next) => update({ window: next })}
                            onMetricChange={(next) => update({ metric: next })}
                            onGoHome={() => router.replace("/(app)")}
                            onSetUpCloud={() =>
                                router.push("/(app)/hosted-setup")
                            }
                            onSignIn={() => router.push("/(app)/hosted-setup")}
                            onRetry={load.retry}
                        />
                    </ScrollView>
                ) : null}
            </SafeAreaView>
        </CardBlurScope>
    );
}
