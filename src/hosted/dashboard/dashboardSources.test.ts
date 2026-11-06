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
    buildDashboardBuckets,
    createLocalCalendar,
    seriesHasCoverableGaps,
    toLineRuns,
} from "@/src/hosted/dashboard/dashboardChart";
import {
    hostedStationSeries,
    localLiveBuckets,
    localLiveStationSeries,
    localStationSeries,
} from "@/src/hosted/dashboard/dashboardSources";
import { toDashboardRecentData } from "@/src/hosted/dashboard/transforms";
import type {
    InproxyActivityByPeriod,
    InproxyActivitySegments,
} from "@/src/inproxy/types";
import { getZeroedInproxyActivityStats } from "@/src/inproxy/utils";

const UTC = createLocalCalendar("UTC");
const NOW = Date.parse("2026-10-26T13:28:00Z");
const HOUR = 3_600_000;

function bucket(
    ts: string,
    overrides: Record<string, number | undefined> = {},
) {
    return {
        ts,
        personal_active_users: 3,
        public_active_users: 7,
        personal_connecting_users: 0,
        public_connecting_users: 0,
        personal_bytes_transferred: 1_000_000,
        public_bytes_transferred: 2_000_000,
        bytes_up: 1_500_000,
        bytes_down: 1_500_000,
        ...overrides,
    };
}

describe("hostedStationSeries", () => {
    test("padded buckets are gaps and totals equal the plotted Data sum", () => {
        const recent = toDashboardRecentData({
            window: "48h",
            bucket_seconds: 3600,
            generated_at: "2026-10-26T13:28:00Z",
            proxy_id: "cloud",
            series: [
                bucket("2026-10-26T12:00:00Z"),
                bucket("2026-10-26T13:00:00Z", {
                    personal_active_users: 5,
                }),
            ],
        });
        const series = hostedStationSeries(
            recent,
            buildDashboardBuckets("48h", NOW, UTC),
        );
        expect(series.connected.personal.slice(-3)).toEqual([null, 3, 5]);
        expect(series.data.public.slice(-2)).toEqual([2_000_000, 2_000_000]);
        expect(series.data.personal.filter((v) => v !== null)).toHaveLength(2);
        expect(series.totalBytes).toBe(6_000_000);
        expect(series.hasHistory).toBe(true);
    });

    test("schema-fallback split zeros are not data; combined bytes still count", () => {
        const recent = toDashboardRecentData({
            window: "48h",
            bucket_seconds: 3600,
            generated_at: "2026-10-26T13:28:00Z",
            proxy_id: "cloud",
            series: [
                bucket("2026-10-26T13:00:00Z", {
                    personal_bytes_transferred: undefined,
                    public_bytes_transferred: undefined,
                }),
            ],
        });
        const series = hostedStationSeries(
            recent,
            buildDashboardBuckets("48h", NOW, UTC),
        );
        expect(series.data.personal[47]).toBeNull();
        expect(series.data.public[47]).toBeNull();
        expect(series.connected.public[47]).toBe(7);
        expect(series.totalBytes).toBe(3_000_000);
    });

    test("an all-padded window has no history (Cloud no data)", () => {
        const recent = toDashboardRecentData({
            window: "30d",
            bucket_seconds: 86_400,
            generated_at: "2026-10-26T13:28:00Z",
            proxy_id: "cloud",
            series: [],
        });
        const series = hostedStationSeries(
            recent,
            buildDashboardBuckets("30d", NOW, UTC),
        );
        expect(series.hasHistory).toBe(false);
        expect(series.totalBytes).toBe(0);
    });
});

/**
 * A full UTC-aligned server window, as the hosted API returns it: `count`
 * buckets ending with the one containing now, each with the same values
 * (Connected 7 / 9, Data 1000 + 10 bytes) so a doubled bucket is visible.
 */
function serverWindow(
    window: "48h" | "7d" | "30d",
    bucketSeconds: number,
    count: number,
    nowMs: number,
) {
    const bucketMs = bucketSeconds * 1000;
    const newest = nowMs - (nowMs % bucketMs);
    const series = Array.from({ length: count }, (_, index) =>
        bucket(
            new Date(newest - (count - 1 - index) * bucketMs).toISOString(),
            {
                personal_active_users: 7,
                public_active_users: 9,
                personal_bytes_transferred: 1_000,
                public_bytes_transferred: 10,
            },
        ),
    );
    return toDashboardRecentData({
        window,
        bucket_seconds: bucketSeconds,
        generated_at: new Date(nowMs).toISOString(),
        proxy_id: "cloud",
        series,
    });
}

