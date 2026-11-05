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
import {
    buildCloudConduitRows,
    buildDashboardConduitRows,
    buildThisDeviceConduitRows,
    cloudConduitScopes,
    conduitRowsWaiting,
    liveDataByProxyId,
    resolveCloudLiveAttribution,
    skeletonConduitRowKinds,
} from "@/src/hosted/dashboard/dashboardConduitRows";
import type { DashboardLiveData } from "@/src/hosted/dashboard/transforms";

const LOCAL_ID = "local-proxy-id";

function conduit(
    proxyId: string,
    extra: Partial<ConduitView> = {},
): ConduitView {
    return {
        conduit_id: `conduit-${proxyId}`,
        proxy_id: proxyId,
        status: "active",
        ...extra,
    };
}

function segment(connectedUsers: number) {
    return {
        connectedUsers,
        connectingUsers: 0,
        bytesUpTotal: 0,
        bytesDownTotal: 0,
    };
}

function live(
    stationId: string,
    personal: number,
    publicUsers: number,
    total = personal + publicUsers,
): DashboardLiveData {
    return {
        generatedAt: "2026-10-28T12:00:00Z",
        stationId,
        announcing: 0,
        segments: {
            personal: segment(personal),
            public: segment(publicUsers),
            total: segment(total),
        },
        personalRegionActivity: [],
        publicRegionActivity: [],
    };
}

describe("This Device row (local-only)", () => {
    test("both scopes of the one local ID are one row with the summed count", () => {
        expect(
            buildThisDeviceConduitRows({
                id: LOCAL_ID,
                running: true,
                personalConnected: 4,
                publicConnected: 18,
            }),
        ).toEqual([
            {
                key: LOCAL_ID,
                testID: "dash-conduit-local",
                station: "this-device",
                id: LOCAL_ID,
                connected: 22,
                scopes: { personal: 4, public: 18 },
                scope: null,
                unavailable: null,
            },
        ]);
    });

    test("not running reads 0 in both scopes, whatever the gauges hold", () => {
        const [row] = buildThisDeviceConduitRows({
            id: LOCAL_ID,
            running: false,
            personalConnected: 3,
            publicConnected: 9,
        });
        expect(row.connected).toBe(0);
        expect(row.scopes).toEqual({ personal: 0, public: 0 });
    });

    test("unknown ID keeps one row with a positional key", () => {
        const [row] = buildThisDeviceConduitRows({
            id: null,
            running: true,
            personalConnected: -2,
            publicConnected: 2.6,
        });
        expect(row).toMatchObject({
            key: "this-device",
            id: null,
            connected: 3,
            scopes: { personal: 0, public: 3 },
        });
    });
});

describe("Cloud live attribution (HCB stats aggregation)", () => {
    test("distinct IDs with one scope each: the account mode", () => {
        const attribution = resolveCloudLiveAttribution([
            conduit("p", { traffic_scope: "personal" }),
            conduit("u", { traffic_scope: "public" }),
            conduit("v", { traffic_scope: "public" }),
            conduit("x"),
            // Not active: not in HCB's sums.
            conduit("s", { traffic_scope: "personal", status: "suspended" }),
        ]);
        expect(attribution.mode).toBe("account");
        expect([...attribution.scopeById]).toEqual([
            ["p", "personal"],
            ["u", "public"],
            ["v", "public"],
            ["x", "public"],
        ]);
        expect(attribution.idsPerScope).toEqual({ personal: 1, public: 3 });
    });

    test('one ID active under two scopes (raw strings, absent = ""): per proxy', () => {
        expect(
            resolveCloudLiveAttribution([
                conduit("a", { traffic_scope: "personal" }),
                conduit("a", { traffic_scope: "public" }),
            ]).mode,
        ).toBe("per-proxy");
        expect(
            resolveCloudLiveAttribution([
                conduit("a", { traffic_scope: "public" }),
                conduit("a"),
            ]).mode,
        ).toBe("per-proxy");
        // A duplicate with the same scope is not shared.
        expect(
            resolveCloudLiveAttribution([
                conduit("a", { traffic_scope: "public" }),
                conduit("a", { traffic_scope: "public" }),
            ]).mode,
        ).toBe("account");
        // An inactive duplicate does not count.
        expect(
            resolveCloudLiveAttribution([
                conduit("a", { traffic_scope: "public" }),
                conduit("a", {
                    traffic_scope: "personal",
                    status: "suspended",
                }),
            ]).mode,
        ).toBe("account");
    });

    test("no active conduit: per proxy (HCB answers for the selected proxy)", () => {
        expect(
            resolveCloudLiveAttribution([
                conduit("a", { status: "provisioning" }),
            ]).mode,
        ).toBe("per-proxy");
    });
});

