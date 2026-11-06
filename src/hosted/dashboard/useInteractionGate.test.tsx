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
import { InteractionManager } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    DASHBOARD_HEAVY_CONTENT_FALLBACK_MS,
    useInteractionGate,
} from "@/src/hosted/dashboard/useInteractionGate";

type Task = () => void;

function mount(active: boolean) {
    const values: boolean[] = [];
    function Probe(props: { active: boolean }) {
        values.push(
            useInteractionGate(
                props.active,
                DASHBOARD_HEAVY_CONTENT_FALLBACK_MS,
            ),
        );
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    act(() => {
        renderer = create(<Probe active={active} />);
    });
    return {
        current: () => values.at(-1),
        update: (next: boolean) =>
            act(() => renderer!.update(<Probe active={next} />)),
        unmount: () => act(() => renderer!.unmount()),
    };
}

describe("useInteractionGate", () => {
    let pending: Task[];
    let cancel: jest.Mock;
    beforeEach(() => {
        jest.useFakeTimers();
        pending = [];
        cancel = jest.fn();
        jest.spyOn(
            InteractionManager,
            "runAfterInteractions",
        ).mockImplementation(((task: Task) => {
            pending.push(task);
            return { cancel, then: jest.fn(), done: jest.fn() };
        }) as unknown as typeof InteractionManager.runAfterInteractions);
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    test("stays closed while inactive", () => {
        const gate = mount(false);
        act(() => jest.advanceTimersByTime(10_000));
        expect(gate.current()).toBe(false);
        expect(pending).toHaveLength(0);
        gate.unmount();
    });

    test("opens once interactions settle", () => {
        const gate = mount(true);
        expect(gate.current()).toBe(false);
        act(() => pending.forEach((task) => task()));
        expect(gate.current()).toBe(true);
        gate.unmount();
    });

    test("opens after the fallback when interactions never settle", () => {
        const gate = mount(true);
        act(() =>
            jest.advanceTimersByTime(DASHBOARD_HEAVY_CONTENT_FALLBACK_MS - 1),
        );
        expect(gate.current()).toBe(false);
        act(() => jest.advanceTimersByTime(1));
        expect(gate.current()).toBe(true);
        gate.unmount();
    });

    test("closes when deactivated and waits again when reactivated", () => {
        const gate = mount(true);
        act(() => pending.forEach((task) => task()));
        expect(gate.current()).toBe(true);
        gate.update(false);
        expect(gate.current()).toBe(false);
        gate.update(true);
        expect(gate.current()).toBe(false);
        act(() =>
            jest.advanceTimersByTime(DASHBOARD_HEAVY_CONTENT_FALLBACK_MS),
        );
        expect(gate.current()).toBe(true);
        gate.unmount();
    });

    test("cancels the pending task on unmount", () => {
        const gate = mount(true);
        gate.unmount();
        expect(cancel).toHaveBeenCalled();
    });
});
