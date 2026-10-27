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
import AsyncStorage from "@react-native-async-storage/async-storage";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";
import React from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, ScrollView, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useConduitKeyPair } from "@/src/auth/hooks";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { DashboardContent } from "@/src/components/dashboard/DashboardContent";
import {
    APP_MAX_CONTENT_WIDTH,
    ASYNCSTORAGE_DASHBOARD_RECENT_WINDOW_KEY,
    ASYNCSTORAGE_DASHBOARD_STATION_MODE_KEY,
    ASYNCSTORAGE_DASHBOARD_STATUS_MODE_KEY,
} from "@/src/constants";
import { orderedConduitsForDisplay } from "@/src/hosted/conduitDisplay";
import {
    DASHBOARD_LIVE_WINDOW,
    type DashboardMetric,
    type DashboardWindow,
    buildDashboardBuckets,
    createLocalCalendar,
    isDashboardLiveWindow,
    parseDashboardWindow,
} from "@/src/hosted/dashboard/dashboardChart";
import { resolveCloudInput } from "@/src/hosted/dashboard/dashboardCloudInput";
import {
    type DashboardStationSeries,
    localLiveBuckets,
    localLiveStationSeries,
    localStationSeries,
} from "@/src/hosted/dashboard/dashboardSources";
import {
    DASHBOARD_LIVE_STALE_AFTER_MS,
    DASHBOARD_STALE_AFTER_MS,
    type DashboardConduitRow,
    type DashboardStation,
    defaultDashboardStation,
    parseStoredDashboardStation,
    resolveCloudView,
    resolveThisDeviceView,
} from "@/src/hosted/dashboard/dashboardViewState";
import { useHostedDashboardStatsQueries } from "@/src/hosted/dashboard/hooks";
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
    useInproxyStatus,
} from "@/src/inproxy/hooks";
import { getProxyId } from "@/src/inproxy/utils";
import { useNavigationScrollPadding } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

/** Clock tick: each minute (day labels and buckets roll over), Live every 5 s. */
const DASHBOARD_CLOCK_MS = 60_000;
const DASHBOARD_LIVE_CLOCK_MS = 5_000;

/** Re-evaluates "now" every `intervalMs` while the Dashboard is focused. */
function useDashboardClock(active: boolean, intervalMs: number): number {
    const [nowMs, setNowMs] = React.useState(() => Date.now());
    React.useEffect(() => {
        if (!active) return;
        setNowMs(Date.now());
        const timer = setInterval(() => setNowMs(Date.now()), intervalMs);
        return () => clearInterval(timer);
    }, [active, intervalMs]);
    return nowMs;
}

/** This Device series while Cloud is selected (not computed, never shown). */
const EMPTY_LOCAL_SERIES: DashboardStationSeries = {
    connected: { buckets: [], personal: [], public: [] },
    data: { buckets: [], personal: [], public: [] },
    totalBytes: 0,
    hasHistory: false,
};

interface DashboardPreferences {
    readonly station: DashboardStation;
    readonly window: DashboardWindow;
    readonly metric: DashboardMetric;
}

/** Loads the stored station/window/metric; a stored `5m` restores Live. */
function useDashboardPreferences(thisDeviceSupported: boolean) {
    const [preferences, setPreferences] =
        React.useState<DashboardPreferences | null>(null);
    React.useEffect(() => {
        let cancelled = false;
        const read = (key: string) =>
            AsyncStorage.getItem(key).catch(() => null);
        void Promise.all([
            read(ASYNCSTORAGE_DASHBOARD_STATION_MODE_KEY),
            read(ASYNCSTORAGE_DASHBOARD_RECENT_WINDOW_KEY),
            read(ASYNCSTORAGE_DASHBOARD_STATUS_MODE_KEY),
        ]).then(([station, window, metric]) => {
            if (cancelled) return;
            setPreferences({
                station:
                    parseStoredDashboardStation(station) ??
                    defaultDashboardStation(thisDeviceSupported),
                window: parseDashboardWindow(window) ?? "48h",
                metric: metric === "connected" ? "connected" : "data",
            });
        });
        return () => {
            cancelled = true;
        };
    }, [thisDeviceSupported]);
    const update = React.useCallback((next: Partial<DashboardPreferences>) => {
        setPreferences((current) =>
            current ? { ...current, ...next } : current,
        );
        if (next.station) {
            void AsyncStorage.setItem(
                ASYNCSTORAGE_DASHBOARD_STATION_MODE_KEY,
                next.station,
            );
        }
        if (next.window) {
            void AsyncStorage.setItem(
                ASYNCSTORAGE_DASHBOARD_RECENT_WINDOW_KEY,
                next.window,
            );
        }
        if (next.metric) {
            // Stored IDs predate 2.6: "bytes" is the Data chart.
            void AsyncStorage.setItem(
                ASYNCSTORAGE_DASHBOARD_STATUS_MODE_KEY,
                next.metric === "data" ? "bytes" : "connected",
            );
        }
    }, []);
    return { preferences, update };
}

