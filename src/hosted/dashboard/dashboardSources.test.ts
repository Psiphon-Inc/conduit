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