const SPEC = {
    "48h": { bucketSeconds: 3_600, count: 48 },
    "7d": { bucketSeconds: 21_600, count: 28 },
    "30d": { bucketSeconds: 86_400, count: 30 },
} as const;

function cloudSeriesAt(
    window: "48h" | "7d" | "30d",
    zone: string,
    nowIso: string,
) {
    const nowMs = Date.parse(nowIso);
    const { bucketSeconds, count } = SPEC[window];
    return hostedStationSeries(
        serverWindow(window, bucketSeconds, count, nowMs),
        buildDashboardBuckets(window, nowMs, createLocalCalendar(zone)),
    );
}

function plottedBytes(series: ReturnType<typeof cloudSeriesAt>): number {
    return [...series.data.personal, ...series.data.public].reduce<number>(
        (sum, value) => sum + (value ?? 0),
        0,
    );
}

describe("hostedStationSeries in non-UTC zones (UTC-aligned server buckets)", () => {
    // [window, zone, instant (UTC), newest local bucket measured?]
    test.each([
        // Negative offsets: the server day starts the previous local evening.
        ["30d", "America/Toronto", "2026-10-26T13:28:00Z", true],
        ["48h", "America/Toronto", "2026-10-26T13:28:00Z", true],
        // Toronto 09:28: newest 6h server bucket (08–14 local) is mostly 06–12.
        ["7d", "America/Toronto", "2026-10-26T13:28:00Z", true],
        // Toronto 13:28: the server bucket covering 12–14 local is mostly
        // 08–12, so the newest local bucket (12–18) is a truthful gap.
        ["7d", "America/Toronto", "2026-10-26T17:28:00Z", false],
        ["30d", "Asia/Kolkata", "2026-10-26T05:10:00Z", true],
        ["7d", "Asia/Kolkata", "2026-10-26T05:10:00Z", true],
        // Tokyo 08:00 JST: today's server day starts at 09:00 JST → gap.
        ["30d", "Asia/Tokyo", "2026-10-25T23:00:00Z", false],
        ["30d", "Asia/Tokyo", "2026-10-26T01:00:00Z", true],
        // +9 ≡ 3 (mod 6): ties go to the newer bucket, so 6h never gaps.
        ["7d", "Asia/Tokyo", "2026-10-25T23:00:00Z", true],
        // Sydney 06:00 AEDT (+11): today's server day starts at 11:00 → gap.
        ["30d", "Australia/Sydney", "2026-10-25T19:00:00Z", false],
        ["30d", "Australia/Sydney", "2026-10-26T01:00:00Z", true],
        // +11 ≡ 5 (mod 6): the previous server bucket covers the newest 6h.
        ["7d", "Australia/Sydney", "2026-10-25T19:00:00Z", true],
        // Singapore 07:00 (+8 ≡ 2 mod 6): gap until the 08:00 crossover.
        ["7d", "Asia/Singapore", "2026-10-25T23:00:00Z", false],
        ["7d", "Asia/Singapore", "2026-10-26T00:30:00Z", true],
    ] as const)(
        "%s %s at %s: newest measured = %s, no doubled buckets, total = plotted sum",
        (window, zone, now, newestMeasured) => {
            const series = cloudSeriesAt(window, zone, now);
            const count = SPEC[window].count;
            for (const value of series.connected.personal) {
                expect([null, 7]).toContain(value);
            }
            for (const value of series.data.personal) {
                expect([null, 1_000]).toContain(value);
            }
            expect(series.data.personal[count - 1] !== null).toBe(
                newestMeasured,
            );
            // Window edges lose at most one server bucket.
            const measured = series.data.personal.filter((v) => v !== null);
            expect(measured.length).toBeGreaterThanOrEqual(count - 1);
            expect(series.totalBytes).toBe(plottedBytes(series));
        },
    );

    test("late evening in Toronto: today measured, the 1-hour-old server day is dropped", () => {
        // 21:00 local = 01:00Z: the newest server day mostly covers tomorrow.
        const series = cloudSeriesAt(
            "30d",
            "America/Toronto",
            "2026-10-27T01:00:00Z",
        );
        expect(series.data.personal[29]).toBe(1_000);
        expect(series.totalBytes).toBe(plottedBytes(series));
        // The server window starts at Sep 28Z, so local Sep 27 is a gap.
        expect(series.data.personal[0]).toBeNull();
        expect(series.totalBytes).toBe(29 * 1_010);
    });
});

