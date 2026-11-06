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
 * Traffic a Cloud row's Conduit ID serves (its conduits' `traffic_scope`):
 * `personal` or `public`, or `mixed` when the one ID has conduits of both
 * scopes. Each Cloud conduit normally has its own ID and one scope, so a
 * Cloud station (a Personal and a Public conduit) is two rows, one of each.
 */
export type DashboardConduitScope = "personal" | "public" | "mixed";

/**
 * One YOUR CONDUITS row: one Conduit ID (proxy ID) with its Personal and
 * Public scopes merged. This Device is one row;
 * each Cloud conduit is one row. Rows carry no station name: the UI labels them LOCAL / CLOUD by `station`.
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
    /**
     * Cloud rows: the scope the ID serves (`cloudConduitScopes`); `null`
     * when the snapshot gives none, and for This Device (it always serves
     * both scopes and shows the split instead).
     */
    readonly scope: DashboardConduitScope | null;
    /**
     * Why `connected` is unknown when the cause is permanent, not loading:
     * `shared-scope` = the hosted stats API only reports this Cloud ID's
     * scope summed with another ID of the same scope (see
     * `resolveCloudLiveAttribution`), so no per-station count exists.
     */
    readonly unavailable: "shared-scope" | null;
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
            scope: null,
            unavailable: null,
        },
    ];
}

/** Hosted stats segment a Cloud conduit's traffic is summed into. */
export type CloudStatsScope = "personal" | "public";

/**
 * How the hosted stats API (HCB `api/stats/service.go`,
 * `listActiveHostedConduits` + `liveForSelection`, same for summary/recent)
 * answers for a Cloud stats target, derived from the same facts it uses:
 * the account's **active** conduits with a `proxy_id` and their
 * `traffic_scope`.
 *
 * - `account`: every endpoint sums **all** active hosted conduits of the
 *   account — personal-scope conduits (both of their segments) into the
 *   Personal segment, every other scope into Public; `proxy_id` only
 *   authorizes. One live response describes the whole account.
 * - `per-proxy`: some `proxy_id` is active under two different raw
 *   `traffic_scope` values (HCB `hasSharedProxyScopes`), or there are no
 *   active conduits: the API answers with the selected proxy's own stats,
 *   so a per-ID live response is genuinely that ID's.
 */
export interface CloudLiveAttribution {
    readonly mode: "account" | "per-proxy";
    /** Active distinct IDs → the segment HCB sums them into. */
    readonly scopeById: ReadonlyMap<string, CloudStatsScope>;
    /** Active distinct IDs per segment. */
    readonly idsPerScope: Readonly<Record<CloudStatsScope, number>>;
}

export function resolveCloudLiveAttribution(
    conduits: readonly ConduitView[],
): CloudLiveAttribution {
    const rawScopeById = new Map<string, string>();
    let sharedProxyScopes = false;
    for (const conduit of conduits) {
        if (conduit.status !== "active" || !conduit.proxy_id) continue;
        // HCB compares the raw scope string (an absent scope is "").
        const raw = conduit.traffic_scope ?? "";
        const seen = rawScopeById.get(conduit.proxy_id);
        if (seen !== undefined && seen !== raw) sharedProxyScopes = true;
        if (seen === undefined) rawScopeById.set(conduit.proxy_id, raw);
    }
    const scopeById = new Map<string, CloudStatsScope>();
    const idsPerScope = { personal: 0, public: 0 };
    for (const [id, raw] of rawScopeById) {
        const scope: CloudStatsScope =
            raw === "personal" ? "personal" : "public";
        scopeById.set(id, scope);
        idsPerScope[scope] += 1;
    }
    return {
        mode:
            sharedProxyScopes || scopeById.size === 0 ? "per-proxy" : "account",
        scopeById,
        idsPerScope,
    };
}

/**
 * The scope each Cloud Conduit ID serves: its active conduits' known
 * `traffic_scope`s (all of its conduits when none is active), `mixed`
 * when they differ, `null` when none is known.
 */
export function cloudConduitScopes(
    conduits: readonly ConduitView[],
): ReadonlyMap<string, DashboardConduitScope | null> {
    const active = new Set(
        conduits
            .filter((conduit) => conduit.status === "active")
            .map((conduit) => conduit.proxy_id),
    );
    const known = new Map<string, Set<"personal" | "public">>();
    for (const conduit of conduits) {
        const scopes = known.get(conduit.proxy_id) ?? new Set();
        known.set(conduit.proxy_id, scopes);
        if (active.has(conduit.proxy_id) && conduit.status !== "active")
            continue;
        if (conduit.traffic_scope) scopes.add(conduit.traffic_scope);
    }
    const result = new Map<string, DashboardConduitScope | null>();
    for (const [id, scopes] of known) {
        result.set(id, scopes.size > 1 ? "mixed" : ([...scopes][0] ?? null));
    }
    return result;
}

