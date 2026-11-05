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

import type { RecentWindow } from "@/src/hosted/contracts";
import type { DashboardStation } from "@/src/hosted/dashboard/dashboardViewState";
import type { RegionalImpactRow } from "@/src/hosted/dashboard/regional";
import {
    type DashboardRegionalState,
    useDashboardRegional,
} from "@/src/hosted/dashboard/useDashboardRegional";

// Synthetic region codes (ISO 3166 user-assigned range).
const rows = (code: string, bytes: number): RegionalImpactRow[] => [
    { region: code, connectedUsers: 1, bytesTransferred: bytes },
];
const ROWS_48H = rows("XA", 48);
const ROWS_7D = rows("XB", 7);

interface Input {
    readonly station: DashboardStation;
    readonly window: RecentWindow;
    readonly rows: readonly RegionalImpactRow[] | null;
    readonly pending: boolean;
}

function mount(input: Input) {
    let current: DashboardRegionalState | null = null;
    function Probe(props: Input) {
        current = useDashboardRegional(props);
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    act(() => {
        renderer = create(<Probe {...input} />);
    });
    return {
        current: () => current,
        update: (next: Input) =>
            act(() => renderer!.update(<Probe {...next} />)),
        unmount: () => act(() => renderer!.unmount()),
    };
}

describe("useDashboardRegional (delayed window switch)", () => {
    test("keeps the previous window's map, labelled as that window and pending, until the new one arrives", () => {
        const map = mount({
            station: "cloud",
            window: "48h",
            rows: ROWS_48H,
            pending: false,
        });
        expect(map.current()).toEqual({
            rows: ROWS_48H,
            window: "48h",
            pending: false,
        });
        // 7d selected; its response is in flight.
        map.update({
            station: "cloud",
            window: "7d",
            rows: null,
            pending: true,
        });
        expect(map.current()).toEqual({
            rows: ROWS_48H,
            window: "48h",
            pending: true,
        });
        // 7d arrives.
        map.update({
            station: "cloud",
            window: "7d",
            rows: ROWS_7D,
            pending: false,
        });
        expect(map.current()).toEqual({
            rows: ROWS_7D,
            window: "7d",
            pending: false,
        });
        map.unmount();
    });

    test("no map when the new window fails (nothing pending)", () => {
        const map = mount({
            station: "cloud",
            window: "48h",
            rows: ROWS_48H,
            pending: false,
        });
        map.update({
            station: "cloud",
            window: "30d",
            rows: null,
            pending: false,
        });
        expect(map.current()).toBeNull();
        map.unmount();
    });

    test("never keeps another station's map", () => {
        const map = mount({
            station: "this-device",
            window: "48h",
            rows: ROWS_48H,
            pending: false,
        });
        map.update({
            station: "cloud",
            window: "48h",
            rows: null,
            pending: true,
        });
        expect(map.current()).toBeNull();
        map.unmount();
    });

    test("an empty breakdown for the new window replaces the kept one", () => {
        const map = mount({
            station: "cloud",
            window: "48h",
            rows: ROWS_48H,
            pending: false,
        });
        map.update({
            station: "cloud",
            window: "7d",
            rows: [],
            pending: false,
        });
        expect(map.current()).toEqual({
            rows: [],
            window: "7d",
            pending: false,
        });
        map.update({
            station: "cloud",
            window: "30d",
            rows: null,
            pending: true,
        });
        expect(map.current()).toEqual({
            rows: [],
            window: "7d",
            pending: true,
        });
        map.unmount();
    });
});
