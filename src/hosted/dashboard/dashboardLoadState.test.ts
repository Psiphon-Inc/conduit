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
import { skeletonConduitRowCount } from "@/src/hosted/dashboard/dashboardConduitRows";
import {
    type DashboardLoadInput,
    type DashboardRetainedChart,
    dashboardControlsDisabled,
    resolveDashboardLoad,
} from "@/src/hosted/dashboard/dashboardLoadState";
import type { DashboardStationSeries } from "@/src/hosted/dashboard/dashboardSources";
import {
    type DashboardViewState,
    resolveCloudView,
    resolveThisDeviceView,
} from "@/src/hosted/dashboard/dashboardViewState";

const NOW = Date.parse("2026-10-26T13:28:00Z");

function series(hasHistory: boolean): DashboardStationSeries {
    const empty = { buckets: [], personal: [], public: [] };
    return { connected: empty, data: empty, totalBytes: 7, hasHistory };
}

const LOADING_VIEW = resolveCloudView(
    { kind: "owned", running: true, stats: { kind: "loading" } },
    NOW,
);
const CHART_SERIES = series(true);
const CHART_VIEW = resolveCloudView(
    {
        kind: "owned",
        running: true,
        stats: {
            kind: "ready",
            series: CHART_SERIES,
            generatedAtMs: NOW,
            receivedAtMs: NOW,
            fetching: false,
        },
    },
    NOW,
);
const CLOUD_CHART: DashboardRetainedChart = {
    station: "cloud",
    window: "48h",
    series: CHART_SERIES,
};

function input(overrides: Partial<DashboardLoadInput>): DashboardLoadInput {
    return {
        station: "cloud",
        view: LOADING_VIEW,
        fetching: false,
        retainedChart: null,
        timedOut: false,
        ...overrides,
    };
}

describe("resolveDashboardLoad", () => {
    test("no data for the selected station: loading (skeleton), controls disabled", () => {
        const load = resolveDashboardLoad(input({}));
        expect(load.state).toEqual({ kind: "loading" });
        expect(load.view).toBe(LOADING_VIEW);
        expect(load.previousChart).toBeNull();
        expect(dashboardControlsDisabled(load.state)).toBe(true);
    });

    test("This Device before its first native status is loading too", () => {
        const view = resolveThisDeviceView({
            kind: "supported",
            status: "UNKNOWN",
            series: series(false),
            updatedAtMs: null,
        });
        expect(
            resolveDashboardLoad(input({ station: "this-device", view })).state,
        ).toEqual({ kind: "loading" });
        expect(
            resolveDashboardLoad(
                input({ view: resolveCloudView({ kind: "resolving" }, NOW) }),
            ).state,
        ).toEqual({ kind: "loading" });
    });

    test("cached data shows at once; a fetch in flight is a silent refresh", () => {
        expect(resolveDashboardLoad(input({ view: CHART_VIEW })).state).toEqual(
            { kind: "loaded" },
        );
        const refreshing = resolveDashboardLoad(
            input({ view: CHART_VIEW, fetching: true }),
        );
        expect(refreshing.state).toEqual({
            kind: "refreshing",
            previousChart: false,
        });
        expect(refreshing.view).toBe(CHART_VIEW);
        expect(dashboardControlsDisabled(refreshing.state)).toBe(false);
    });

    test("window switch on a station with a chart: previous chart dimmed, never a skeleton", () => {
        const load = resolveDashboardLoad(
            input({ retainedChart: CLOUD_CHART }),
        );
        expect(load.state).toEqual({ kind: "refreshing", previousChart: true });
        expect(load.previousChart).toBe(CLOUD_CHART);
        // Only the chart waits: YOUR CONDUITS stays.
        expect(load.view.showConduits).toBe(true);
        expect(dashboardControlsDisabled(load.state)).toBe(false);
        // Even past the timeout, the dimmed chart stays (it is not a skeleton).
        expect(
            resolveDashboardLoad(
                input({ retainedChart: CLOUD_CHART, timedOut: true }),
            ).state.kind,
        ).toBe("refreshing");
    });

    test("station switch to an uncached station: the other station's chart is not reused", () => {
        const load = resolveDashboardLoad(
            input({
                retainedChart: { ...CLOUD_CHART, station: "this-device" },
            }),
        );
        expect(load.state).toEqual({ kind: "loading" });
        expect(load.previousChart).toBeNull();
    });

    test("a skeleton past the timeout becomes the error state with Retry", () => {
        const load = resolveDashboardLoad(input({ timedOut: true }));
        expect(load.state).toEqual({ kind: "error", reason: "timeout" });
        expect(load.view).toEqual<DashboardViewState>({
            status: { kind: "error", updatedAtMs: null },
            totalBytes: null,
            showDataCard: true,
            body: { kind: "error" },
            showConduits: false,
        });
        expect(dashboardControlsDisabled(load.state)).toBe(false);
    });

    test("a failed request without data is the error state", () => {
        const view = resolveCloudView(
            {
                kind: "owned",
                running: true,
                stats: { kind: "error", series: null, generatedAtMs: null },
            },
            NOW,
        );
        expect(resolveDashboardLoad(input({ view })).state).toEqual({
            kind: "error",
            reason: "request",
        });
    });

    test("a failed refresh that kept data stays loaded (status says so)", () => {
        const view = resolveCloudView(
            {
                kind: "owned",
                running: true,
                stats: {
                    kind: "error",
                    series: CHART_SERIES,
                    generatedAtMs: NOW,
                },
            },
            NOW,
        );
        expect(resolveDashboardLoad(input({ view })).state).toEqual({
            kind: "loaded",
        });
    });

    test.each([
        [
            "device-off",
            resolveThisDeviceView({
                kind: "supported",
                status: "STOPPED",
                series: series(false),
                updatedAtMs: null,
            }),
        ],
        ["device-unsupported", resolveThisDeviceView({ kind: "unsupported" })],
        ["no-cloud", resolveCloudView({ kind: "none" }, NOW)],
        ["cloud-signed-out", resolveCloudView({ kind: "signed-out" }, NOW)],
        [
            "cloud-no-data",
            resolveCloudView(
                {
                    kind: "owned",
                    running: false,
                    stats: { kind: "provisioning" },
                },
                NOW,
            ),
        ],
    ] as const)("empty state %s replaces the skeleton", (reason, view) => {
        // Even with a timed-out skeleton or a retained chart.
        const load = resolveDashboardLoad(
            input({ view, timedOut: true, retainedChart: CLOUD_CHART }),
        );
        expect(load.state).toEqual({ kind: "empty", reason });
        expect(load.view).toBe(view);
        expect(load.previousChart).toBeNull();
    });
});

test("skeleton YOUR CONDUITS rows: one per known Conduit ID, else two", () => {
    expect(
        skeletonConduitRowCount({
            station: "this-device",
            cloudConduitIds: ["a", "b", "c"],
        }),
    ).toBe(1);
    expect(
        skeletonConduitRowCount({ station: "cloud", cloudConduitIds: [] }),
    ).toBe(2);
    expect(
        skeletonConduitRowCount({
            station: "cloud",
            cloudConduitIds: ["a", "b", "a", "c"],
        }),
    ).toBe(3);
    expect(
        skeletonConduitRowCount({ station: "cloud", cloudConduitIds: ["a"] }),
    ).toBe(1);
});
