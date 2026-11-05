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
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { type AppSkinId } from "@/src/appearance/appSkins";
import { DashboardContent } from "@/src/components/dashboard/DashboardContent";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import type { RecentWindow } from "@/src/hosted/contracts";
import {
    DASHBOARD_HOUR_MS,
    DASHBOARD_WINDOWS,
    type DashboardMetric,
    type DashboardWindow,
    buildDashboardBuckets,
    createLocalCalendar,
    isDashboardLiveWindow,
    parseDashboardWindow,
} from "@/src/hosted/dashboard/dashboardChart";
import {
    buildDashboardConduitRows,
    conduitRowsWaiting,
    liveDataByProxyId,
    skeletonConduitRowKinds,
} from "@/src/hosted/dashboard/dashboardConduitRows";
import { DASHBOARD_SKELETON_TIMEOUT_MS } from "@/src/hosted/dashboard/dashboardLoadState";
import {
    dashboardRegionalWindow,
    selectDashboardRegionalRows,
} from "@/src/hosted/dashboard/dashboardRegionalRows";
import {
    type DashboardStationSeries,
    hostedStationSeries,
    localLiveBuckets,
    localLiveStationSeries,
    localStationSeries,
} from "@/src/hosted/dashboard/dashboardSources";
import {
    type CloudInput,
    DASHBOARD_LIVE_STALE_AFTER_MS,
    type DashboardStation,
    parseStoredDashboardStation,
    resolveCloudView,
    resolveThisDeviceView,
} from "@/src/hosted/dashboard/dashboardViewState";
import {
    toDashboardLiveData,
    toDashboardRecentData,
} from "@/src/hosted/dashboard/transforms";
import { useConduitRowsSkeleton } from "@/src/hosted/dashboard/useConduitRowsSkeleton";
import { useDashboardLoad } from "@/src/hosted/dashboard/useDashboardLoad";
import { useDashboardRegional } from "@/src/hosted/dashboard/useDashboardRegional";
import {
    DASHBOARD_HEAVY_CONTENT_FALLBACK_MS,
    useInteractionGate,
} from "@/src/hosted/dashboard/useInteractionGate";
import type {
    InproxyActivityByPeriod,
    InproxyRegionalBreakdownByWindow,
} from "@/src/inproxy/types";
import { getZeroedInproxyActivityStats } from "@/src/inproxy/utils";

/** Lab route id: `/orb-lab?scenario=dashboard-states`. */
export const DASHBOARD_STATES_SCENARIO_ID = "dashboard-states";

/**
 * Visual-lab Dashboard state matrix. Renders the real Dashboard content and
 * pure data pipeline against deterministic fixture reports (web has no local
 * station and the lab has no Cloud credentials). Fixture numbers are lab-only.
 *
 * Query parameters: `dashStation=this-device|cloud`,
 * `dashWindow=5m|48h|7d|30d` (`5m` is Live),
 * `dashMetric=connected|data`,
 * `dashDevice=live|partial|gaps|idle|off|off-history|no-data|unsupported|loading`
 * (`idle`: running throughout, with clients only now and then, as an idle
 * station reports it: zeros plus the native running coverage),
 * `dashCloud=live|partial|gaps|no-data|none|signed-out|loading|error|stale`,
 * `dashRows=live|unknown|shared-scope|per-proxy` (YOUR CONDUITS: `unknown` =
 * This Device ID not yet known, no Cloud live response yet; see
 * `labCloudConduits` for the Cloud attribution fixtures),
 * `dashNow=YYYY-MM-DDTHH` (local wall clock), `dashTz=<IANA zone>`,
 * `dashLocale=<BCP 47>`, `dashRegions=on` (the “Who are you helping?” map
 * with the synthetic regions of `labLocalRegions` / `labCloudRegions`;
 * absent = no regional rows, the map is hidden).
 *
 * Loading: `dashDevice=loading` / `dashCloud=loading` show the
 * skeleton until the verifier calls `window.__dashboardLabResolve()`, which
 * turns them into the `live` fixture (skeleton → content). With
 * `dashWindowLoad=manual`, every Cloud window switch stays loading until
 * resolved (the dimmed previous-window chart). `dashSkeletonTimeout=<ms>`
 * shortens the 10 s skeleton timeout.
 *
 * `dashDevice=off-history` is a NON-PRODUCT fixture: the inproxy context
 * zeroes activity segments whenever the station is not RUNNING, so the app
 * always shows the designed off state. It only exercises that view-state branch.
 */