export default function HostedDashboardScreen() {
    const { skin } = useAppAppearance();
    const { i18n } = useTranslation();
    const router = useRouter();
    const isFocused = useIsFocused();
    const thisDeviceSupported = supportsLocalConduitExperience();
    const { preferences, update } =
        useDashboardPreferences(thisDeviceSupported);
    const window = preferences?.window ?? "48h";
    const live = isDashboardLiveWindow(window);
    const station = preferences?.station ?? "this-device";
    const metric = preferences?.metric ?? "data";
    const cloudSelected = station === "cloud";
    const nowMs = useDashboardClock(
        isFocused,
        live ? DASHBOARD_LIVE_CLOCK_MS : DASHBOARD_CLOCK_MS,
    );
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
    const { statsEnabled, statsSessionQuery, recentQuery, liveQuery } =
        useHostedDashboardStatsQueries({
            enabled: preferences !== null && cloudOwned,
            isFocused,
            polling: cloudSelected,
            window,
        });

    // Refresh on open: focusing the page (or switching to Cloud) refetches
    // the Cloud series and counts.
    const refetchRecent = recentQuery.refetch;
    const refetchLive = liveQuery.refetch;
    const sessionReady = Boolean(statsSessionQuery.data);
    React.useEffect(() => {
        if (!isFocused || !cloudSelected || !statsEnabled || !sessionReady) {
            return;
        }
        void refetchRecent();
        void refetchLive();
    }, [
        cloudSelected,
        isFocused,
        refetchLive,
        refetchRecent,
        sessionReady,
        statsEnabled,
    ]);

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

    const localRunning = localStatus.data === "RUNNING";
    const conduitRows: DashboardConduitRow[] =
        station === "this-device"
            ? [
                  {
                      scope: "personal",
                      id: localProxyId,
                      connected: localRunning ? localPersonalConnected.data : 0,
                  },
                  {
                      scope: "public",
                      id: localProxyId,
                      connected: localRunning ? localCommonConnected.data : 0,
                  },
              ]
            : conduits.flatMap((conduit): DashboardConduitRow[] => {
                  const scope = conduit.traffic_scope;
                  if (scope !== "personal" && scope !== "public") return [];
                  const live = liveQuery.data?.segments[scope];
                  return [
                      {
                          scope,
                          id: conduit.proxy_id,
                          connected: live ? live.connectedUsers : null,
                      },
                  ];
              });

    return (
        <View style={{ flex: 1 }}>
            <LinearGradient
                style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: 0,
                    bottom: 0,
                }}
                start={{ x: 0, y: 1 }}
                end={{ x: 0, y: 0 }}
                colors={skin.screenGradient}
                locations={[0.08, 0.19, 0.33, 0.78]}
            />
            <SafeAreaView includeBottomInset={false}>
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
                            view={view}
                            conduits={conduitRows}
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
                            onRetry={() => {
                                void statsSessionQuery.refetch();
                                void refetchRecent();
                            }}
                        />
                    </ScrollView>
                ) : (
                    <View
                        style={{
                            flex: 1,
                            alignItems: "center",
                            justifyContent: "center",
                        }}
                    >
                        <ActivityIndicator color={skin.home.text} />
                    </View>
                )}
            </SafeAreaView>
        </View>
    );
}
