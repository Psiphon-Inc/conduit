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
import type { DashboardStationSeries } from "@/src/hosted/dashboard/dashboardSources";
import {
    DASHBOARD_LIVE_STALE_AFTER_MS,
    DASHBOARD_STALE_AFTER_MS,
    defaultDashboardStation,
    parseStoredDashboardStation,
    resolveCloudView,
    resolveThisDeviceView,
    shortConduitId,
} from "@/src/hosted/dashboard/dashboardViewState";

function series(hasHistory: boolean, totalBytes = 0): DashboardStationSeries {
    const empty = { buckets: [], personal: [], public: [] };
    return { connected: empty, data: empty, totalBytes, hasHistory };
}

const NOW = Date.parse("2026-10-26T13:28:00Z");

describe("This Device", () => {
    test("off without history: total 0, Off, off empty state, cards hidden", () => {
        expect(
            resolveThisDeviceView({
                kind: "supported",
                status: "STOPPED",
                series: series(false),
                updatedAtMs: null,
            }),
        ).toEqual({
            status: { kind: "off" },
            totalBytes: 0,
            showDataCard: true,
            body: { kind: "empty", empty: "device-off" },
            showConduits: false,
        });
    });

    test("off with real history keeps the chart and its real total", () => {
        const view = resolveThisDeviceView({
            kind: "supported",
            status: "STOPPED",
            series: series(true, 42),
            updatedAtMs: null,
        });
        expect(view.status).toEqual({ kind: "off" });
        expect(view.totalBytes).toBe(42);
        expect(view.body.kind).toBe("chart");
        expect(view.showConduits).toBe(true);
    });

    test("running shows Running · updated with the snapshot time", () => {
        const view = resolveThisDeviceView({
            kind: "supported",
            status: "RUNNING",
            series: series(true, 7),
            updatedAtMs: NOW,
        });
        expect(view.status).toEqual({ kind: "running", updatedAtMs: NOW });
        expect(
            resolveThisDeviceView({
                kind: "supported",
                status: "RUNNING",
                series: series(false),
                updatedAtMs: NOW,
            }).body,
        ).toEqual({ kind: "empty", empty: "device-no-data" });
    });

    test("unknown native status is loading, never zero", () => {
        const view = resolveThisDeviceView({
            kind: "supported",
            status: "UNKNOWN",
            series: series(false),
            updatedAtMs: null,
        });
        expect(view.totalBytes).toBeNull();
        expect(view.body).toEqual({ kind: "loading" });
    });

    test("browsers are truthfully unsupported: no total, chart or history", () => {
        expect(resolveThisDeviceView({ kind: "unsupported" })).toEqual({
            status: null,
            totalBytes: null,
            showDataCard: false,
            body: { kind: "empty", empty: "device-unsupported" },
            showConduits: false,
        });
    });
});

