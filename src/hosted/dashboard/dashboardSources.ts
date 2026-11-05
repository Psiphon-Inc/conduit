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
    DASHBOARD_HOUR_MS,
    DASHBOARD_LIVE_DEFAULT_BUCKET_MS,
    DASHBOARD_LIVE_WINDOW,
    type DashboardBucket,
    type DashboardBucketGrid,
    type DashboardMetric,
    type DashboardSeries,
    type DashboardSourcePoint,
    type LocalCalendar,
    aggregateIntoBuckets,
    aggregationForMetric,
    bucketIndexByOverlap,
    buildDashboardBuckets,
} from "@/src/hosted/dashboard/dashboardChart";
import type { DashboardRecentData } from "@/src/hosted/dashboard/transforms";
import type {
    InproxyActivityByPeriod,
    InproxyActivitySegments,
} from "@/src/inproxy/types";

/**
 * Converts each station's real reports into Dashboard chart series. Only
 * measured intervals become values; padded, missing or schema-fallback
 * intervals stay gaps (`null`) so they never read as zero activity.
 */

export interface DashboardStationSeries {
    readonly connected: DashboardSeries;
    readonly data: DashboardSeries;
    /** Bytes shared in the window (Personal + Public), consistent with the Data series. */
    readonly totalBytes: number;
    /** True when any bucket in the window was measured. */
    readonly hasHistory: boolean;
    /**
     * First bucket the source can cover at all (default 0). Older buckets
     * are outside the source's history horizon (This Device Live: the
     * native 288 s), plotted as gaps but not reported as missing data.
     */
    readonly coverageStartIndex?: number;
}

function buildStationSeries(
    pointsFor: (metric: DashboardMetric) => DashboardSourcePoint[],
    buckets: readonly DashboardBucket[],
    extraBytes: number,
): DashboardStationSeries {
    const connected = aggregateIntoBuckets(
        pointsFor("connected"),
        buckets,
        aggregationForMetric("connected"),
    );
    const data = aggregateIntoBuckets(
        pointsFor("data"),
        buckets,
        aggregationForMetric("data"),
    );
    let totalBytes = extraBytes;
    data.personal.forEach((value) => (totalBytes += value ?? 0));
    data.public.forEach((value) => (totalBytes += value ?? 0));
    const measured = (series: DashboardSeries) =>
        series.personal.some((value) => value !== null) ||
        series.public.some((value) => value !== null);
    return {
        connected,
        data,
        totalBytes,
        hasHistory: measured(connected) || measured(data) || extraBytes > 0,
    };
}

/**
 * Cloud: the hosted recent series for the selected window. Each server
 * bucket is the interval `[ts, ts + bucket_seconds)` (UTC-aligned by the
 * server) and lands on the local bucket it overlaps most; an interval whose
 * best local bucket is outside the window is dropped (see
 * `bucketIndexByOverlap`). So the newest local bucket can be a truthful gap
 * for part of each day/6-hour period in non-UTC zones, edge buckets carry up
 * to |UTC offset| hours of the adjacent server interval, and no bucket
 * receives two server intervals from window-edge effects. Zero-padded buckets
 * (`isPadded`) are gaps. The total is the sum of the plotted Data buckets,
 * plus bytes of buckets the server reported without a Personal/Public split
 * (they cannot be drawn per series, so they are a Data-chart gap).
 */