export function DashboardStatesLab({
    skinId,
    ready,
}: {
    readonly skinId: AppSkinId;
    readonly ready: boolean;
}) {
    return (
        <div
            data-visualready={ready ? "true" : "false"}
            style={{ minHeight: "100vh", display: "flex" }}
        >
            <AppSkinPreview skinId={skinId}>
                <DashboardStatesPreview />
            </AppSkinPreview>
        </div>
    );
}

interface LabParams {
    readonly station: DashboardStation;
    readonly window: DashboardWindow;
    readonly metric: DashboardMetric;
    readonly device: string;
    readonly cloud: string;
    readonly rows: string;
    readonly now: string;
    readonly timeZone: string;
    readonly locale: string | null;
    readonly manualWindowLoad: boolean;
    readonly skeletonTimeoutMs: number;
    readonly regions: boolean;
}

function readParams(): LabParams {
    const search =
        typeof window === "undefined"
            ? new URLSearchParams()
            : new URLSearchParams(window.location.search);
    return {
        station:
            parseStoredDashboardStation(search.get("dashStation")) ??
            "this-device",
        window: parseDashboardWindow(search.get("dashWindow")) ?? "30d",
        metric: search.get("dashMetric") === "connected" ? "connected" : "data",
        device: search.get("dashDevice") ?? "live",
        cloud: search.get("dashCloud") ?? "live",
        rows: search.get("dashRows") ?? "live",
        now: search.get("dashNow") ?? "2026-10-26T09",
        timeZone: search.get("dashTz") ?? "America/Toronto",
        locale: search.get("dashLocale"),
        manualWindowLoad: search.get("dashWindowLoad") === "manual",
        skeletonTimeoutMs:
            Number(search.get("dashSkeletonTimeout")) ||
            DASHBOARD_SKELETON_TIMEOUT_MS,
        regions: search.get("dashRegions") === "on",
    };
}

const LAB_PROXY_IDS = {
    local: "LABD3V1CE0000000000000000000000000000000000",
    personal: "OBGEfixture00000000000000000000000000000000",
    public: "TTAZfixture00000000000000000000000000000000",
    extra: "Q7NXfixture00000000000000000000000000000000",
};

/**
 * Cloud conduits per `dashRows` fixture (rows show no names, so the fixture
 * carries none):
 * - `live` / `unknown`: one purchase — a Personal and a Public conduit
 *   (account attribution: each row is its scope's sum).
 * - `shared-scope`: a Personal and two Public conduits (the two Public rows
 *   cannot be told apart: “–”, unavailable).
 * - `per-proxy`: the Personal conduit's ID is also active as Public (HCB
 *   answers per proxy), plus a Public conduit without its own response.
 */
function labCloudConduits(rows: string) {
    const conduit = (proxyId: string, scope: "personal" | "public") => ({
        conduit_id: `lab-${scope}-${proxyId.slice(0, 4)}`,
        proxy_id: proxyId,
        traffic_scope: scope,
        status: "active" as const,
    });
    const purchase = [
        conduit(LAB_PROXY_IDS.personal, "personal"),
        conduit(LAB_PROXY_IDS.public, "public"),
    ];
    if (rows === "shared-scope")
        return [...purchase, conduit(LAB_PROXY_IDS.extra, "public")];
    if (rows === "per-proxy")
        return [
            conduit(LAB_PROXY_IDS.personal, "personal"),
            conduit(LAB_PROXY_IDS.personal, "public"),
            conduit(LAB_PROXY_IDS.public, "public"),
        ];
    return purchase;
}

