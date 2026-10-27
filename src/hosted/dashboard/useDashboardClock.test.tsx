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

import { useAppIsActive } from "@/src/hooks";
import {
    DASHBOARD_CLOCK_MS,
    DASHBOARD_LIVE_CLOCK_MS,
    useDashboardClock,
} from "@/src/hosted/dashboard/useDashboardClock";

jest.mock("@/src/hooks", () => ({ useAppIsActive: jest.fn() }));

const START = Date.parse("2026-10-26T13:28:00Z");

function mount(input: { isFocused: boolean; live: boolean }) {
    const renders: number[] = [];
    function Probe(props: { isFocused: boolean; live: boolean }) {
        renders.push(useDashboardClock(props));
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    act(() => {
        renderer = create(<Probe {...input} />);
    });
    return {
        renders,
        update: (next: { isFocused: boolean; live: boolean }) =>
            act(() => renderer!.update(<Probe {...next} />)),
        unmount: () => act(() => renderer!.unmount()),
    };
}

describe("useDashboardClock", () => {
    beforeEach(() => {
        jest.useFakeTimers({ now: START });
        (useAppIsActive as jest.Mock).mockReturnValue(true);
    });
    afterEach(() => jest.useRealTimers());

    test.each([
        [false, DASHBOARD_CLOCK_MS],
        [true, DASHBOARD_LIVE_CLOCK_MS],
    ])(
        "live=%p ticks every %i ms while focused and foregrounded",
        (live, ms) => {
            const clock = mount({ isFocused: true, live });
            const before = clock.renders.at(-1)!;
            act(() => jest.advanceTimersByTime(ms));
            expect(clock.renders.at(-1)).toBe(before + ms);
            clock.unmount();
        },
    );

    test("does not tick in the background (Live included)", () => {
        (useAppIsActive as jest.Mock).mockReturnValue(false);
        const clock = mount({ isFocused: true, live: true });
        const count = clock.renders.length;
        act(() => jest.advanceTimersByTime(60_000));
        expect(clock.renders).toHaveLength(count);
        clock.unmount();
    });

    test("does not tick while the Dashboard is not focused; refreshes on focus", () => {
        const clock = mount({ isFocused: false, live: true });
        const count = clock.renders.length;
        act(() => jest.advanceTimersByTime(30_000));
        expect(clock.renders).toHaveLength(count);
        clock.update({ isFocused: true, live: true });
        expect(clock.renders.at(-1)).toBe(START + 30_000);
        clock.unmount();
    });
});
