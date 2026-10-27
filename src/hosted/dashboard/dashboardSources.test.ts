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
} from "@/src/hosted/dashboard/dashboardChart";
import {
    hostedStationSeries,
    localStationSeries,
} from "@/src/hosted/dashboard/dashboardSources";
import { toDashboardRecentData } from "@/src/hosted/dashboard/transforms";
import type { InproxyActivitySegments } from "@/src/inproxy/types";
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