function localSegments(
    live: (hoursAgo: number) => boolean,
): InproxyActivitySegments {
    const segments = getZeroedInproxyActivityStats().segments;
    const total = segments.total.dataByPeriod["3600000ms"]!;
    const personal = segments.personal.dataByPeriod["3600000ms"]!;
    const common = segments.common.dataByPeriod["3600000ms"]!;
    const n = total.numBuckets;
    for (let index = 0; index < n; index++) {
        const hoursAgo = n - 1 - index;
        if (!live(hoursAgo)) continue;
        total.announcingWorkers[index] = 1;
        personal.connectedClients[index] = 2;
        common.connectedClients[index] = hoursAgo % 2 === 0 ? 4 : 6;
        personal.bytesUp[index] = 100;
        personal.bytesDown[index] = 900;
        common.bytesUp[index] = 1_000;
        common.bytesDown[index] = 9_000;
    }
    return segments;
}

describe("localStationSeries", () => {
    test("hours without a live station are gaps; Connected keeps 6-hour peaks", () => {
        const segments = localSegments((hoursAgo) => hoursAgo < 12);
        const series = localStationSeries(
            segments,
            NOW,
            buildDashboardBuckets("7d", NOW, UTC),
        );
        expect(series.coverageStartIndex).toBeUndefined();
        // 13:28 UTC → newest 6h bucket 12:00–18:00, then 06:00–12:00, …
        expect(series.connected.public.slice(-4)).toEqual([null, 6, 6, 6]);
        expect(series.connected.personal.slice(-4)).toEqual([null, 2, 2, 2]);
        expect(series.data.personal.slice(-3)).toEqual([4_000, 6_000, 2_000]);
        expect(series.totalBytes).toBe(12 * 11_000);
    });

    test("schema fallback zero periods mean no history", () => {
        const series = localStationSeries(
            getZeroedInproxyActivityStats().segments,
            NOW,
            buildDashboardBuckets("30d", NOW, UTC),
        );
        expect(series.hasHistory).toBe(false);
        expect(series.totalBytes).toBe(0);
    });

    test("anchors the newest native hour at the time the snapshot arrived", () => {
        const segments = localSegments((hoursAgo) => hoursAgo === 0);
        const series = localStationSeries(
            segments,
            NOW - 30 * HOUR,
            buildDashboardBuckets("48h", NOW, UTC),
        );
        const index = series.connected.personal.findIndex((v) => v !== null);
        expect(index).toBe(47 - 30);
    });
});

/** Native one-second series (288 entries); `live` by seconds ago. */
function liveSegments(
    live: (secondsAgo: number) => boolean,
): InproxyActivitySegments {
    const segments = getZeroedInproxyActivityStats().segments;
    const total = segments.total.dataByPeriod["1000ms"];
    const personal = segments.personal.dataByPeriod["1000ms"];
    const common = segments.common.dataByPeriod["1000ms"];
    const n = total.numBuckets;
    for (let index = 0; index < n; index++) {
        const secondsAgo = n - 1 - index;
        if (!live(secondsAgo)) continue;
        total.announcingWorkers[index] = 1;
        personal.connectedClients[index] = secondsAgo % 3 === 0 ? 3 : 1;
        common.connectedClients[index] = 5;
        personal.bytesUp[index] = 10;
        personal.bytesDown[index] = 90;
        common.bytesUp[index] = 200;
        common.bytesDown[index] = 800;
    }
    return segments;
}

