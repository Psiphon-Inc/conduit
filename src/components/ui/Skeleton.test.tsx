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
import { Animated, StyleSheet, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { APP_SKINS } from "@/src/appearance/appSkins";
import {
    SKELETON_PULSE_MS,
    Skeleton,
    SkeletonGhost,
    SkeletonPulse,
    skeletonPulseRange,
} from "@/src/components/ui/Skeleton";
import { useReducedMotionPreference } from "@/src/hooks";

jest.mock("@/src/hooks", () => ({ useReducedMotionPreference: jest.fn() }));

const mounted: ReactTestRenderer[] = [];
afterEach(() => {
    act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
    jest.restoreAllMocks();
    delete process.env.EXPO_PUBLIC_E2E;
    delete process.env.EXPO_PUBLIC_E2E_REDUCED_MOTION;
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

/** The rendered host view carrying `testID` (not the component wrappers). */
function host(renderer: ReactTestRenderer, testID: string) {
    const [node] = renderer.root.findAll(
        (candidate) =>
            typeof candidate.type === "string" &&
            candidate.props.testID === testID,
    );
    if (!node) throw new Error(`no host ${testID}`);
    return node;
}

function reduceMotion(value: boolean) {
    (useReducedMotionPreference as jest.Mock).mockReturnValue(value);
}

test("surface/skeleton token per skin: #191224 @ 8% light, #C4D7DF @ 24% dark", () => {
    expect(APP_SKINS.current.skeleton).toEqual({
        color: "#191224",
        opacity: 0.08,
    });
    expect(APP_SKINS["classic-dark"].skeleton).toEqual({
        color: "#C4D7DF",
        opacity: 0.24,
    });
});

test("the pulse runs from the token opacity to 1.6× it (never above 1)", () => {
    expect(skeletonPulseRange(0.08)[0]).toBe(0.08);
    expect(skeletonPulseRange(0.08)[1]).toBeCloseTo(0.128);
    expect(skeletonPulseRange(0.24)[1]).toBeCloseTo(0.384);
    expect(skeletonPulseRange(0.8)[1]).toBe(1);
    expect(SKELETON_PULSE_MS).toBe(1400);
});

test.each(["current", "classic-dark"] as const)(
    "%s: painted with the skin token, hidden from assistive technology, unfocusable",
    (skinId) => {
        reduceMotion(true);
        const renderer = render(
            <AppSkinPreview skinId={skinId}>
                <Skeleton testID="block" shape="block" height={160} />
            </AppSkinPreview>,
        );
        const block = host(renderer, "block");
        const style = StyleSheet.flatten(block.props.style);
        expect(style.backgroundColor).toBe(APP_SKINS[skinId].skeleton.color);
        expect(style.height).toBe(160);
        expect(block.props.accessible).toBe(false);
        expect(block.props.focusable).toBe(false);
        expect(block.props.importantForAccessibility).toBe(
            "no-hide-descendants",
        );
        expect(block.props.accessibilityElementsHidden).toBe(true);
        expect(block.props["aria-hidden"]).toBe(true);
    },
);

test("Figma shapes: line 12 tall radius 8, circle 40 round", () => {
    reduceMotion(true);
    const renderer = render(
        <>
            <Skeleton testID="line" />
            <Skeleton testID="circle" shape="circle" />
        </>,
    );
    const line = StyleSheet.flatten(host(renderer, "line").props.style);
    expect(line).toMatchObject({ height: 12, borderRadius: 8, width: "100%" });
    const circle = StyleSheet.flatten(host(renderer, "circle").props.style);
    expect(circle).toMatchObject({ width: 40, height: 40, borderRadius: 999 });
});

test("one shared pulse loop for a group of blocks", () => {
    reduceMotion(false);
    const loop = jest.spyOn(Animated, "loop");
    render(
        <SkeletonPulse>
            <Skeleton />
            <Skeleton />
            <Skeleton />
        </SkeletonPulse>,
    );
    expect(loop).toHaveBeenCalledTimes(1);
});

test("an inactive group parks the pulse", () => {
    reduceMotion(false);
    const loop = jest.spyOn(Animated, "loop");
    render(
        <SkeletonPulse active={false}>
            <Skeleton />
        </SkeletonPulse>,
    );
    expect(loop).not.toHaveBeenCalled();
});

test("Reduce Motion: no pulse", () => {
    reduceMotion(true);
    const loop = jest.spyOn(Animated, "loop");
    render(
        <SkeletonPulse>
            <Skeleton />
        </SkeletonPulse>,
    );
    render(<Skeleton />);
    expect(loop).not.toHaveBeenCalled();
});

test("the E2E reduced-motion build: no pulse", () => {
    reduceMotion(false);
    process.env.EXPO_PUBLIC_E2E = "1";
    process.env.EXPO_PUBLIC_E2E_REDUCED_MOTION = "1";
    const loop = jest.spyOn(Animated, "loop");
    render(
        <SkeletonPulse>
            <Skeleton />
        </SkeletonPulse>,
    );
    expect(loop).not.toHaveBeenCalled();
});

test("SkeletonGhost keeps its content's box but shows only the bar, hidden from AT", () => {
    reduceMotion(true);
    const renderer = render(
        <SkeletonGhost testID="ghost" lineHeight={18}>
            <Text>Updated 9:28 AM</Text>
        </SkeletonGhost>,
    );
    const ghost = host(renderer, "ghost");
    expect(ghost.props.importantForAccessibility).toBe("no-hide-descendants");
    expect(ghost.props["aria-hidden"]).toBe(true);
    expect(ghost.props.accessible).toBe(false);
    const text = ghost.findByType(Text);
    const parentStyle = StyleSheet.flatten(text.parent!.props.style);
    expect(parentStyle.opacity).toBe(0);
    // 12pt bar centred in the 18pt line box.
    const bar = ghost.findAll(
        (node) =>
            typeof node.type === "string" &&
            StyleSheet.flatten(node.props.style)?.position === "absolute",
    )[0];
    expect(StyleSheet.flatten(bar.props.style)).toMatchObject({
        top: 3,
        bottom: 3,
        left: 0,
        right: 0,
    });
});