describe("Cloud row scope (the Personal / Public pill)", () => {
    test("a Cloud station is two IDs, one per scope: one pill each", () => {
        expect([
            ...cloudConduitScopes([
                conduit("cloud-a", { traffic_scope: "personal" }),
                conduit("cloud-b", { traffic_scope: "public" }),
            ]),
        ]).toEqual([
            ["cloud-a", "personal"],
            ["cloud-b", "public"],
        ]);
    });

    test("one ID with active conduits of both scopes is mixed", () => {
        expect(
            cloudConduitScopes([
                conduit("a", { traffic_scope: "personal" }),
                conduit("a", { traffic_scope: "public" }),
            ]).get("a"),
        ).toBe("mixed");
    });

    test("an inactive conduit does not change an active ID's scope", () => {
        expect(
            cloudConduitScopes([
                conduit("a", { traffic_scope: "public" }),
                conduit("a", {
                    traffic_scope: "personal",
                    status: "suspended",
                }),
            ]).get("a"),
        ).toBe("public");
        // With nothing active, every listed conduit counts.
        expect(
            cloudConduitScopes([
                conduit("b", {
                    traffic_scope: "personal",
                    status: "provisioning",
                }),
            ]).get("b"),
        ).toBe("personal");
    });

    test("no scope in the snapshot: null (no pill), never a guess", () => {
        const scopes = cloudConduitScopes([
            conduit("a"),
            conduit("b", { role: "common" }),
            conduit("c", { traffic_scope: "public" }),
            conduit("c"),
        ]);
        expect(scopes.get("a")).toBeNull();
        expect(scopes.get("b")).toBeNull();
        // A missing scope beside a known one leaves the known one.
        expect(scopes.get("c")).toBe("public");
    });

    test("rows carry their ID's scope", () => {
        const rows = buildCloudConduitRows({
            conduits: [
                conduit("a", { traffic_scope: "personal" }),
                conduit("a", { traffic_scope: "public" }),
                conduit("b"),
            ],
            accountLive: null,
            liveByProxyId: new Map(),
        });
        expect(rows.map((row) => [row.id, row.scope])).toEqual([
            ["a", "mixed"],
            ["b", null],
        ]);
    });
});