describe("localLiveStationSeries (Live, native one-second samples)", () => {
    // 13:28:00.500 UTC: the newest 10 s bucket is 13:28:00–13:28:10.
    const anchor = NOW + 500;

    test("sums 10-second Data buckets and keeps Connected peaks", () => {
        const buckets = buildDashboardBuckets("5m", anchor, UTC);
        expect(buckets).toHaveLength(30);
        const series = localLiveStationSeries(
            liveSegments(() => true),
            anchor,
            buckets,
        );
        // The newest bucket holds only the current second (13:28:00).
        expect(series.data.personal.at(-1)).toBe(100);
        expect(series.data.public.at(-1)).toBe(1_000);
        // Full buckets: 10 seconds each.
        expect(series.data.personal.at(-2)).toBe(1_000);
        expect(series.data.public.at(-2)).toBe(10_000);
        expect(series.connected.personal.at(-2)).toBe(3);
        expect(series.connected.public.at(-2)).toBe(5);
        // 288 s cover 28 full buckets back from now; the oldest bucket is
        // only partly covered, so it is a gap, never a partial sum.
        expect(series.data.personal[0]).toBeNull();
        expect(series.data.personal[1]).not.toBeNull();
        const plotted = [...series.data.personal, ...series.data.public]
            .filter((value): value is number => value !== null)
            .reduce((sum, value) => sum + value, 0);
        expect(series.totalBytes).toBe(plotted);
        // 1 current second + 28 full buckets × 10 s, both series.
        expect(series.totalBytes).toBe((1 + 28 * 10) * 1_100);
    });

    test("seconds without a live station are gaps, not zero", () => {
        const buckets = buildDashboardBuckets("5m", anchor, UTC);
        const series = localLiveStationSeries(
            liveSegments((secondsAgo) => secondsAgo < 30),
            anchor,
            buckets,
        );
        const measured = series.data.public.flatMap((value, index) =>
            value === null ? [] : [index],
        );
        // Bucket 29 holds now (0 s ago), 28 holds 1–10 s ago, 27 11–20 s,
        // 26 21–30 s (nine live seconds); older buckets are gaps.
        expect(measured).toEqual([26, 27, 28, 29]);
        expect(series.data.public[26]).toBe(9 * 1_000);
        expect(series.data.public[25]).toBeNull();
        // A station that started 30 s ago leaves real (coverable) gaps.
        expect(
            seriesHasCoverableGaps(series.data, series.coverageStartIndex),
        ).toBe(true);
    });

    test("the route grid ends with the newest complete 10 s bucket (no partial edge)", () => {
        const buckets = localLiveBuckets(anchor, UTC);
        expect(buckets).toHaveLength(30);
        // Newest native second 13:28:00 is the start of an incomplete
        // bucket, so the grid ends at 13:28:00.
        expect(new Date(buckets[29].endMs).toISOString()).toBe(
            "2026-10-26T13:28:00.000Z",
        );
        const series = localLiveStationSeries(
            liveSegments(() => true),
            anchor,
            buckets,
        );
        // Every plotted bucket is a full 10 s sum; the current second is
        // not piled onto the newest bucket.
        const measured = series.data.personal.filter(
            (value): value is number => value !== null,
        );
        expect(new Set(measured)).toEqual(new Set([1_000]));
        // 288 s (13:23:13–13:28:00) fully cover the newest 28 buckets.
        expect(series.data.personal.slice(0, 2)).toEqual([null, null]);
        expect(measured).toHaveLength(28);
        expect(series.totalBytes).toBe(28 * 10 * 1_100);
        // The two oldest buckets are beyond the native horizon: plotted as
        // gaps, but not “no data for part of this period”.
        expect(series.coverageStartIndex).toBe(2);
        expect(
            seriesHasCoverableGaps(series.data, series.coverageStartIndex),
        ).toBe(false);
        expect(seriesHasCoverableGaps(series.data)).toBe(true);
        // A snapshot at 13:28:09.999 still covers only up to 13:28:09:
        // the 13:28:00 bucket completes with the 13:28:09 second.
        expect(
            new Date(
                localLiveBuckets(NOW + 9_999, UTC)[29].endMs,
            ).toISOString(),
        ).toBe("2026-10-26T13:28:10.000Z");
    });

    test("an all-zero (stopped or fallback) snapshot has no history", () => {
        const series = localLiveStationSeries(
            getZeroedInproxyActivityStats().segments,
            anchor,
            buildDashboardBuckets("5m", anchor, UTC),
        );
        expect(series.hasHistory).toBe(false);
        expect(series.totalBytes).toBe(0);
    });
});

/**
 * An idle running station, as the native service reports it: tunnel-core
 * sends no activity callback while nothing changes and no bytes move, so
 * the held gauges and the bytes are zero for most periods; only the
 * running coverage (`running`, seconds the station ran) says the station
 * was on. `active` periods carry one short announcement and a little
 * traffic, as an occasional match would.
 */
function idleSegments(
    period: "1000ms" | "3600000ms",
    running: (ago: number) => boolean,
    active: (ago: number) => boolean,
): InproxyActivitySegments {
    const segments = getZeroedInproxyActivityStats().segments;
    const total: InproxyActivityByPeriod = segments.total.dataByPeriod[period]!;
    const common = segments.common.dataByPeriod[period]!;
    const n = total.numBuckets;
    const seconds = period === "1000ms" ? 1 : 3600;
    total.running = new Array(n).fill(0);
    for (let index = 0; index < n; index++) {
        const ago = n - 1 - index;
        if (!running(ago)) continue;
        total.running[index] = seconds;
        if (!active(ago)) continue;
        total.announcingWorkers[index] = 1;
        common.connectedClients[index] = 1;
        common.bytesUp[index] = 40;
        common.bytesDown[index] = 60;
    }
    return segments;
}