/**
 * Cloud: one row per distinct conduit `proxy_id`, in the snapshot's display
 * order (first occurrence wins). Conduits without a `traffic_scope` are rows
 * too. Counts never invent per-station numbers
 * (`resolveCloudLiveAttribution`):
 *
 * - `account` mode: the one account live response (`accountLive`, the
 *   stats session's selected target) holds only per-segment sums. An active
 *   ID that is the **only** active ID of its segment shows that segment's
 *   `connected_users` (exactly its own count); an ID sharing its segment
 *   with another active ID shows “–” (`unavailable: "shared-scope"`). An ID
 *   that is not active is not in the sums: unknown (“–”).
 * - `per-proxy` mode: each ID's own live response (`liveByProxyId.get(id)`,
 *   whose `stationId` must equal the ID) — the server's
 *   `segments.total.connected_users` and its split; without one, “–”.
 */
export function buildCloudConduitRows(input: {
    readonly conduits: readonly ConduitView[];
    /** Account-wide live response (selected target); `account` mode. */
    readonly accountLive: DashboardLiveData | null;
    /** Each ID's own live response; `per-proxy` mode only. */
    readonly liveByProxyId: ReadonlyMap<string, DashboardLiveData>;
}): DashboardConduitRow[] {
    const attribution = resolveCloudLiveAttribution(input.conduits);
    const scopeById = cloudConduitScopes(input.conduits);
    const rows: DashboardConduitRow[] = [];
    const seen = new Set<string>();
    for (const conduit of input.conduits) {
        const id = conduit.proxy_id;
        // A second conduit entry for the same ID is the same row.
        if (seen.has(id)) continue;
        seen.add(id);
        const base = {
            key: id,
            testID: dashboardHostedConduitTestId(rows.length + 1),
            station: "cloud" as const,
            id,
            scope: scopeById.get(id) ?? null,
        };
        if (attribution.mode === "account") {
            const scope = attribution.scopeById.get(id);
            const sole =
                scope !== undefined && attribution.idsPerScope[scope] === 1;
            rows.push({
                ...base,
                connected:
                    sole && input.accountLive
                        ? nonNegativeCount(
                              input.accountLive.segments[scope].connectedUsers,
                          )
                        : null,
                scopes: null,
                unavailable:
                    scope !== undefined && !sole ? "shared-scope" : null,
            });
            continue;
        }
        const live = input.liveByProxyId.get(id);
        const measured = live && live.stationId === id ? live : null;
        rows.push({
            ...base,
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
            unavailable: null,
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

/**
 * YOUR CONDUITS lists **all** of the user's conduits whatever the This
 * Device / Cloud selector shows: the LOCAL row
 * first (only where this device runs a local station), then every Cloud row
 * in display order (only with a hosted session). The selector drives the
 * Data shared card only.
 */
export function buildDashboardConduitRows(input: {
    readonly local: Parameters<typeof buildThisDeviceConduitRows>[0] | null;
    readonly cloud: Parameters<typeof buildCloudConduitRows>[0] | null;
}): DashboardConduitRow[] {
    return [
        ...(input.local ? buildThisDeviceConduitRows(input.local) : []),
        ...(input.cloud ? buildCloudConduitRows(input.cloud) : []),
    ];
}

/**
 * YOUR CONDUITS placeholder rows, one per row the list will show:
 * LOCAL (when this device has a local station) then one CLOUD per distinct
 * Cloud conduit ID — the same count and order as the real rows.
 */
export function skeletonConduitRowKinds(input: {
    readonly hasLocal: boolean;
    readonly cloudConduitIds: readonly string[];
}): DashboardStation[] {
    return [
        ...(input.hasLocal ? (["this-device"] as const) : []),
        ...Array.from(new Set(input.cloudConduitIds), () => "cloud" as const),
    ];
}

/**
 * YOUR CONDUITS waits (skeleton) only while **no** row has any data: the
 * LOCAL row has data once the native status is known; a CLOUD row once its
 * count is known or known to be unavailable, or at once when no Cloud live
 * data can arrive (stats disabled). With no rows yet, it waits while the
 * hosted session is still resolving (Cloud rows may follow).
 */
export function conduitRowsWaiting(input: {
    readonly rows: readonly DashboardConduitRow[];
    readonly localStatusKnown: boolean;
    readonly cloudResolving: boolean;
    readonly cloudLiveExpected: boolean;
}): boolean {
    if (input.rows.length === 0) return input.cloudResolving;
    return !input.rows.some((row) =>
        row.station === "this-device"
            ? input.localStatusKnown
            : !input.cloudLiveExpected ||
              row.connected !== null ||
              row.unavailable !== null,
    );
}
