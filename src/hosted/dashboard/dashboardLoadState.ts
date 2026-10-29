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
import type { DashboardWindow } from "@/src/hosted/dashboard/dashboardChart";
import type { DashboardStationSeries } from "@/src/hosted/dashboard/dashboardSources";
import type {
    DashboardEmptyKind,
    DashboardStation,
    DashboardViewState,
} from "@/src/hosted/dashboard/dashboardViewState";

/**
 * Dashboard load state, derived in one place from the selected
 * station's view state; the page renders from it:
 *
 * - `loading`: nothing to show for the selected station yet (first open, or
 *   a switch to a station with nothing cached) → layout-matched skeleton,
 *   window/metric controls disabled.
 * - `refreshing`: data on screen while a fetch is in flight. With
 *   `previousChart`, the selected window has no data yet but the station's
 *   chart for the previous window stays on screen, dimmed, until the new
 *   one crossfades in (window switches never re-skeleton the page).
 * - `loaded`: data on screen, nothing in flight (a failed refresh with data
 *   kept is `loaded`; its status line says “Couldn’t update”).
 * - `empty`: one of the existing empty states.
 * - `error`: no data and the request failed (`request`) or the skeleton
 *   outlived `DASHBOARD_SKELETON_TIMEOUT_MS` (`timeout`) → error + Retry.
 */
export type DashboardLoadState =
    | { readonly kind: "loading" }
    | { readonly kind: "refreshing"; readonly previousChart: boolean }
    | { readonly kind: "loaded" }
    | { readonly kind: "empty"; readonly reason: DashboardEmptyKind }
    | { readonly kind: "error"; readonly reason: "request" | "timeout" };

/**
 * A skeleton is never permanent: after this long without data it is
 * replaced by the error state and Retry. The hosted client has no request
 * timeout of its own (plain `fetch`), so this is the Dashboard's bound.
 */
export const DASHBOARD_SKELETON_TIMEOUT_MS = 10_000;

/** The station's last plotted chart, kept to dim during a window switch. */
export interface DashboardRetainedChart {
    readonly station: DashboardStation;
    readonly window: DashboardWindow;
    readonly series: DashboardStationSeries;
}

export interface DashboardLoadInput {
    readonly station: DashboardStation;
    readonly view: DashboardViewState;
    /** A refresh of the selected station's data is in flight. */
    readonly fetching: boolean;
    /** Last chart shown (any station); only the selected station's counts. */
    readonly retainedChart: DashboardRetainedChart | null;
    /** The skeleton for this station has been up for the timeout. */
    readonly timedOut: boolean;
}

export interface DashboardLoad {
    readonly state: DashboardLoadState;
    /** The view to render (a timeout replaces a loading view with an error). */
    readonly view: DashboardViewState;
    /** Chart dimmed while the selected window loads (`refreshing` only). */
    readonly previousChart: DashboardRetainedChart | null;
}

const TIMED_OUT_VIEW: DashboardViewState = {
    status: { kind: "error", updatedAtMs: null },
    totalBytes: null,
    showDataCard: true,
    body: { kind: "error" },
    showConduits: false,
};

export function resolveDashboardLoad(input: DashboardLoadInput): DashboardLoad {
    const { view } = input;
    switch (view.body.kind) {
        case "empty":
            return {
                state: { kind: "empty", reason: view.body.empty },
                view,
                previousChart: null,
            };
        case "error":
            return {
                state: { kind: "error", reason: "request" },
                view,
                previousChart: null,
            };
        case "chart":
            return {
                state: input.fetching
                    ? { kind: "refreshing", previousChart: false }
                    : { kind: "loaded" },
                view,
                previousChart: null,
            };
        case "loading": {
            const retained =
                input.retainedChart?.station === input.station
                    ? input.retainedChart
                    : null;
            if (retained) {
                // Only the chart region waits: YOUR CONDUITS (live counts,
                // not per window) stays where it was.
                return {
                    state: { kind: "refreshing", previousChart: true },
                    view: { ...view, showConduits: true },
                    previousChart: retained,
                };
            }
            return input.timedOut
                ? {
                      state: { kind: "error", reason: "timeout" },
                      view: TIMED_OUT_VIEW,
                      previousChart: null,
                  }
                : { state: { kind: "loading" }, view, previousChart: null };
        }
    }
}

/** Window and metric controls wait for the first load of the station. */
export function dashboardControlsDisabled(state: DashboardLoadState): boolean {
    return state.kind === "loading";
}