describe("an idle running station (running coverage)", () => {
    const anchor = NOW + 500;

    test("Live: idle seconds are measured zeros, so the line never breaks into dots", () => {
        const buckets = localLiveBuckets(anchor, UTC);
        // Running for the whole native window; active once a minute.
        const series = localLiveStationSeries(
            idleSegments(
                "1000ms",
                () => true,
                (ago) => ago % 60 === 0,
            ),
            anchor,
            buckets,
        );
        const covered = series.coverageStartIndex ?? 0;
        for (const values of [
            series.data.personal,
            series.data.public,
            series.connected.personal,
            series.connected.public,
        ]) {
            expect(values.slice(covered)).not.toContain(null);
            // One unbroken line, not separate points.
            expect(toLineRuns(values.slice(covered))).toHaveLength(1);
        }
        expect(series.data.personal.slice(covered).every((v) => v === 0)).toBe(
            true,
        );
        expect(
            series.data.public.slice(covered).filter((v) => v !== 0).length,
        ).toBeGreaterThan(0);
        expect(series.hasHistory).toBe(true);
        expect(
            seriesHasCoverableGaps(series.data, series.coverageStartIndex),
        ).toBe(false);
    });

    test("Live: seconds the station was off stay gaps", () => {
        const buckets = localLiveBuckets(anchor, UTC);
        // Started 95 s ago, idle the whole time.
        const series = localLiveStationSeries(
            idleSegments(
                "1000ms",
                (ago) => ago < 95,
                () => false,
            ),
            anchor,
            buckets,
        );
        const measured = series.data.public.flatMap((value, index) =>
            value === null ? [] : [index],
        );
        // The grid ends at 13:28:00: seconds 1–94 ago fill buckets 21–29
        // and part of bucket 20.
        expect(measured).toEqual([20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
        expect(series.data.public[29]).toBe(0);
        expect(series.data.public[19]).toBeNull();
    });

    test("hourly: idle running hours are zeros; hours off are gaps", () => {
        const series = localStationSeries(
            idleSegments(
                "3600000ms",
                (ago) => ago < 10,
                (ago) => ago === 4,
            ),
            NOW,
            buildDashboardBuckets("48h", NOW, UTC),
        );
        expect(series.data.public.slice(-11)).toEqual([
            null,
            0,
            0,
            0,
            0,
            0,
            100,
            0,
            0,
            0,
            0,
        ]);
        expect(series.connected.public.slice(-6, -4)).toEqual([0, 1]);
        expect(series.connected.personal.slice(-10)).toEqual(
            new Array(10).fill(0),
        );
        expect(series.totalBytes).toBe(100);
    });

    test("without running coverage (older native data) only live signals count", () => {
        const segments = idleSegments(
            "3600000ms",
            () => true,
            (ago) => ago === 0,
        );
        delete (
            segments.total.dataByPeriod["3600000ms"] as InproxyActivityByPeriod
        ).running;
        const series = localStationSeries(
            segments,
            NOW,
            buildDashboardBuckets("48h", NOW, UTC),
        );
        expect(series.data.public.slice(-2)).toEqual([null, 100]);
    });
});

describe("hostedStationSeries, Live (hosted 5m recent window)", () => {
    test("server buckets map one-to-one onto a Live grid of the same size", () => {
        // Server snapshot at 13:28:20 with 60 s buckets; the newest minute
        // has not been reported yet (a padded gap, not zero).
        const generatedAt = NOW + 20_000;
        const recent = toDashboardRecentData({
            window: "5m",
            bucket_seconds: 60,
            generated_at: new Date(generatedAt).toISOString(),
            proxy_id: "cloud",
            series: [1, 2, 3, 4].map((minutesAgo) =>
                bucket(new Date(NOW - minutesAgo * 60_000).toISOString()),
            ),
        });
        const buckets = buildDashboardBuckets("5m", generatedAt, UTC, {
            liveBucketMs: 60_000,
        });
        expect(buckets).toHaveLength(5);
        const series = hostedStationSeries(recent, buckets);
        expect(series.data.personal).toEqual([
            1_000_000,
            1_000_000,
            1_000_000,
            1_000_000,
            null,
        ]);
        expect(series.connected.public).toEqual([7, 7, 7, 7, null]);
        expect(series.totalBytes).toBe(4 * 3_000_000);
    });
});
