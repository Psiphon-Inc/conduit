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
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import type { DashboardWindow } from "@/src/hosted/dashboard/dashboardChart";
import {
    DASHBOARD_SKELETON_TIMEOUT_MS,
    type DashboardLoadState,
} from "@/src/hosted/dashboard/dashboardLoadState";
import type { DashboardStationSeries } from "@/src/hosted/dashboard/dashboardSources";
import {
    type DashboardStation,
    type DashboardViewState,
    resolveCloudView,
} from "@/src/hosted/dashboard/dashboardViewState";
import { useDashboardLoad } from "@/src/hosted/dashboard/useDashboardLoad";

const NOW = Date.parse("2026-10-26T13:28:00Z");
const LOADING = resolveCloudView(
    { kind: "owned", running: true, stats: { kind: "loading" } },
    NOW,
);
function chartView(series: DashboardStationSeries): DashboardViewState {
    return resolveCloudView(
        {
            kind: "owned",
            running: true,
            stats: {
                kind: "ready",
                series,
                generatedAtMs: NOW,
                receivedAtMs: NOW,
                fetching: false,
            },
        },
        NOW,
    );
}
function series(): DashboardStationSeries {
    const empty = { buckets: [], personal: [], public: [] };
    return { connected: empty, data: empty, totalBytes: 1, hasHistory: true };
}

interface Props {
    readonly station: DashboardStation;
    readonly window: DashboardWindow;
    readonly view: DashboardViewState;
}

function mount(initial: Props) {
    const onRetry = jest.fn();
    let latest: ReturnType<typeof useDashboardLoad> | undefined;
    function Probe(props: Props) {
        latest = useDashboardLoad({ ...props, fetching: false, onRetry });
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    act(() => {
        renderer = create(<Probe {...initial} />);
    });
    return {
        onRetry,
        state: (): DashboardLoadState => latest!.state,
        load: () => latest!,
        update: (next: Props) =>
            act(() => renderer!.update(<Probe {...next} />)),
        unmount: () => act(() => renderer!.unmount()),
    };
}

describe("useDashboardLoad", () => {
    beforeEach(() => jest.useFakeTimers({ now: NOW }));
    afterEach(() => jest.useRealTimers());

    test("a skeleton is never permanent: error + Retry after the timeout; Retry restarts it", () => {
        const page = mount({ station: "cloud", window: "5m", view: LOADING });
        expect(page.state()).toEqual({ kind: "loading" });
        act(() => jest.advanceTimersByTime(DASHBOARD_SKELETON_TIMEOUT_MS - 1));
        expect(page.state()).toEqual({ kind: "loading" });
        act(() => jest.advanceTimersByTime(1));
        expect(page.state()).toEqual({ kind: "error", reason: "timeout" });
        expect(page.load().view.body).toEqual({ kind: "error" });

        act(() => page.load().retry());
        expect(page.onRetry).toHaveBeenCalledTimes(1);
        expect(page.state()).toEqual({ kind: "loading" });
        act(() => jest.advanceTimersByTime(DASHBOARD_SKELETON_TIMEOUT_MS));
        expect(page.state()).toEqual({ kind: "error", reason: "timeout" });
        page.unmount();
    });

    test("data arriving late replaces the timeout error; a later skeleton gets a fresh timeout", () => {
        const page = mount({ station: "cloud", window: "5m", view: LOADING });
        act(() => jest.advanceTimersByTime(DASHBOARD_SKELETON_TIMEOUT_MS));
        expect(page.state().kind).toBe("error");
        const cloudChart = chartView(series());
        page.update({ station: "cloud", window: "5m", view: cloudChart });
        expect(page.state()).toEqual({ kind: "loaded" });

        // This Device times out too; switching back to Cloud while it
        // reloads keeps Cloud's own chart (dimmed), never a skeleton.
        page.update({ station: "this-device", window: "5m", view: LOADING });
        act(() => jest.advanceTimersByTime(DASHBOARD_SKELETON_TIMEOUT_MS));
        expect(page.state()).toEqual({ kind: "error", reason: "timeout" });
        page.update({ station: "cloud", window: "5m", view: LOADING });
        expect(page.state()).toEqual({
            kind: "refreshing",
            previousChart: true,
        });

        // Cloud settled, so This Device's next skeleton starts a fresh timeout.
        page.update({ station: "cloud", window: "5m", view: cloudChart });
        page.update({ station: "this-device", window: "5m", view: LOADING });
        expect(page.state()).toEqual({ kind: "loading" });
        act(() => jest.advanceTimersByTime(DASHBOARD_SKELETON_TIMEOUT_MS - 1));
        expect(page.state()).toEqual({ kind: "loading" });
        act(() => jest.advanceTimersByTime(1));
        expect(page.state()).toEqual({ kind: "error", reason: "timeout" });
        page.unmount();
    });

    test("a station switch restarts the timeout", () => {
        const page = mount({ station: "cloud", window: "5m", view: LOADING });
        act(() => jest.advanceTimersByTime(DASHBOARD_SKELETON_TIMEOUT_MS - 1));
        page.update({ station: "this-device", window: "5m", view: LOADING });
        act(() => jest.advanceTimersByTime(DASHBOARD_SKELETON_TIMEOUT_MS - 1));
        expect(page.state()).toEqual({ kind: "loading" });
        act(() => jest.advanceTimersByTime(1));
        expect(page.state()).toEqual({ kind: "error", reason: "timeout" });
        page.unmount();
    });

    test("window switch keeps the previous chart (dimmed), never the skeleton", () => {
        const first = series();
        const page = mount({
            station: "cloud",
            window: "48h",
            view: chartView(first),
        });
        page.update({ station: "cloud", window: "7d", view: LOADING });
        expect(page.state()).toEqual({
            kind: "refreshing",
            previousChart: true,
        });
        expect(page.load().previousChart).toEqual({
            station: "cloud",
            window: "48h",
            series: first,
        });
        // No timeout while a chart is on screen.
        act(() => jest.advanceTimersByTime(3 * DASHBOARD_SKELETON_TIMEOUT_MS));
        expect(page.state().kind).toBe("refreshing");
        const next = series();
        page.update({ station: "cloud", window: "7d", view: chartView(next) });
        expect(page.state()).toEqual({ kind: "loaded" });
        expect(page.load().previousChart).toBeNull();
        page.unmount();
    });

    test("station switch to an uncached station shows the skeleton, not the other chart", () => {
        const page = mount({
            station: "this-device",
            window: "48h",
            view: chartView(series()),
        });
        page.update({ station: "cloud", window: "48h", view: LOADING });
        expect(page.state()).toEqual({ kind: "loading" });
        expect(page.load().previousChart).toBeNull();
        page.unmount();
    });
});