function labLive(
    proxyId: string,
    personal: number,
    publicUsers: number,
    nowMs: number,
) {
    return toDashboardLiveData({
        generated_at: new Date(nowMs).toISOString(),
        proxy_id: proxyId,
        announcing: 0,
        segments: Object.fromEntries(
            (
                [
                    ["personal", personal],
                    ["public", publicUsers],
                    ["total", personal + publicUsers],
                ] as const
            ).map(([segment, users]) => [
                segment,
                {
                    connected_users: users,
                    connecting_users: 0,
                    bytes_up_total: 0,
                    bytes_down_total: 0,
                },
            ]),
        ),
        personal_region_activity: [],
        public_region_activity: [],
    });
}

/**
 * The selected target's live response: account-wide sums per scope
 * (Personal 35, Public 52); `unknown` = not arrived yet. In `per-proxy` it
 * is the selected (Personal) ID's own response.
 */
function labCloudAccountLive(rows: string, nowMs: number) {
    if (rows === "unknown") return null;
    return rows === "per-proxy"
        ? labLive(LAB_PROXY_IDS.personal, 30, 5, nowMs)
        : labLive(LAB_PROXY_IDS.personal, 35, 52, nowMs);
}

/** Per-ID responses (`per-proxy` only): the Public ID has none (“–”). */
function labCloudLiveById(rows: string, nowMs: number) {
    return rows === "per-proxy"
        ? liveDataByProxyId([labLive(LAB_PROXY_IDS.personal, 30, 5, nowMs)])
        : liveDataByProxyId([]);
}

/**
 * Regional fixture. Presentation-only: the region codes are a handful of
 * large, easy-to-see shapes picked only so the map has something to draw,
 * with invented amounts. They say nothing about where Conduit is used or
 * by whom; the real breakdown comes from each station's own data. `XZ` is
 * a user-assigned code the map cannot place (left out of the map and the
 * list). Each window and station has its own amounts, so a check can tell
 * which breakdown is shown.
 */
const LAB_REGION_WINDOW_SCALE: Record<RecentWindow, number> = {
    "5m": 0,
    "48h": 1,
    "7d": 4,
    "30d": 15,
};

function labLocalRegions(): InproxyRegionalBreakdownByWindow {
    const region = (code: string, bytes: number) => ({
        region: code,
        connectingClients: 0,
        connectedClients: 1,
        bytesUp: Math.round(bytes / 3),
        bytesDown: bytes - Math.round(bytes / 3),
    });
    const window = (scale: number) => ({
        personal: [region("IS", 2_400_000 * scale), region("CA", 900_000)],
        common: [
            region("CA", 31_000_000 * scale),
            region("AU", 7_500_000 * scale),
            region("XZ", 5_000_000 * scale),
        ],
    });
    return {
        "48h": window(LAB_REGION_WINDOW_SCALE["48h"]),
        "7d": window(LAB_REGION_WINDOW_SCALE["7d"]),
        "30d": window(LAB_REGION_WINDOW_SCALE["30d"]),
    };
}

/** The hosted recent response's regional fields for `window`. */
function labCloudRegions(window: RecentWindow, nowMs: number) {
    const scale = LAB_REGION_WINDOW_SCALE[window];
    const region = (code: string, bytes: number) => ({
        region: code,
        connected_users: 1,
        connecting_users: 0,
        bytes_up_total: Math.round(bytes / 2),
        bytes_down_total: bytes - Math.round(bytes / 2),
    });
    return toDashboardRecentData({
        window,
        bucket_seconds: LAB_CLOUD_BUCKET_SECONDS[window],
        generated_at: new Date(nowMs).toISOString(),
        proxy_id: LAB_PROXY_IDS.personal,
        series: [],
        personal_region_activity: [
            region("GL", 64_000_000 * scale),
            region("NZ", 3_200_000 * scale),
        ],
        public_region_activity: [
            region("GL", 6_000_000 * scale),
            region("AU", 18_000_000 * scale),
            region("XZ", 9_000_000 * scale),
        ],
    });
}

const LAB_CLOUD_BUCKET_SECONDS: Record<DashboardWindow, number> = {
    "5m": 60,
    "48h": 3600,
    "7d": 6 * 3600,
    "30d": 86_400,
};

const LAB_WINDOW_SECONDS: Record<DashboardWindow, number> = {
    "5m": 300,
    "48h": 48 * 3600,
    "7d": 7 * 86_400,
    "30d": 30 * 86_400,
};

