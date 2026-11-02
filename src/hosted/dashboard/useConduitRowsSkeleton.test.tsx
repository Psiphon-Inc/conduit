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

import { DASHBOARD_SKELETON_TIMEOUT_MS } from "@/src/hosted/dashboard/dashboardLoadState";
import { useConduitRowsSkeleton } from "@/src/hosted/dashboard/useConduitRowsSkeleton";

function mount(waiting: boolean) {
    let latest = false;
    function Probe({ waiting }: { waiting: boolean }) {
        latest = useConduitRowsSkeleton(waiting);
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    act(() => {
        renderer = create(<Probe waiting={waiting} />);
    });
    return {
        shown: () => latest,
        update: (next: boolean) =>
            act(() => renderer!.update(<Probe waiting={next} />)),
        unmount: () => act(() => renderer!.unmount()),
    };
}

describe("useConduitRowsSkeleton", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test("shows while waiting; once data arrived it never comes back", () => {
        const rows = mount(true);
        expect(rows.shown()).toBe(true);
        rows.update(false);
        expect(rows.shown()).toBe(false);
        // e.g. a selector switch or a new Cloud row without data yet.
        rows.update(true);
        expect(rows.shown()).toBe(false);
        rows.unmount();
    });

    test("never permanent: settles after the skeleton timeout", () => {
        const rows = mount(true);
        act(() => jest.advanceTimersByTime(DASHBOARD_SKELETON_TIMEOUT_MS - 1));
        expect(rows.shown()).toBe(true);
        act(() => jest.advanceTimersByTime(1));
        expect(rows.shown()).toBe(false);
        rows.unmount();
    });

    test("never shown when the rows start with data", () => {
        const rows = mount(false);
        expect(rows.shown()).toBe(false);
        rows.update(true);
        expect(rows.shown()).toBe(false);
        rows.unmount();
    });
});
