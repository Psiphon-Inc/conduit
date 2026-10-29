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
import {
    Animated,
    type DimensionValue,
    Easing,
    Platform,
    View,
    type ViewStyle,
} from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { isE2EReducedMotion } from "@/src/common/e2e";
import { useReducedMotionPreference } from "@/src/hooks";

/** One pulse cycle (token opacity → peak → token opacity), . */
export const SKELETON_PULSE_MS = 1400;
/** Peak opacity of the pulse, as a multiple of the token opacity. */
export const SKELETON_PULSE_PEAK = 1.6;

/**
 * Figma Skeleton (`1181:90`): `line` = text (12 tall, radius 8), `block` =
 * card/chart (radius 12), `circle` = orb or icon (40, round).
 */
export type SkeletonShape = "line" | "block" | "circle";

const SHAPES: Record<
    SkeletonShape,
    { readonly height: number; readonly radius: number }
> = {
    line: { height: 12, radius: 8 },
    block: { height: 80, radius: 12 },
    circle: { height: 40, radius: 999 },
};

/** The token opacity and the pulse peak (never above 1). */
export function skeletonPulseRange(opacity: number): readonly [number, number] {
    return [opacity, Math.min(1, opacity * SKELETON_PULSE_PEAK)];
}

/** Reduce Motion (system or the E2E reduced-motion build) stops the pulse. */
function useSkeletonMotionReduced(): boolean {
    const preferred = useReducedMotionPreference();
    return preferred || isE2EReducedMotion();
}

/** 0 → 1 → 0 every `SKELETON_PULSE_MS` while `running`; held at 0 otherwise. */
function usePulseProgress(running: boolean): Animated.Value {
    const progress = React.useRef(new Animated.Value(0)).current;
    React.useEffect(() => {
        if (!running) {
            progress.stopAnimation();
            progress.setValue(0);
            return;
        }
        const half = (toValue: number) =>
            Animated.timing(progress, {
                toValue,
                duration: SKELETON_PULSE_MS / 2,
                easing: Easing.inOut(Easing.ease),
                useNativeDriver: Platform.OS !== "web",
            });
        const loop = Animated.loop(Animated.sequence([half(1), half(0)]));
        loop.start();
        return () => {
            loop.stop();
            progress.setValue(0);
        };
    }, [progress, running]);
    return progress;
}

const SkeletonPulseContext = React.createContext<Animated.Value | null>(null);

/**
 * Shares one pulse between every Skeleton inside, so a page of placeholders
 * breathes together (and runs one animation, not one per block). `active`
 * false (nothing is loading) parks the animation.
 */
export function SkeletonPulse({
    active = true,
    children,
}: {
    readonly active?: boolean;
    readonly children: React.ReactNode;
}) {
    const reduced = useSkeletonMotionReduced();
    const progress = usePulseProgress(active && !reduced);
    return (
        <SkeletonPulseContext.Provider value={progress}>
            {children}
        </SkeletonPulseContext.Provider>
    );
}

/** Props that keep a placeholder out of the accessibility tree and focus order. */
export const SKELETON_HIDDEN_PROPS = {
    accessible: false,
    focusable: false,
    importantForAccessibility: "no-hide-descendants",
    accessibilityElementsHidden: true,
    "aria-hidden": true,
    pointerEvents: "none",
} as const;

/** Token paint and (shared or own) pulse; geometry comes from `style`. */
function SkeletonPaint({
    style,
    testID,
}: {
    readonly style: ViewStyle;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    const shared = React.useContext(SkeletonPulseContext);
    const reduced = useSkeletonMotionReduced();
    const own = usePulseProgress(shared === null && !reduced);
    const progress = shared ?? own;
    return (
        <Animated.View
            {...SKELETON_HIDDEN_PROPS}
            testID={testID}
            style={[
                style,
                {
                    backgroundColor: skin.skeleton.color,
                    opacity: progress.interpolate({
                        inputRange: [0, 1],
                        outputRange: [
                            ...skeletonPulseRange(skin.skeleton.opacity),
                        ],
                    }),
                },
            ]}
        />
    );
}

/**
 * Loading placeholder block (Figma `1181:90`), painted with the skin's
 * `surface/skeleton` token and pulsing opacity between the token opacity
 * and 1.6× it (1.4 s loop; no shimmer). The pulse is off under Reduce
 * Motion. Always hidden from assistive technology and never focusable: the
 * caller labels the loading region once.
 */
export function Skeleton({
    shape = "line",
    width,
    height,
    radius,
    style,
    testID,
}: {
    readonly shape?: SkeletonShape;
    readonly width?: DimensionValue;
    readonly height?: number;
    readonly radius?: number;
    readonly style?: ViewStyle;
    readonly testID?: string;
}) {
    const defaults = SHAPES[shape];
    const size = height ?? defaults.height;
    return (
        <SkeletonPaint
            testID={testID}
            style={{
                width: width ?? (shape === "circle" ? size : "100%"),
                height: size,
                borderRadius: radius ?? defaults.radius,
                ...style,
            }}
        />
    );
}

/**
 * Reserves exactly the box `children` would occupy (rendered invisibly and
 * hidden from assistive technology) and draws a Skeleton bar over it, so a
 * placeholder has the real content's geometry: same line heights, same
 * wrapping, nothing shifts when the content replaces it. `barHeight` is the
 * visible bar per line box (centred vertically; multi-line content gets one
 * bar spanning its lines).
 */
export function SkeletonGhost({
    children,
    lineHeight,
    barHeight = SHAPES.line.height,
    radius,
    style,
    testID,
}: {
    readonly children: React.ReactNode;
    /** Line box height of the ghosted content (insets the bar). */
    readonly lineHeight: number;
    readonly barHeight?: number;
    readonly radius?: number;
    readonly style?: ViewStyle;
    readonly testID?: string;
}) {
    const inset = Math.max(0, (lineHeight - barHeight) / 2);
    return (
        <View
            {...SKELETON_HIDDEN_PROPS}
            testID={testID}
            style={[{ alignSelf: "flex-start", maxWidth: "100%" }, style]}
        >
            <View style={{ opacity: 0 }}>{children}</View>
            <SkeletonPaint
                style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: inset,
                    bottom: inset,
                    borderRadius: radius ?? SHAPES.line.radius,
                }}
            />
        </View>
    );
}
