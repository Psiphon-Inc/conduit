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

/**
 * Pure Dashboard state rules: which status line, total and body (chart or
 * one of the empty states) the selected station shows. Inputs are already
 * truthful facts about each station; nothing here invents data.
 */

export type DashboardStation = "this-device" | "cloud";

export const DASHBOARD_STATIONS: readonly DashboardStation[] = [
    "this-device",
    "cloud",
];

/** Cloud data received longer ago than this, while not refreshing, is out of date. */
export const DASHBOARD_STALE_AFTER_MS = 5 * 60_000;
/**
 * Live (5m) polls every 10 s, so its data is out of date after one minute
 * without a successful refresh (six missed polls), not five.
 */
export const DASHBOARD_LIVE_STALE_AFTER_MS = 60_000;

export type ThisDeviceInput =
    | { readonly kind: "unsupported" }
    | {
          readonly kind: "supported";
          readonly status: "RUNNING" | "STOPPED" | "UNKNOWN";
          readonly series: DashboardStationSeries;
          readonly updatedAtMs: number | null;
      };

export type CloudStatsInput =
    | { readonly kind: "loading" }
    /** Bought, still being set up: no stats yet and nothing to request. */
    | { readonly kind: "provisioning" }
    | { readonly kind: "no-targets" }
    | {
          readonly kind: "error";
          readonly series: DashboardStationSeries | null;
          readonly generatedAtMs: number | null;
      }
    | {
          readonly kind: "ready";
          readonly series: DashboardStationSeries;
          /** Server snapshot time (`generated_at`), shown as “Updated …”. */
          readonly generatedAtMs: number;
          /** Device receipt time; staleness never compares server and device clocks. */
          readonly receivedAtMs: number;
          readonly fetching: boolean;
      };

export type CloudInput =
    | { readonly kind: "resolving" }
    | { readonly kind: "none" }
    | { readonly kind: "signed-out" }
    | {
          readonly kind: "owned";
          readonly running: boolean;
          readonly stats: CloudStatsInput;
      };

export type DashboardEmptyKind =
    | "device-off"
    | "device-unsupported"
    | "device-no-data"
    | "cloud-no-data"
    | "no-cloud"
    | "cloud-signed-out"
    | "cloud-unavailable";

export type DashboardStatus =
    | { readonly kind: "off" }
    | { readonly kind: "running"; readonly updatedAtMs: number | null }
    | { readonly kind: "updated"; readonly updatedAtMs: number }
    | { readonly kind: "stale"; readonly updatedAtMs: number }
    | { readonly kind: "error"; readonly updatedAtMs: number | null }
    | { readonly kind: "loading" };

export type DashboardBody =
    | { readonly kind: "chart"; readonly series: DashboardStationSeries }
    | { readonly kind: "empty"; readonly empty: DashboardEmptyKind }
    | { readonly kind: "loading" }
    | { readonly kind: "error" };

export interface DashboardViewState {
    /** `null` hides the status line (stand-alone empty cards). */
    readonly status: DashboardStatus | null;
    /** Bytes shared in the window; `null` shows a placeholder or hides it. */
    readonly totalBytes: number | null;
    /** Total, status, windows, metric and legend are shown in the Data card. */
    readonly showDataCard: boolean;
    readonly body: DashboardBody;
    /** YOUR CONDUITS is shown only beside a real chart. */
    readonly showConduits: boolean;
}

function standAlone(empty: DashboardEmptyKind): DashboardViewState {
    return {
        status: null,
        totalBytes: null,
        showDataCard: false,
        body: { kind: "empty", empty },
        showConduits: false,
    };
}

function withSeries(
    status: DashboardStatus,
    series: DashboardStationSeries,
    noData: DashboardEmptyKind,
): DashboardViewState {
    return series.hasHistory
        ? {
              status,
              totalBytes: series.totalBytes,
              showDataCard: true,
              body: { kind: "chart", series },
              showConduits: true,
          }
        : {
              status,
              totalBytes: 0,
              showDataCard: true,
              body: { kind: "empty", empty: noData },
              showConduits: false,
          };
}

export function resolveThisDeviceView(
    input: ThisDeviceInput,
): DashboardViewState {
    if (input.kind === "unsupported") {
        return standAlone("device-unsupported");
    }
    switch (input.status) {
        case "STOPPED":
            return withSeries({ kind: "off" }, input.series, "device-off");
        case "RUNNING":
            return withSeries(
                { kind: "running", updatedAtMs: input.updatedAtMs },
                input.series,
                "device-no-data",
            );
        case "UNKNOWN":
            return {
                status: { kind: "loading" },
                totalBytes: null,
                showDataCard: true,
                body: { kind: "loading" },
                showConduits: false,
            };
    }
}

export function resolveCloudView(
    input: CloudInput,
    nowMs: number,
    staleAfterMs: number = DASHBOARD_STALE_AFTER_MS,
): DashboardViewState {
    switch (input.kind) {
        case "none":
            return standAlone("no-cloud");
        case "signed-out":
            return standAlone("cloud-signed-out");
        case "resolving":
            return {
                status: { kind: "loading" },
                totalBytes: null,
                showDataCard: true,
                body: { kind: "loading" },
                showConduits: false,
            };
        case "owned":
            break;
    }
    const stats = input.stats;
    switch (stats.kind) {
        case "loading":
            return {
                status: { kind: "loading" },
                totalBytes: null,
                showDataCard: true,
                body: { kind: "loading" },
                showConduits: false,
            };
        case "provisioning":
            // Not a request (it can last minutes), so never a skeleton: the
            // station truthfully has no data yet. No status line: it is
            // neither running nor refreshing.
            return {
                status: null,
                totalBytes: 0,
                showDataCard: true,
                body: { kind: "empty", empty: "cloud-no-data" },
                showConduits: false,
            };
        case "no-targets":
            return standAlone("cloud-unavailable");
        case "error":
            if (stats.series) {
                return withSeries(
                    { kind: "error", updatedAtMs: stats.generatedAtMs },
                    stats.series,
                    "cloud-no-data",
                );
            }
            return {
                status: { kind: "error", updatedAtMs: null },
                totalBytes: null,
                showDataCard: true,
                body: { kind: "error" },
                showConduits: false,
            };
        case "ready": {
            const stale =
                !stats.fetching && nowMs - stats.receivedAtMs > staleAfterMs;
            const status: DashboardStatus = stale
                ? { kind: "stale", updatedAtMs: stats.generatedAtMs }
                : input.running
                  ? { kind: "running", updatedAtMs: stats.generatedAtMs }
                  : { kind: "updated", updatedAtMs: stats.generatedAtMs };
            return withSeries(status, stats.series, "cloud-no-data");
        }
    }
}

/**
 * Station shown when no valid choice is stored: This Device where it can
 * run, otherwise Cloud (whose empty state explains how to get one).
 */
export function defaultDashboardStation(
    thisDeviceSupported: boolean,
): DashboardStation {
    return thisDeviceSupported ? "this-device" : "cloud";
}

/** Maps legacy stored station IDs (`local`/`hosted`) to the 2.6 IDs. */
export function parseStoredDashboardStation(
    value: unknown,
): DashboardStation | null {
    if (value === "local" || value === "this-device") return "this-device";
    if (value === "hosted" || value === "cloud") return "cloud";
    return null;
}

/** First four characters of a Conduit ID, as the existing ProxyID display. */
export function shortConduitId(id: string): string {
    return id.slice(0, 4);
}