export function hostedStationSeries(
    recent: DashboardRecentData,
    buckets: DashboardBucketGrid,
): DashboardStationSeries {
    const durationMs = recent.bucketSeconds * 1000;
    let unsplitBytes = 0;
    for (const point of recent.series) {
        if (point.isPadded || point.segmentBytesReported !== false) continue;
        if (
            bucketIndexByOverlap(buckets, Date.parse(point.ts), durationMs) < 0
        ) {
            continue;
        }
        unsplitBytes += point.bytesUp + point.bytesDown;
    }
    return buildStationSeries(
        (metric) =>
            recent.series.map((point) => {
                const timeMs = Date.parse(point.ts);
                if (point.isPadded) {
                    return { timeMs, durationMs, personal: null, public: null };
                }
                if (metric === "connected") {
                    return {
                        timeMs,
                        durationMs,
                        personal: point.personalActiveUsers,
                        public: point.publicActiveUsers,
                    };
                }
                if (point.segmentBytesReported === false) {
                    return { timeMs, durationMs, personal: null, public: null };
                }
                return {
                    timeMs,
                    durationMs,
                    personal: point.personalBytesTransferred,
                    public: point.publicBytesTransferred,
                };
            }),
        buckets,
        unsplitBytes,
    );
}

type NativePeriodKey = "1000ms" | "3600000ms";

const NATIVE_PERIOD_MS: Readonly<Record<NativePeriodKey, number>> = {
    "1000ms": 1000,
    "3600000ms": DASHBOARD_HOUR_MS,
};

function nativePeriod(
    segment: InproxyActivitySegments["total"],
    key: NativePeriodKey,
): InproxyActivityByPeriod | null {
    return segment.dataByPeriod[key] ?? null;
}

function valueAt(values: readonly number[], index: number): number {
    const value = values[index];
    return Number.isFinite(value) ? value : 0;
}

/**
 * Shared native rule for both native series. A period is measured when the
 * station was running in it (the total segment's `running` coverage), or,
 * for periods without coverage (older native data), when it shows the
 * station was live (announcing, connecting, connected or transferring).
 * In a measured period the gauges are the values native held through it
 * and the bytes are 0 when nothing moved, so an idle running station plots
 * as zeros; periods the station was off, and periods outside the native
 * history, are gaps (`null`), never zero. The newest entry is the period
 * containing `anchorMs`. With `fullBucketsOnly`, only
 * window buckets the series covers completely receive points: the oldest
 * bucket the series only partly covers is a gap rather than a partial sum,
 * and samples after the newest bucket are dropped (never piled onto it).
 */
function nativeStationSeries(
    segments: InproxyActivitySegments,
    key: NativePeriodKey,
    anchorMs: number,
    buckets: readonly DashboardBucket[],
    fullBucketsOnly: boolean,
): DashboardStationSeries {
    const total = nativePeriod(segments.total, key);
    const personal = nativePeriod(segments.personal, key);
    const common = nativePeriod(segments.common, key);
    if (!total || !personal || !common || !Number.isFinite(anchorMs)) {
        return buildStationSeries(() => [], buckets, 0);
    }
    const periodMs = NATIVE_PERIOD_MS[key];
    const count = Math.min(
        total.connectedClients.length,
        personal.connectedClients.length,
        common.connectedClients.length,
    );
    const newestStart = anchorMs - (anchorMs % periodMs);
    const oldestStart = newestStart - (count - 1) * periodMs;
    const earliestMs = fullBucketsOnly
        ? (buckets.find((bucket) => bucket.startMs >= oldestStart)?.startMs ??
          Number.POSITIVE_INFINITY)
        : Number.NEGATIVE_INFINITY;
    const latestMs =
        fullBucketsOnly && buckets.length > 0
            ? buckets[buckets.length - 1].endMs
            : Number.POSITIVE_INFINITY;
    const live: boolean[] = [];
    const offset = total.connectedClients.length - count;
    const running = total.running ?? [];
    for (let index = 0; index < count; index++) {
        const source = index + offset;
        live.push(
            valueAt(running, source) > 0 ||
                valueAt(total.announcingWorkers, source) > 0 ||
                valueAt(total.connectingClients, source) > 0 ||
                valueAt(total.connectedClients, source) > 0 ||
                valueAt(total.bytesUp, source) > 0 ||
                valueAt(total.bytesDown, source) > 0,
        );
    }
    const at = (period: InproxyActivityByPeriod, index: number) =>
        index + period.connectedClients.length - count;
    const series = buildStationSeries(
        (metric) =>
            live.flatMap((isLive, index): DashboardSourcePoint[] => {
                const timeMs = oldestStart + index * periodMs;
                if (timeMs < earliestMs || timeMs >= latestMs) return [];
                if (!isLive) {
                    return [{ timeMs, personal: null, public: null }];
                }
                const p = at(personal, index);
                const c = at(common, index);
                return [
                    metric === "connected"
                        ? {
                              timeMs,
                              personal: valueAt(personal.connectedClients, p),
                              public: valueAt(common.connectedClients, c),
                          }
                        : {
                              timeMs,
                              personal:
                                  valueAt(personal.bytesUp, p) +
                                  valueAt(personal.bytesDown, p),
                              public:
                                  valueAt(common.bytesUp, c) +
                                  valueAt(common.bytesDown, c),
                          },
                ];
            }),
        buckets,
        0,
    );
    if (!fullBucketsOnly) return series;
    const firstCovered = buckets.findIndex(
        (bucket) => bucket.startMs === earliestMs,
    );
    return {
        ...series,
        coverageStartIndex: firstCovered < 0 ? buckets.length : firstCovered,
    };
}

