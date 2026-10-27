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
    type DashboardBucket,
    type DashboardBucketGrid,
    type DashboardMetric,
    type DashboardSeries,
    type DashboardSourcePoint,
    aggregateIntoBuckets,
    aggregationForMetric,
    bucketIndexByOverlap,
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

function hourlyPeriod(
    segment: InproxyActivitySegments["total"],
): InproxyActivityByPeriod | null {
    return segment.dataByPeriod["3600000ms"] ?? null;
}

function valueAt(values: readonly number[], index: number): number {
    const value = values[index];
    return Number.isFinite(value) ? value : 0;
}

/**
 * This Device: the native service's hourly series (epoch-hour aligned,
 * newest entry = the hour containing `anchorMs`). The native snapshot fills
 * hours without a bucket with zeros, so an hour counts as measured only when
 * the total segment shows the station was live in it (announcing, connecting,
 * connected or transferring); other hours are gaps, not zero. Connected is
 * the native per-hour peak; Data is bytes up + down.
 */
export function localStationSeries(
    segments: InproxyActivitySegments,
    anchorMs: number,
    buckets: readonly DashboardBucket[],
): DashboardStationSeries {
    const total = hourlyPeriod(segments.total);
    const personal = hourlyPeriod(segments.personal);
    const common = hourlyPeriod(segments.common);
    if (!total || !personal || !common || !Number.isFinite(anchorMs)) {
        return buildStationSeries(() => [], buckets, 0);
    }
    const count = Math.min(
        total.connectedClients.length,
        personal.connectedClients.length,
        common.connectedClients.length,
    );
    const newestHourStart = anchorMs - (anchorMs % DASHBOARD_HOUR_MS);
    const live: boolean[] = [];
    const offset = total.connectedClients.length - count;
    for (let index = 0; index < count; index++) {
        const source = index + offset;
        live.push(
            valueAt(total.announcingWorkers, source) > 0 ||
                valueAt(total.connectingClients, source) > 0 ||
                valueAt(total.connectedClients, source) > 0 ||
                valueAt(total.bytesUp, source) > 0 ||
                valueAt(total.bytesDown, source) > 0,
        );
    }
    const at = (period: InproxyActivityByPeriod, index: number) =>
        index + period.connectedClients.length - count;
    return buildStationSeries(
        (metric) =>
            live.map((isLive, index) => {
                const timeMs =
                    newestHourStart - (count - 1 - index) * DASHBOARD_HOUR_MS;
                if (!isLive) {
                    return { timeMs, personal: null, public: null };
                }
                const p = at(personal, index);
                const c = at(common, index);
                return metric === "connected"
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
                      };
            }),
        buckets,
        0,
    );
}
