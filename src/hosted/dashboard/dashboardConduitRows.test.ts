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
    buildThisDeviceConduitRows,
    liveDataByProxyId,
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
                name: "Kitchen phone",
                running: true,
                personalConnected: 4,
                publicConnected: 18,
            }),
        ).toEqual([
            {
                key: LOCAL_ID,
                testID: "dash-conduit-local",
                station: "this-device",
                name: "Kitchen phone",
                id: LOCAL_ID,
                connected: 22,
                scopes: { personal: 4, public: 18 },
            },
        ]);
    });

    test("not running reads 0 in both scopes, whatever the gauges hold", () => {
        const [row] = buildThisDeviceConduitRows({
            id: LOCAL_ID,
            name: null,
            running: false,
            personalConnected: 3,
            publicConnected: 9,
        });
        expect(row.connected).toBe(0);
        expect(row.scopes).toEqual({ personal: 0, public: 0 });
    });

    test("unknown ID keeps one row with a positional key; blank names fall back", () => {
        const [row] = buildThisDeviceConduitRows({
            id: null,
            name: "   ",
            running: true,
            personalConnected: -2,
            publicConnected: 2.6,
        });
        expect(row).toMatchObject({
            key: "this-device",
            id: null,
            name: null,
            connected: 3,
            scopes: { personal: 0, public: 3 },
        });
    });
});

describe("Cloud rows", () => {
    test("two Cloud IDs are two rows, in snapshot order, each with its own live numbers", () => {
        const rows = buildCloudConduitRows({
            conduits: [
                conduit("cloud-a", {
                    traffic_scope: "personal",
                    ryve_claim: { version: 1, key: "k", default_name: "Maple" },
                }),
                conduit("cloud-b", { traffic_scope: "public" }),
            ],
            liveByProxyId: liveDataByProxyId([
                live("cloud-a", 35, 0),
                live("cloud-b", 0, 52),
            ]),
        });
        expect(rows).toEqual([
            {
                key: "cloud-a",
                testID: "dash-conduit-hosted-1",
                station: "cloud",
                name: "Maple",
                id: "cloud-a",
                connected: 35,
                scopes: { personal: 35, public: 0 },
            },
            {
                key: "cloud-b",
                testID: "dash-conduit-hosted-2",
                station: "cloud",
                name: null,
                id: "cloud-b",
                connected: 52,
                scopes: { personal: 0, public: 52 },
            },
        ]);
    });

    test("one ID serving both scopes is one row; the count is the server's total for the ID", () => {
        // The server total is authoritative (it may de-duplicate people
        // present in both scopes); it is never replaced by a client sum.
        const rows = buildCloudConduitRows({
            conduits: [
                conduit("cloud-a", { traffic_scope: "personal" }),
                conduit("cloud-a", {
                    traffic_scope: "public",
                    ryve_claim: { version: 1, key: "k", default_name: "Oak" },
                }),
            ],
            liveByProxyId: liveDataByProxyId([live("cloud-a", 3, 5, 7)]),
        });
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            key: "cloud-a",
            testID: "dash-conduit-hosted-1",
            name: "Oak",
            connected: 7,
            scopes: { personal: 3, public: 5 },
        });
    });

    test("a missing or unknown traffic scope is still a row", () => {
        const rows = buildCloudConduitRows({
            conduits: [conduit("cloud-x")],
            liveByProxyId: liveDataByProxyId([live("cloud-x", 1, 2)]),
        });
        expect(rows).toEqual([
            expect.objectContaining({
                id: "cloud-x",
                connected: 3,
                scopes: { personal: 1, public: 2 },
            }),
        ]);
    });

    test("an ID without its own live response is unknown, never another ID's numbers", () => {
        const rows = buildCloudConduitRows({
            conduits: [conduit("cloud-a"), conduit("cloud-b")],
            liveByProxyId: liveDataByProxyId([live("cloud-a", 4, 0)]),
        });
        expect(rows.map((row) => [row.id, row.connected, row.scopes])).toEqual([
            ["cloud-a", 4, { personal: 4, public: 0 }],
            ["cloud-b", null, null],
        ]);
    });

    test("no conduits → no rows", () => {
        expect(
            buildCloudConduitRows({ conduits: [], liveByProxyId: new Map() }),
        ).toEqual([]);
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
