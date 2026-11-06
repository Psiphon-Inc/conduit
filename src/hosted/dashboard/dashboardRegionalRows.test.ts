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
    DASHBOARD_WINDOWS,
    type DashboardWindow,
} from "@/src/hosted/dashboard/dashboardChart";
import {
    acceptedRegionalResponse,
    dashboardRegionalWindow,
    selectDashboardRegionalRows,
} from "@/src/hosted/dashboard/dashboardRegionalRows";
import {
    type DashboardRecentData,
    toDashboardRecentData,
} from "@/src/hosted/dashboard/transforms";
import type { InproxyRegionalBreakdownByWindow } from "@/src/inproxy/types";

// Synthetic region codes (ISO 3166 user-assigned range): row selection does
// not depend on the map being able to draw them.
const region = (code: string, bytesUp: number, bytesDown: number) => ({
    region: code,
    connectingClients: 0,
    connectedClients: 1,
    bytesUp,
    bytesDown,
});

/** Each window has its own regions, so the chosen window is visible. */
const LOCAL: InproxyRegionalBreakdownByWindow = {
    "48h": {
        personal: [region("XA", 100, 200)],
        common: [region("XA", 1, 2), region("XB", 1_000, 0)],
    },
    "7d": { personal: [region("XC", 70, 0)], common: [] },
    "30d": { personal: [], common: [region("XD", 30, 0)] },
};

const cloudRegion = (code: string, bytesUp: number, bytesDown: number) => ({
    region: code,
    connected_users: 0,
    connecting_users: 0,
    bytes_up_total: bytesUp,
    bytes_down_total: bytesDown,
});

function cloudRecent(window: DashboardWindow): DashboardRecentData {
    return toDashboardRecentData({
        window,
        bucket_seconds: 3600,
        generated_at: "2026-10-26T13:28:00Z",
        proxy_id: "cloud",
        series: [],
        personal_region_activity: [cloudRegion("XE", 5, 5)],
        public_region_activity: [
            cloudRegion("XE", 10, 0),
            cloudRegion("XF", 50, 0),
        ],
    });
}

describe("dashboardRegionalWindow", () => {
    test("Live shows the last 48 hours; day windows show themselves", () => {
        expect(
            DASHBOARD_WINDOWS.map((window) => dashboardRegionalWindow(window)),
        ).toEqual(["48h", "48h", "7d", "30d"]);
    });
});

describe("selectDashboardRegionalRows", () => {
    const select = (
        overrides: Partial<Parameters<typeof selectDashboardRegionalRows>[0]>,
    ) =>
        selectDashboardRegionalRows({
            station: "this-device",
            window: "48h",
            thisDeviceSupported: true,
            localBreakdown: LOCAL,
            cloudRecent: null,
            ...overrides,
        });

    test("This Device merges Personal and Public per region, largest first", () => {
        expect(select({ window: "48h" })).toEqual([
            { region: "XB", connectedUsers: 1, bytesTransferred: 1_000 },
            { region: "XA", connectedUsers: 2, bytesTransferred: 303 },
        ]);
    });

    test("This Device follows the window; Live uses the 48h breakdown", () => {
        expect(select({ window: "5m" })).toEqual(select({ window: "48h" }));
        expect(select({ window: "7d" })!.map((row) => row.region)).toEqual([
            "XC",
        ]);
        expect(select({ window: "30d" })!.map((row) => row.region)).toEqual([
            "XD",
        ]);
    });

    test("This Device has no rows where it is unsupported (web)", () => {
        for (const window of DASHBOARD_WINDOWS) {
            expect(select({ window, thisDeviceSupported: false })).toEqual([]);
        }
    });

    test("This Device ignores the Cloud response", () => {
        expect(
            select({
                localBreakdown: {
                    "48h": { personal: [], common: [] },
                    "7d": { personal: [], common: [] },
                    "30d": { personal: [], common: [] },
                },
                cloudRecent: cloudRecent("48h"),
            }),
        ).toEqual([]);
    });

    test("Cloud merges the recent response's Personal and Public regions", () => {
        for (const window of ["48h", "7d", "30d"] as const) {
            expect(
                select({
                    station: "cloud",
                    window,
                    cloudRecent: cloudRecent(window),
                }),
            ).toEqual([
                { region: "XF", connectedUsers: 0, bytesTransferred: 50 },
                { region: "XE", connectedUsers: 0, bytesTransferred: 20 },
            ]);
        }
    });

    test("Cloud: no rows yet (null) without a response for the window", () => {
        expect(select({ station: "cloud", cloudRecent: null })).toBeNull();
        expect(select({ station: "cloud", cloudRecent: undefined })).toBeNull();
        // Another window's response is never this window's breakdown.
        expect(
            select({
                station: "cloud",
                window: "7d",
                cloudRecent: cloudRecent("48h"),
            }),
        ).toBeNull();
        expect(
            select({
                station: "cloud",
                window: "5m",
                cloudRecent: cloudRecent("5m"),
            }),
        ).toBeNull();
    });

    test("Cloud rows are available on web (no This Device needed)", () => {
        expect(
            select({
                station: "cloud",
                window: "5m",
                thisDeviceSupported: false,
                localBreakdown: null,
                cloudRecent: cloudRecent("48h"),
            })!.map((row) => row.region),
        ).toEqual(["XF", "XE"]);
    });
});

describe("acceptedRegionalResponse", () => {
    test("only a response fetched for the window itself", () => {
        const response = cloudRecent("48h");
        expect(
            acceptedRegionalResponse(
                { data: response, isPlaceholderData: false },
                "48h",
            ),
        ).toBe(response);
        // Kept by keepPreviousData while 7d loads: not 7d's breakdown.
        expect(
            acceptedRegionalResponse(
                { data: response, isPlaceholderData: true },
                "7d",
            ),
        ).toBeNull();
        expect(
            acceptedRegionalResponse(
                { data: response, isPlaceholderData: true },
                "48h",
            ),
        ).toBeNull();
        expect(
            acceptedRegionalResponse(
                { data: response, isPlaceholderData: false },
                "7d",
            ),
        ).toBeNull();
        expect(
            acceptedRegionalResponse(
                { data: undefined, isPlaceholderData: false },
                "48h",
            ),
        ).toBeNull();
    });
});