describe("Cloud", () => {
    test("no Cloud station: stand-alone card, no fake chart", () => {
        const view = resolveCloudView({ kind: "none" }, NOW);
        expect(view.showDataCard).toBe(false);
        expect(view.body).toEqual({ kind: "empty", empty: "no-cloud" });
        expect(resolveCloudView({ kind: "signed-out" }, NOW).body).toEqual({
            kind: "empty",
            empty: "cloud-signed-out",
        });
    });

    test("running Cloud with no data: total 0, Running · updated, no-data state", () => {
        const view = resolveCloudView(
            {
                kind: "owned",
                running: true,
                stats: {
                    kind: "ready",
                    series: series(false),
                    generatedAtMs: NOW,
                    receivedAtMs: NOW,
                    fetching: false,
                },
            },
            NOW,
        );
        expect(view.totalBytes).toBe(0);
        expect(view.status).toEqual({ kind: "running", updatedAtMs: NOW });
        expect(view.body).toEqual({ kind: "empty", empty: "cloud-no-data" });
        expect(view.showConduits).toBe(false);
    });

    test("Live is out of date after one minute without a refresh", () => {
        const status = (receivedAtMs: number, staleAfterMs?: number) =>
            resolveCloudView(
                {
                    kind: "owned",
                    running: true,
                    stats: {
                        kind: "ready",
                        series: series(true, 5),
                        generatedAtMs: NOW - 20_000,
                        receivedAtMs,
                        fetching: false,
                    },
                },
                NOW,
                staleAfterMs,
            ).status;
        const received = NOW - DASHBOARD_LIVE_STALE_AFTER_MS - 1;
        expect(status(received, DASHBOARD_LIVE_STALE_AFTER_MS)).toEqual({
            kind: "stale",
            updatedAtMs: NOW - 20_000,
        });
        expect(status(NOW - 5_000, DASHBOARD_LIVE_STALE_AFTER_MS)).toEqual({
            kind: "running",
            updatedAtMs: NOW - 20_000,
        });
        // The day windows keep five minutes.
        expect(status(received)).toEqual({
            kind: "running",
            updatedAtMs: NOW - 20_000,
        });
    });

    test("distinguishes updated, stale, loading and error", () => {
        // Server clocks can disagree with the device; staleness uses receipt.
        const ready = (receivedAtMs: number, fetching = false) =>
            resolveCloudView(
                {
                    kind: "owned",
                    running: false,
                    stats: {
                        kind: "ready",
                        series: series(true, 5),
                        generatedAtMs: NOW - 3_600_000,
                        receivedAtMs,
                        fetching,
                    },
                },
                NOW,
            ).status;
        const shown = NOW - 3_600_000;
        expect(ready(NOW)).toEqual({ kind: "updated", updatedAtMs: shown });
        const old = NOW - DASHBOARD_STALE_AFTER_MS - 1;
        expect(ready(old)).toEqual({ kind: "stale", updatedAtMs: shown });
        expect(ready(old, true)).toEqual({
            kind: "updated",
            updatedAtMs: shown,
        });

        expect(
            resolveCloudView(
                { kind: "owned", running: true, stats: { kind: "loading" } },
                NOW,
            ),
        ).toMatchObject({
            status: { kind: "loading" },
            totalBytes: null,
            body: { kind: "loading" },
        });
        expect(
            resolveCloudView(
                {
                    kind: "owned",
                    running: true,
                    stats: { kind: "error", series: null, generatedAtMs: null },
                },
                NOW,
            ),
        ).toMatchObject({
            status: { kind: "error", updatedAtMs: null },
            body: { kind: "error" },
        });
        const failedRefresh = resolveCloudView(
            {
                kind: "owned",
                running: true,
                stats: {
                    kind: "error",
                    series: series(true, 9),
                    generatedAtMs: NOW - 60_000,
                },
            },
            NOW,
        );
        expect(failedRefresh.status).toEqual({
            kind: "error",
            updatedAtMs: NOW - 60_000,
        });
        expect(failedRefresh.body.kind).toBe("chart");
        expect(failedRefresh.totalBytes).toBe(9);
    });

    test("a provisioning station has no data yet: empty, not loading", () => {
        expect(
            resolveCloudView(
                {
                    kind: "owned",
                    running: false,
                    stats: { kind: "provisioning" },
                },
                NOW,
            ),
        ).toEqual({
            status: null,
            totalBytes: 0,
            showDataCard: true,
            body: { kind: "empty", empty: "cloud-no-data" },
            showConduits: false,
        });
    });

    test("an account without readable stats targets is unavailable, not zero", () => {
        expect(
            resolveCloudView(
                {
                    kind: "owned",
                    running: true,
                    stats: { kind: "no-targets" },
                },
                NOW,
            ),
        ).toMatchObject({
            totalBytes: null,
            body: { kind: "empty", empty: "cloud-unavailable" },
        });
    });
});

test("stored stations map legacy IDs; defaults follow platform support", () => {
    expect(parseStoredDashboardStation("local")).toBe("this-device");
    expect(parseStoredDashboardStation("hosted")).toBe("cloud");
    expect(parseStoredDashboardStation("cloud")).toBe("cloud");
    expect(parseStoredDashboardStation("other")).toBeNull();
    expect(defaultDashboardStation(true)).toBe("this-device");
    expect(defaultDashboardStation(false)).toBe("cloud");
    expect(shortConduitId("OBGEabcdef")).toBe("OBGE");
});