/** Smooth, deterministic fixture wave (no randomness between captures). */
function wave(index: number, base: number, amplitude: number): number {
    return Math.max(
        0,
        Math.round(
            base +
                amplitude * Math.sin(index / 9) +
                (amplitude / 3) * Math.sin(index / 2.3),
        ),
    );
}

/**
 * Live fixture: the native one-second series (288 s). `gaps`: measured
 * 0–99 s and 201+ s ago plus one lone 10 s bucket (141–150 s ago); the
 * oldest Live bucket is always a gap (only partly covered by 288 s).
 */
function labLocalLiveSeries(
    mode: string,
    nowMs: number,
    buckets: ReturnType<typeof buildDashboardBuckets>,
): DashboardStationSeries {
    const segments = getZeroedInproxyActivityStats().segments;
    const total = segments.total.dataByPeriod["1000ms"];
    const personal = segments.personal.dataByPeriod["1000ms"];
    const common = segments.common.dataByPeriod["1000ms"];
    const n = total.numBuckets;
    if (mode === "idle") {
        labIdle(segments, "1000ms", 1, (secondsAgo) => secondsAgo % 60 < 4);
        return localLiveStationSeries(segments, nowMs, buckets);
    }
    for (let index = 0; index < n; index++) {
        const secondsAgo = n - 1 - index;
        const live =
            mode === "live" || mode === "off-history"
                ? true
                : mode === "partial"
                  ? secondsAgo < 100
                  : mode === "gaps"
                    ? secondsAgo < 100 ||
                      secondsAgo > 200 ||
                      (secondsAgo > 140 && secondsAgo <= 150)
                    : false;
        if (!live) continue;
        total.announcingWorkers[index] = 1;
        personal.connectedClients[index] = wave(index / 6, 3, 2);
        common.connectedClients[index] = wave(index / 6 + 7, 14, 8);
        personal.bytesUp[index] = wave(index / 4, 9_000, 6_000);
        personal.bytesDown[index] = wave(index / 4, 30_000, 15_000);
        common.bytesUp[index] = wave(index / 4 + 4, 14_000, 8_000);
        common.bytesDown[index] = wave(index / 4 + 4, 45_000, 20_000);
    }
    return localLiveStationSeries(segments, nowMs, buckets);
}

/**
 * `idle`: the station ran for the whole native history (`running`
 * coverage) but had clients and traffic only in `active` periods; every
 * other period is all zeros, as tunnel-core reports an idle station.
 */
function labIdle(
    segments: ReturnType<typeof getZeroedInproxyActivityStats>["segments"],
    period: "1000ms" | "3600000ms",
    secondsPerPeriod: number,
    active: (ago: number) => boolean,
) {
    const total: InproxyActivityByPeriod = segments.total.dataByPeriod[period]!;
    const common = segments.common.dataByPeriod[period]!;
    const n = total.numBuckets;
    total.running = new Array(n).fill(secondsPerPeriod);
    for (let index = 0; index < n; index++) {
        if (!active(n - 1 - index)) continue;
        total.announcingWorkers[index] = 1;
        common.connectedClients[index] = 1;
        common.bytesUp[index] = 30_000 * secondsPerPeriod;
        common.bytesDown[index] = 90_000 * secondsPerPeriod;
    }
}

