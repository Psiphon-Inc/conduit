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
    type DashboardMetric,
    type DashboardWindow,
    buildDashboardBuckets,
    createLocalCalendar,
    parseDashboardWindow,
} from "@/src/hosted/dashboard/dashboardChart";
import {
    hostedStationSeries,
    localStationSeries,
} from "@/src/hosted/dashboard/dashboardSources";
import {
    type CloudInput,
    type CloudStatsInput,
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

/** Re-evaluates "now" each minute so day labels and buckets roll over. */
function useMinuteClock(active: boolean): number {
    const [nowMs, setNowMs] = React.useState(() => Date.now());
    React.useEffect(() => {
        if (!active) return;
        setNowMs(Date.now());
        const timer = setInterval(() => setNowMs(Date.now()), 60_000);
        return () => clearInterval(timer);
    }, [active]);
    return nowMs;
}

interface DashboardPreferences {
    readonly station: DashboardStation;
    readonly window: DashboardWindow;
    readonly metric: DashboardMetric;
}

/** Loads the stored station/window/metric; legacy `5m` falls back to 48h. */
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
    const nowMs = useMinuteClock(isFocused);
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
    const localSeries = React.useMemo(
        () =>
            localStationSeries(
                localSegments.data,
                localSegments.dataUpdatedAt || nowMs,
                buckets,
            ),
        [buckets, localSegments.data, localSegments.dataUpdatedAt, nowMs],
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
            window,
        });

    // Refresh on open: every focus refetches the Cloud series and counts.
    const refetchRecent = recentQuery.refetch;
    const refetchLive = liveQuery.refetch;
    const sessionReady = Boolean(statsSessionQuery.data);
    React.useEffect(() => {
        if (!isFocused || !statsEnabled || !sessionReady) return;
        void refetchRecent();
        void refetchLive();
    }, [isFocused, refetchLive, refetchRecent, sessionReady, statsEnabled]);

    const recentForWindow =
        recentQuery.data &&
        !recentQuery.isPlaceholderData &&
        recentQuery.data.window === window
            ? recentQuery.data
            : null;
    const cloudSeries = React.useMemo(
        () =>
            recentForWindow
                ? hostedStationSeries(recentForWindow, buckets)
                : null,
        [buckets, recentForWindow],
    );
    const cloudStats: CloudStatsInput = !statsEnabled
        ? cloudProvisioning
            ? { kind: "loading" }
            : { kind: "no-targets" }
        : statsSessionQuery.isSuccess && statsSessionQuery.data === null
          ? { kind: "no-targets" }
          : cloudSeries && recentForWindow
            ? recentQuery.isError
                ? {
                      kind: "error",
                      series: cloudSeries,
                      generatedAtMs: Date.parse(recentForWindow.generatedAt),
                  }
                : {
                      kind: "ready",
                      series: cloudSeries,
                      generatedAtMs: Date.parse(recentForWindow.generatedAt),
                      fetching: recentQuery.isFetching,
                  }
            : statsSessionQuery.error || recentQuery.error
              ? { kind: "error", series: null, generatedAtMs: null }
              : { kind: "loading" };
    const cloud: CloudInput = !initialSessionResolved
        ? { kind: "resolving" }
        : cloudOwned
          ? { kind: "owned", running: cloudRunning, stats: cloudStats }
          : cloudProvisioning
            ? { kind: "owned", running: false, stats: { kind: "loading" } }
            : !hasHostedSession && lastAuthProvider != null
              ? { kind: "signed-out" }
              : { kind: "none" };

    const station = preferences?.station ?? "this-device";
    const metric = preferences?.metric ?? "data";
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
            : resolveCloudView(cloud, nowMs);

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
