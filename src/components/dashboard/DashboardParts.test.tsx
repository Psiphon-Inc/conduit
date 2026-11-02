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
import React from "react";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { DashboardConduitBadge } from "@/src/components/dashboard/DashboardParts";

// The real Identicon renders jdenticon SVG; the badge contract is which ID
// and size it is given.
jest.mock("@/src/components/Identicon", () => ({
    Identicon: (props: { value: string; size: number }) => {
        const { View } = jest.requireActual("react-native");
        return <View testID="identicon" {...props} />;
    },
}));

// Keep expo-notifications (imported by `@/src/hooks`) out of this unit test.
jest.mock("@/src/hooks", () => ({ useReducedMotionPreference: () => true }));

const mounted: ReactTestRenderer[] = [];
afterEach(() => {
    act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
});

function render(element: React.ReactElement) {
    let renderer: ReactTestRenderer | undefined;
    act(() => {
        renderer = create(element);
    });
    if (!renderer) throw new Error("did not mount");
    mounted.push(renderer);
    return renderer;
}

describe("DashboardConduitBadge (YOUR CONDUITS)", () => {
    test.each(["dash-conduit-local", "dash-conduit-hosted-2"])(
        "%s shows the Identicon of the row's real Conduit ID in the 40pt orb slot",
        (rowTestID) => {
            const id = "q3ZB2xV8k1lUe0tNwz9cM4oRrS7hYfGj5aPdKiLmTbE";
            const renderer = render(
                <DashboardConduitBadge rowTestID={rowTestID} conduitId={id} />,
            );
            const identicon = renderer.root.findByProps({
                testID: "identicon",
            });
            expect(identicon.props.value).toBe(id);
            expect(identicon.props.size).toBe(40);
            const slot = renderer.root.findByProps({
                testID: `${rowTestID}-identicon`,
            });
            expect(slot.props.style).toMatchObject({ width: 40, height: 40 });
            // Decorative: the row's label carries station and short ID; the
            // slot keeps its test ID and the drawing is hidden from AT.
            expect(slot.props.accessible).toBe(false);
            expect(slot.props.accessibilityLabel).toBeUndefined();
            const art = renderer.root.findByProps({
                testID: `${rowTestID}-badge-art`,
            });
            expect(art.props.importantForAccessibility).toBe(
                "no-hide-descendants",
            );
            expect(art.props.accessibilityElementsHidden).toBe(true);
            expect(art.props["aria-hidden"]).toBe(true);
            expect(art.findByProps({ testID: "identicon" }).props.value).toBe(
                id,
            );
        },
    );

    test("without a known ID the station orb holds the slot (no fixture identity)", () => {
        const renderer = render(
            <DashboardConduitBadge
                rowTestID="dash-conduit-local"
                conduitId={null}
            />,
        );
        expect(renderer.root.findAllByProps({ testID: "identicon" })).toEqual(
            [],
        );
        renderer.root.findByProps({ testID: "dash-conduit-local-orb" });
    });
});
