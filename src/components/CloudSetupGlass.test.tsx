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
import { StyleSheet, Text } from "react-native";
import { type ReactTestInstance, act, create } from "react-test-renderer";

import { CloudSetupCard } from "@/src/components/CloudSetupFrame";
import { HostedPlanOptionButton } from "@/src/components/HostedSetupSections";
import type { HostedPlanOption } from "@/src/hosted/planUtils";

// review: the setup cards are glass cards like every other one, so
// they paint through `useGlassCardSurface(24)` (real blur where the screen
// has a CardBlurScope, governed by CARD_BACKDROP_BLUR_ENABLED) with its
// backdrop as the first child.
const mockSurface = jest.fn();
jest.mock("@/src/components/ui/GlassCardBlur", () => ({
    useGlassCardSurface: (radius: number) => {
        mockSurface(radius);
        const { View: MockView } = jest.requireActual("react-native");
        return {
            surfaceStyle: { backgroundColor: "transparent" },
            backdrop: <MockView testID="glass-backdrop" />,
        };
    },
}));

const PLAN: HostedPlanOption = {
    key: "yearly",
    package: {} as HostedPlanOption["package"],
    title: "Friends & Family · Yearly",
    features: ["Private connections"],
    priceText: "$99.99",
    badge: null,
    sortOrder: 0,
    matchedPlanId: "yearly",
    isGenericFallback: false,
};

function firstHostChild(node: ReactTestInstance): ReactTestInstance {
    const host = node.findAll((child) => typeof child.type === "string");
    // host[0] is `node` itself when it is a host element.
    return host[0] === node ? host[1] : host[0];
}

beforeEach(() => mockSurface.mockClear());

it("CloudSetupCard renders the glass surface with its backdrop first", async () => {
    let root!: ReturnType<typeof create>;
    await act(async () => {
        root = create(
            <CloudSetupCard testID="card">
                <Text>Body</Text>
            </CloudSetupCard>,
        );
    });
    expect(mockSurface).toHaveBeenCalledWith(24);
    const card = root.root.findAll(
        (node) => node.props.testID === "card" && typeof node.type === "string",
    )[0];
    expect(StyleSheet.flatten(card.props.style).backgroundColor).toBe(
        "transparent",
    );
    expect(firstHostChild(card).props.testID).toBe("glass-backdrop");
    await act(async () => root.unmount());
});

it("the plan radio card renders the glass surface with its backdrop first", async () => {
    let root!: ReturnType<typeof create>;
    await act(async () => {
        root = create(
            <HostedPlanOptionButton
                option={PLAN}
                selected={false}
                onSelect={() => {}}
            />,
        );
    });
    expect(mockSurface).toHaveBeenCalledWith(24);
    const card = root.root.find(
        (node) =>
            node.props.testID === "plan-yearly" &&
            typeof node.props.children === "function",
    );
    expect(StyleSheet.flatten(card.props.style).backgroundColor).toBe(
        "transparent",
    );
    const children = root.root
        .findAll((node) => node.props.testID === "glass-backdrop")
        .filter((node) => typeof node.type === "string");
    expect(children).toHaveLength(1);
    const host = root.root.findAll(
        (node) =>
            typeof node.type === "string" &&
            node.props.testID === "plan-yearly",
    )[0];
    expect(firstHostChild(host).props.testID).toBe("glass-backdrop");
    await act(async () => root.unmount());
});