function labLocalSeries(
    mode: string,
    window: DashboardWindow,
    nowMs: number,
    buckets: ReturnType<typeof buildDashboardBuckets>,
): DashboardStationSeries {
    if (isDashboardLiveWindow(window)) {
        return labLocalLiveSeries(mode, nowMs, buckets);
    }
    const segments = getZeroedInproxyActivityStats().segments;
    const total = segments.total.dataByPeriod["3600000ms"]!;
    const personal = segments.personal.dataByPeriod["3600000ms"]!;
    const common = segments.common.dataByPeriod["3600000ms"]!;
    const n = total.numBuckets;
    if (mode === "idle") {
        labIdle(segments, "3600000ms", 3600, (hoursAgo) => hoursAgo % 9 === 0);
        return localStationSeries(segments, nowMs, buckets);
    }
    for (let index = 0; index < n; index++) {
        const hoursAgo = n - 1 - index;
        // `gaps`: measured now…29h ago and before 61h ago, plus one lone hour
        // (45h ago) isolated by gaps on both sides.
        const live =
            mode === "live" || mode === "off-history"
                ? true
                : mode === "partial"
                  ? hoursAgo < 40
                  : mode === "gaps"
                    ? hoursAgo < 30 || hoursAgo > 60 || hoursAgo === 45
                    : false;
        if (!live) continue;
        total.announcingWorkers[index] = 1;
        personal.connectedClients[index] = wave(index, 3, 2);
        common.connectedClients[index] = wave(index + 7, 14, 8);
        personal.bytesUp[index] = wave(index, 1_400_000, 900_000);
        personal.bytesDown[index] = wave(index, 4_200_000, 2_000_000);
        common.bytesUp[index] = wave(index + 4, 2_100_000, 1_200_000);
        common.bytesDown[index] = wave(index + 4, 6_500_000, 3_000_000);
    }
    return localStationSeries(segments, nowMs, buckets);
}

function labCloudSeries(
    mode: string,
    window: DashboardWindow,
    nowMs: number,
    buckets: ReturnType<typeof buildDashboardBuckets>,
): DashboardStationSeries {
    // Live: the hosted 5m window with 60 s buckets (5 points).
    const bucketSeconds = LAB_CLOUD_BUCKET_SECONDS[window];
    const count = Math.round(
        (isDashboardLiveWindow(window) ? 300 : LAB_WINDOW_SECONDS[window]) /
            bucketSeconds,
    );
    const bucketMs = bucketSeconds * 1000;
    const newest = nowMs - (nowMs % bucketMs);
    const series = [];
    for (let i = 0; i < count; i++) {
        const fromNewest = count - 1 - i;
        const measured =
            mode === "no-data"
                ? false
                : mode === "partial"
                  ? fromNewest < Math.ceil(count / 3)
                  : mode === "gaps"
                    ? fromNewest !== 4 &&
                      fromNewest !== 5 &&
                      fromNewest !== 7 &&
                      fromNewest !== 8
                    : true;
        if (!measured) continue;
        const scale = isDashboardLiveWindow(window)
            ? 1 / 120
            : bucketSeconds / 3600;
        series.push({
            ts: new Date(newest - fromNewest * bucketMs).toISOString(),
            personal_active_users: wave(i, 30, 9),
            public_active_users: wave(i + 5, 48, 14),
            personal_connecting_users: 0,
            public_connecting_users: 0,
            personal_bytes_transferred: Math.round(
                wave(i, 5_500_000, 2_500_000) * scale,
            ),
            public_bytes_transferred: Math.round(
                wave(i + 3, 4_000_000, 2_000_000) * scale,
            ),
            bytes_up: 0,
            bytes_down: 0,
        });
    }
    const recent = toDashboardRecentData({
        window,
        bucket_seconds: bucketSeconds,
        generated_at: new Date(nowMs).toISOString(),
        proxy_id: LAB_PROXY_IDS.personal,
        series,
    });
    return hostedStationSeries(recent, buckets);
}

