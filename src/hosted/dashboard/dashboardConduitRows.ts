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
import type { ConduitView } from "@/src/hosted/contracts";
import type { DashboardStation } from "@/src/hosted/dashboard/dashboardViewState";
import type { DashboardLiveData } from "@/src/hosted/dashboard/transforms";

/** People connected right now to one Conduit ID, split by traffic scope. */
export interface DashboardConduitScopeCounts {
    readonly personal: number;
    readonly public: number;
}

/**
 * One YOUR CONDUITS row: one Conduit ID (proxy ID) with its Personal and
 * Public scopes merged. This Device is one row;
 * each Cloud conduit is one row. Rows carry no station name (decision
 * 2026-10-28): the UI labels them LOCAL / CLOUD by `station`.
 */
export interface DashboardConduitRow {
    /** React key: the Conduit ID, or a positional key while it is unknown. */
    readonly key: string;
    /**
     * Test ID of the row (`dash-conduit-local`, `dash-conduit-hosted-{n}`
     * from 1 in display order); the badge appends `-identicon`/`-orb`.
     */
    readonly testID: string;
    readonly station: DashboardStation;
    /** Full Conduit ID; the UI shows only its first four characters. */
    readonly id: string | null;
    /** Connected now across both scopes of this ID; `null` while unknown. */
    readonly connected: number | null;
    /** The per-scope split behind `connected`; `null` while unknown. */
    readonly scopes: DashboardConduitScopeCounts | null;
}

/** Test ID of the This Device row. */
export const DASHBOARD_CONDUIT_LOCAL_TEST_ID = "dash-conduit-local";

/** Test ID of the `position`-th Cloud row (1-based, display order). */
export function dashboardHostedConduitTestId(position: number): string {
    return `dash-conduit-hosted-${position}`;
}

function nonNegativeCount(value: number): number {
    return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

/**
 * This Device is one Conduit ID (the local key pair's `getProxyId`) serving
 * both scopes, so it is exactly one row. Its count is the sum of the native
 * personal and common connected-client gauges: they count current client
 * connections of two disjoint compartments, so the sum is the station's
 * current connections (not de-duplicated people — nothing on the device
 * identifies people). Not running → 0 in both scopes.
 */
export function buildThisDeviceConduitRows(input: {
    readonly id: string | null;
    readonly running: boolean;
    readonly personalConnected: number;
    readonly publicConnected: number;
}): DashboardConduitRow[] {
    const scopes: DashboardConduitScopeCounts = input.running
        ? {
              personal: nonNegativeCount(input.personalConnected),
              public: nonNegativeCount(input.publicConnected),
          }
        : { personal: 0, public: 0 };
    return [
        {
            key: input.id ?? "this-device",
            testID: DASHBOARD_CONDUIT_LOCAL_TEST_ID,
            station: "this-device",
            id: input.id,
            connected: scopes.personal + scopes.public,
            scopes,
        },
    ];
}

/**
 * Cloud: one row per distinct conduit `proxy_id`, in the snapshot's display
 * order (first occurrence wins). Conduits without a `traffic_scope` are rows
 * too — the row no longer depends on the scope.
 *
 * Counts come only from a live response **for that ID**
 * (`liveByProxyId.get(id)`, whose `stationId` must equal the ID): the row's
 * number is the server's own `segments.total.connected_users` for the ID
 * (never a client-side sum that could count one person twice), and the split
 * is its `personal` / `public` segments. An ID without such a response shows
 * “–” (unknown), never another conduit's numbers.
 */
export function buildCloudConduitRows(input: {
    readonly conduits: readonly ConduitView[];
    readonly liveByProxyId: ReadonlyMap<string, DashboardLiveData>;
}): DashboardConduitRow[] {
    const rows: DashboardConduitRow[] = [];
    const indexById = new Map<string, number>();
    for (const conduit of input.conduits) {
        const id = conduit.proxy_id;
        // A second conduit entry for the same ID is the same row.
        if (indexById.has(id)) continue;
        const live = input.liveByProxyId.get(id);
        const measured = live && live.stationId === id ? live : null;
        indexById.set(id, rows.length);
        rows.push({
            key: id,
            testID: dashboardHostedConduitTestId(rows.length + 1),
            station: "cloud",
            id,
            connected: measured
                ? nonNegativeCount(measured.segments.total.connectedUsers)
                : null,
            scopes: measured
                ? {
                      personal: nonNegativeCount(
                          measured.segments.personal.connectedUsers,
                      ),
                      public: nonNegativeCount(
                          measured.segments.public.connectedUsers,
                      ),
                  }
                : null,
        });
    }
    return rows;
}

/**
 * Live responses keyed by the Conduit ID they describe. A response is only
 * filed under its own `stationId`, so a fallback target can never lend its
 * numbers to another conduit.
 */
export function liveDataByProxyId(
    responses: readonly (DashboardLiveData | null | undefined)[],
): ReadonlyMap<string, DashboardLiveData> {
    const map = new Map<string, DashboardLiveData>();
    for (const response of responses) {
        if (response && !map.has(response.stationId)) {
            map.set(response.stationId, response);
        }
    }
    return map;
}

/** Cloud placeholder rows when no Conduit ID is known yet (a purchase deploys two). */
export const DASHBOARD_SKELETON_CLOUD_ROWS = 2;

/**
 * YOUR CONDUITS placeholder rows while the station loads: one per
 * known Conduit ID, as the real rows will be — This Device is one ID; Cloud
 * one per distinct conduit `proxy_id` of the snapshot, else two.
 */
export function skeletonConduitRowCount(input: {
    readonly station: DashboardStation;
    readonly cloudConduitIds: readonly string[];
}): number {
    if (input.station === "this-device") return 1;
    const distinct = new Set(input.cloudConduitIds).size;
    return distinct > 0 ? distinct : DASHBOARD_SKELETON_CLOUD_ROWS;
}