/**
 * This Device: the native service's hourly series (epoch-hour aligned,
 * newest entry = the hour containing `anchorMs`). Hours are measured when
 * the station was running in them (see `nativeStationSeries`). Connected
 * is the native per-hour peak; Data is bytes up + down.
 */
export function localStationSeries(
    segments: InproxyActivitySegments,
    anchorMs: number,
    buckets: readonly DashboardBucket[],
): DashboardStationSeries {
    return nativeStationSeries(segments, "3600000ms", anchorMs, buckets, false);
}

/**
 * This Device Live grid: the 10-second Live buckets ending with the newest
 * bucket the native series covers completely (its newest entry is the
 * second containing `anchorMs`). The chart therefore lags real time by at
 * most 10 s instead of ending in a partly filled bucket that would read as
 * a sudden drop.
 *
 * `anchorMs` is the segments query's `dataUpdatedAt`. Until the first
 * native snapshot arrives that query holds its `initialData` (zeroed
 * segments), so `dataUpdatedAt` is the cache creation time, not a snapshot
 * time; harmless here because zeroed segments have no live seconds and plot
 * nothing (the station is not RUNNING yet, or shows the off/no-data state).
 */
export function localLiveBuckets(
    anchorMs: number,
    calendar: LocalCalendar,
): DashboardBucketGrid {
    const bucketMs = DASHBOARD_LIVE_DEFAULT_BUCKET_MS;
    const coveredEndMs = Math.floor(anchorMs / 1000) * 1000 + 1000;
    const lastCompleteEndMs = Math.floor(coveredEndMs / bucketMs) * bucketMs;
    return buildDashboardBuckets(
        DASHBOARD_LIVE_WINDOW,
        lastCompleteEndMs - 1,
        calendar,
    );
}

/**
 * This Device, Live: the native service's one-second series
 * (`dataByPeriod["1000ms"]`, 288 entries ≈ the last 4 min 48 s; newest =
 * the second containing `anchorMs`, the snapshot's receipt time).
 * Tunnel-core reports activity only when something changes or bytes move;
 * the native service holds the last gauges and counts each running second
 * on a one-second tick, so every second the station ran is measured, idle
 * ones as zeros. Connected is the per-second peak (native keeps `max`),
 * Data the per-second byte delta. Seconds the station was off are gaps;
 * Live buckets the 288 seconds only partly cover are gaps too, so every
 * plotted bucket is a full sum/peak of the native series (use
 * `localLiveBuckets`).
 */
export function localLiveStationSeries(
    segments: InproxyActivitySegments,
    anchorMs: number,
    buckets: readonly DashboardBucket[],
): DashboardStationSeries {
    return nativeStationSeries(segments, "1000ms", anchorMs, buckets, true);
}