describe("Cloud rows", () => {
    test("one personal + one public ID: each row is exactly its scope's segment", () => {
        const rows = buildCloudConduitRows({
            conduits: [
                conduit("cloud-a", {
                    traffic_scope: "personal",
                    ryve_claim: { version: 1, key: "k", default_name: "Maple" },
                }),
                conduit("cloud-b", { traffic_scope: "public" }),
            ],
            // The account response (whichever ID was asked): sums per scope.
            accountLive: live("cloud-a", 35, 52),
            liveByProxyId: new Map(),
        });
        expect(rows).toEqual([
            {
                key: "cloud-a",
                testID: "dash-conduit-hosted-1",
                station: "cloud",
                id: "cloud-a",
                connected: 35,
                scopes: null,
                scope: "personal",
                unavailable: null,
            },
            {
                key: "cloud-b",
                testID: "dash-conduit-hosted-2",
                station: "cloud",
                id: "cloud-b",
                connected: 52,
                scopes: null,
                scope: "public",
                unavailable: null,
            },
        ]);
        // No name lookup: `default_name` unused.
        expect(rows[0]).not.toHaveProperty("name");
    });

    test("two public IDs share the Public sum: both “–” (unavailable); the sole personal ID is exact", () => {
        const rows = buildCloudConduitRows({
            conduits: [
                conduit("cloud-p", { traffic_scope: "personal" }),
                conduit("cloud-u", { traffic_scope: "public" }),
                conduit("cloud-v", { traffic_scope: "public" }),
            ],
            accountLive: live("cloud-u", 4, 61),
            // Per-ID responses are ignored in account mode (they repeat it).
            liveByProxyId: liveDataByProxyId([live("cloud-v", 4, 61)]),
        });
        expect(
            rows.map((row) => [row.id, row.connected, row.unavailable]),
        ).toEqual([
            ["cloud-p", 4, null],
            ["cloud-u", null, "shared-scope"],
            ["cloud-v", null, "shared-scope"],
        ]);
    });

    test("a conduit without a scope is summed into Public, as HCB does", () => {
        const rows = buildCloudConduitRows({
            conduits: [
                conduit("cloud-p", { traffic_scope: "personal" }),
                conduit("cloud-x"),
            ],
            accountLive: live("cloud-p", 2, 9),
            liveByProxyId: new Map(),
        });
        expect(rows.map((row) => [row.id, row.connected])).toEqual([
            ["cloud-p", 2],
            ["cloud-x", 9],
        ]);
    });

    test("no account live response yet (or it failed): every row unknown, not unavailable", () => {
        const rows = buildCloudConduitRows({
            conduits: [
                conduit("cloud-a", { traffic_scope: "personal" }),
                conduit("cloud-b", { traffic_scope: "public" }),
            ],
            accountLive: null,
            liveByProxyId: new Map(),
        });
        expect(
            rows.map((row) => [row.connected, row.scopes, row.unavailable]),
        ).toEqual([
            [null, null, null],
            [null, null, null],
        ]);
    });

    test("an inactive conduit is not in the sums: unknown", () => {
        const rows = buildCloudConduitRows({
            conduits: [
                conduit("cloud-a", { traffic_scope: "personal" }),
                conduit("cloud-b", {
                    traffic_scope: "public",
                    status: "provisioning",
                }),
            ],
            accountLive: live("cloud-a", 3, 0),
            liveByProxyId: new Map(),
        });
        expect(
            rows.map((row) => [row.id, row.connected, row.unavailable]),
        ).toEqual([
            ["cloud-a", 3, null],
            ["cloud-b", null, null],
        ]);
    });

    test("shared-scope mode: each row shows its own per-proxy response (server total and split)", () => {
        // `cloud-a` is active under both scopes → HCB answers per proxy.
        const rows = buildCloudConduitRows({
            conduits: [
                conduit("cloud-a", { traffic_scope: "personal" }),
                conduit("cloud-a", { traffic_scope: "public" }),
                conduit("cloud-b", { traffic_scope: "public" }),
                conduit("cloud-c", { traffic_scope: "public" }),
            ],
            accountLive: live("cloud-a", 3, 5, 7),
            liveByProxyId: liveDataByProxyId([
                live("cloud-a", 3, 5, 7),
                live("cloud-b", 0, 11),
            ]),
        });
        expect(
            rows.map((row) => [
                row.testID,
                row.connected,
                row.scopes,
                row.unavailable,
            ]),
        ).toEqual([
            // The server total is authoritative (never a client sum).
            ["dash-conduit-hosted-1", 7, { personal: 3, public: 5 }, null],
            ["dash-conduit-hosted-2", 11, { personal: 0, public: 11 }, null],
            // No own response: unknown, never another ID's numbers.
            ["dash-conduit-hosted-3", null, null, null],
        ]);
    });

    test("shared-scope mode: a response filed under another ID is not used", () => {
        const rows = buildCloudConduitRows({
            conduits: [
                conduit("cloud-a", { traffic_scope: "personal" }),
                conduit("cloud-a", { traffic_scope: "public" }),
                conduit("cloud-b"),
            ],
            accountLive: null,
            liveByProxyId: new Map([["cloud-b", live("cloud-a", 1, 1)]]),
        });
        expect(rows.map((row) => row.connected)).toEqual([null, null]);
    });

    test("no conduits → no rows", () => {
        expect(
            buildCloudConduitRows({
                conduits: [],
                accountLive: null,
                liveByProxyId: new Map(),
            }),
        ).toEqual([]);
    });
});