export function DashboardStatesPreview() {
    const { i18n } = useTranslation();
    const params = React.useMemo(readParams, []);
    const [station, setStation] = React.useState(params.station);
    const [window, setWindow] = React.useState(params.window);
    const [metric, setMetric] = React.useState(params.metric);
    const [lastAction, setLastAction] = React.useState("none");
    // Loading-skeleton fixtures: resolved by `window.__dashboardLabResolve()`.
    const [deviceLoaded, setDeviceLoaded] = React.useState(
        params.device !== "loading",
    );
    const [cloudLoadedWindows, setCloudLoadedWindows] = React.useState<
        readonly DashboardWindow[]
    >(() =>
        params.cloud === "loading"
            ? []
            : params.manualWindowLoad
              ? [params.window]
              : DASHBOARD_WINDOWS,
    );
    const windowRef = React.useRef(window);
    windowRef.current = window;
    React.useEffect(() => {
        const host = globalThis as { __dashboardLabResolve?: () => void };
        host.__dashboardLabResolve = () => {
            setDeviceLoaded(true);
            setCloudLoadedWindows((loaded) => [...loaded, windowRef.current]);
        };
        return () => {
            delete host.__dashboardLabResolve;
        };
    }, []);
    const deviceMode = params.device === "loading" ? "live" : params.device;
    const cloudMode = params.cloud === "loading" ? "live" : params.cloud;
    const cloudLoading = !cloudLoadedWindows.includes(window);
    const calendar = React.useMemo(
        () => createLocalCalendar(params.timeZone),
        [params.timeZone],
    );
    const nowMs = React.useMemo(() => {
        const [date, hour = "9"] = params.now.split("T");
        const [y, m, d] = date.split("-").map(Number);
        return calendar.instant(y, m, d, Number(hour)) + 28 * 60_000;
    }, [calendar, params.now]);
    const buckets = React.useMemo(
        () => buildDashboardBuckets(window, nowMs, calendar),
        [calendar, nowMs, window],
    );

    // Live Cloud uses the server's bucket size, as the route does.
    const cloudBuckets = React.useMemo(
        () =>
            isDashboardLiveWindow(window)
                ? buildDashboardBuckets(window, nowMs, calendar, {
                      liveBucketMs: LAB_CLOUD_BUCKET_SECONDS[window] * 1000,
                  })
                : buckets,
        [buckets, calendar, nowMs, window],
    );

    // Live This Device uses the route's complete-bucket grid.
    const deviceBuckets = React.useMemo(
        () =>
            isDashboardLiveWindow(window)
                ? localLiveBuckets(nowMs, calendar)
                : buckets,
        [buckets, calendar, nowMs, window],
    );
    const deviceSeries = React.useMemo(
        () => labLocalSeries(deviceMode, window, nowMs, deviceBuckets),
        [deviceBuckets, deviceMode, nowMs, window],
    );
    const cloudSeries = React.useMemo(
        () => labCloudSeries(cloudMode, window, nowMs, cloudBuckets),
        [cloudBuckets, cloudMode, nowMs, window],
    );

    const deviceRunning = [
        "live",
        "partial",
        "gaps",
        "idle",
        "no-data",
    ].includes(deviceMode);
    const cloud: CloudInput =
        cloudMode === "none"
            ? { kind: "none" }
            : cloudMode === "signed-out"
              ? { kind: "signed-out" }
              : {
                    kind: "owned",
                    running: true,
                    stats: cloudLoading
                        ? { kind: "loading" }
                        : cloudMode === "error"
                          ? {
                                kind: "error",
                                series: null,
                                generatedAtMs: null,
                            }
                          : {
                                kind: "ready",
                                series: cloudSeries,
                                generatedAtMs:
                                    params.cloud === "stale"
                                        ? nowMs - 2 * DASHBOARD_HOUR_MS
                                        : nowMs,
                                receivedAtMs:
                                    params.cloud === "stale"
                                        ? nowMs - 2 * DASHBOARD_HOUR_MS
                                        : nowMs,
                                fetching: false,
                            },
                };
    const view =
        station === "this-device"
            ? resolveThisDeviceView(
                  params.device === "unsupported"
                      ? { kind: "unsupported" }
                      : {
                            kind: "supported",
                            status: !deviceLoaded
                                ? "UNKNOWN"
                                : deviceRunning
                                  ? "RUNNING"
                                  : "STOPPED",
                            series: deviceSeries,
                            updatedAtMs: deviceRunning ? nowMs : null,
                        },
              )
            : resolveCloudView(
                  cloud,
                  nowMs,
                  isDashboardLiveWindow(window)
                      ? DASHBOARD_LIVE_STALE_AFTER_MS
                      : undefined,
              );
    // YOUR CONDUITS through the route's row builders: one row per ID.
    // YOUR CONDUITS through the route's builders: every conduit whatever
    // the selector — LOCAL unless this "device"
    // is unsupported, CLOUD unless there is no Cloud / signed out. Cloud
    // live counts arrive with the first Cloud load (`dashCloud=loading`).
    const hasLocal = deviceMode !== "unsupported";
    const cloudListed = cloudMode !== "none" && cloudMode !== "signed-out";
    const cloudLiveArrived =
        params.cloud !== "loading" || cloudLoadedWindows.length > 0;
    const conduits = React.useMemo(
        () =>
            buildDashboardConduitRows({
                local: hasLocal
                    ? {
                          id:
                              params.rows === "unknown"
                                  ? null
                                  : LAB_PROXY_IDS.local,
                          running: deviceRunning,
                          personalConnected: 4,
                          publicConnected: 18,
                      }
                    : null,
                cloud: cloudListed
                    ? {
                          conduits: labCloudConduits(params.rows),
                          accountLive: cloudLiveArrived
                              ? labCloudAccountLive(params.rows, nowMs)
                              : null,
                          liveByProxyId: cloudLiveArrived
                              ? labCloudLiveById(params.rows, nowMs)
                              : new Map(),
                      }
                    : null,
            }),
        [
            cloudListed,
            cloudLiveArrived,
            deviceRunning,
            hasLocal,
            nowMs,
            params.rows,
        ],
    );
    const conduitsSkeleton = useConduitRowsSkeleton(
        conduitRowsWaiting({
            rows: conduits,
            localStatusKnown: deviceLoaded,
            cloudResolving: false,
            cloudLiveExpected: true,
        }),
        params.skeletonTimeoutMs,
    );
    // The map, as the route builds it: rows only once the heavy content
    // gate opens; Live shows the 48h breakdown (Cloud: its own 48h
    // response).
    const heavyContentReady = useInteractionGate(
        true,
        DASHBOARD_HEAVY_CONTENT_FALLBACK_MS,
    );
    const regionalWindow = dashboardRegionalWindow(window);
    // Cloud's breakdown arrives with the window's Cloud load (manual
    // window loads: pending until resolved, the previous map kept dimmed).
    const regionalRows = React.useMemo(
        () =>
            params.regions && heavyContentReady
                ? selectDashboardRegionalRows({
                      station,
                      window,
                      thisDeviceSupported: params.device !== "unsupported",
                      localBreakdown: labLocalRegions(),
                      cloudRecent: cloudLoading
                          ? null
                          : labCloudRegions(regionalWindow, nowMs),
                  })
                : null,
        [
            cloudLoading,
            heavyContentReady,
            nowMs,
            params.device,
            params.regions,
            regionalWindow,
            station,
            window,
        ],
    );
    const regional = useDashboardRegional({
        station,
        window: regionalWindow,
        rows: regionalRows,
        pending: station === "cloud" && cloudLoading,
    });
    const onRetry = React.useCallback(() => setLastAction("retry"), []);
    const load = useDashboardLoad({
        station,
        window,
        view,
        fetching: false,
        onRetry,
        timeoutMs: params.skeletonTimeoutMs,
    });

    return (
        <View testID="dashboard-lab" style={{ flex: 1, minHeight: "100%" }}>
            <ScreenGradient />
            <ScrollView
                contentContainerStyle={{
                    paddingTop: 8,
                    paddingBottom: 96,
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
                    conduits={conduits}
                    regional={regional}
                    conduitsSkeleton={
                        conduitsSkeleton
                            ? skeletonConduitRowKinds({
                                  hasLocal,
                                  cloudConduitIds: cloudListed
                                      ? labCloudConduits(params.rows).map(
                                            (conduit) => conduit.proxy_id,
                                        )
                                      : [],
                              })
                            : null
                    }
                    nowMs={nowMs}
                    calendar={calendar}
                    locale={params.locale ?? i18n.language}
                    onStationChange={setStation}
                    onWindowChange={setWindow}
                    onMetricChange={setMetric}
                    onGoHome={() => setLastAction("go-home")}
                    onSetUpCloud={() => setLastAction("set-up-cloud")}
                    onSignIn={() => setLastAction("sign-in")}
                    onRetry={load.retry}
                />
            </ScrollView>
            <View
                testID="dashboard-lab-action"
                accessibilityLabel={lastAction}
                style={{ position: "absolute", width: 1, height: 1 }}
            />
        </View>
    );
}