describe("all conduits, whatever the selector", () => {
    const LOCAL = {
        id: LOCAL_ID,
        running: true,
        personalConnected: 4,
        publicConnected: 18,
    };
    const CLOUD = {
        conduits: [
            conduit("cloud-a", { traffic_scope: "personal" as const }),
            conduit("cloud-b", { traffic_scope: "public" as const }),
        ],
        accountLive: live("cloud-a", 35, 52),
        liveByProxyId: new Map<string, DashboardLiveData>(),
    };

    test("LOCAL first, then every Cloud ID in display order, each with its own value", () => {
        expect(
            buildDashboardConduitRows({ local: LOCAL, cloud: CLOUD }).map(
                (row) => [row.testID, row.connected],
            ),
        ).toEqual([
            ["dash-conduit-local", 22],
            ["dash-conduit-hosted-1", 35],
            ["dash-conduit-hosted-2", 52],
        ]);
    });

    test("signed out / no Cloud: only LOCAL; no local station (web/iOS): only CLOUD", () => {
        expect(
            buildDashboardConduitRows({ local: LOCAL, cloud: null }).map(
                (row) => row.testID,
            ),
        ).toEqual(["dash-conduit-local"]);
        expect(
            buildDashboardConduitRows({ local: null, cloud: CLOUD }).map(
                (row) => row.testID,
            ),
        ).toEqual(["dash-conduit-hosted-1", "dash-conduit-hosted-2"]);
    });

    test("skeleton rows: LOCAL + one per distinct Cloud ID, in the real order", () => {
        expect(
            skeletonConduitRowKinds({
                hasLocal: true,
                cloudConduitIds: ["a", "b", "a"],
            }),
        ).toEqual(["this-device", "cloud", "cloud"]);
        expect(
            skeletonConduitRowKinds({ hasLocal: false, cloudConduitIds: [] }),
        ).toEqual([]);
        expect(
            skeletonConduitRowKinds({ hasLocal: true, cloudConduitIds: [] }),
        ).toEqual(["this-device"]);
    });

    test("rows wait only while no row has any data", () => {
        const pending = buildDashboardConduitRows({
            local: LOCAL,
            cloud: { ...CLOUD, accountLive: null },
        });
        const base = {
            rows: pending,
            localStatusKnown: false,
            cloudResolving: false,
            cloudLiveExpected: true,
        };
        expect(conduitRowsWaiting(base)).toBe(true);
        // The LOCAL status alone is data: Cloud rows read “–” until theirs.
        expect(conduitRowsWaiting({ ...base, localStatusKnown: true })).toBe(
            false,
        );
        // One Cloud row with a count is data.
        expect(
            conduitRowsWaiting({
                ...base,
                rows: buildDashboardConduitRows({ local: LOCAL, cloud: CLOUD }),
            }),
        ).toBe(false);
        // A row known to be unavailable is data too.
        expect(
            conduitRowsWaiting({
                ...base,
                rows: buildDashboardConduitRows({
                    local: null,
                    cloud: {
                        ...CLOUD,
                        accountLive: null,
                        conduits: [
                            conduit("u", { traffic_scope: "public" }),
                            conduit("v", { traffic_scope: "public" }),
                        ],
                    },
                }),
            }),
        ).toBe(false);
        // No Cloud stats can arrive: Cloud rows do not hold the skeleton.
        expect(
            conduitRowsWaiting({
                ...base,
                rows: buildDashboardConduitRows({
                    local: null,
                    cloud: { ...CLOUD, accountLive: null },
                }),
                cloudLiveExpected: false,
            }),
        ).toBe(false);
        // No rows yet: wait while the hosted session resolves.
        expect(
            conduitRowsWaiting({ ...base, rows: [], cloudResolving: true }),
        ).toBe(true);
        expect(conduitRowsWaiting({ ...base, rows: [] })).toBe(false);
    });
});

describe("liveDataByProxyId", () => {
    test("files each response under the ID it describes, first wins, skips empties", () => {
        const first = live("cloud-a", 1, 0);
        const map = liveDataByProxyId([
            undefined,
            first,
            null,
            live("cloud-a", 9, 9),
            live("cloud-b", 0, 2),
        ]);
        expect([...map.keys()]).toEqual(["cloud-a", "cloud-b"]);
        expect(map.get("cloud-a")).toBe(first);
    });
});
