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
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */
import React from "react";
import { StyleSheet } from "react-native";
import Animated, {
    Easing,
    cancelAnimation,
    runOnJS,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";

import {
    GUIDED_FLOW_TRANSITION_MS,
    type GuidedFlowLayout,
} from "@/src/components/guidedFlow/geometry";
import type { TargetRectangle } from "@/src/components/guidedFlow/types";

// The visible dim band around the hole, and the clip bounds the slabs tile
// against. Kept small on purpose: iOS rasterizes a border image sized by
// borderWidth + cornerRadius on the CPU whenever either changes, so the
// punched border must stay modest for the radius to be animatable at 60fps.
// (Android draws borders as GPU paths and doesn't care.)
const RING_BORDER = 24;
// A border's outer edge is rounded too, which would leave transparent
// corner wedges inside the ring's square bounds. The punched view is
// therefore oversized and clipped by the square ring container: its border
// is thick enough that the outer rounding falls outside the clip for any
// hole radius we animate through (wedge depth ≈ 0.3 × (radius + border)).
const RING_PUNCH_BORDER = 96;
const RING_PUNCH_OVERHANG = RING_PUNCH_BORDER - RING_BORDER;
/** Figma `1532:9733`: 1.5px white ring with an 18px soft glow. */
const OUTLINE_WIDTH = 1.5;

export interface SpotlightPaint {
    readonly scrim: string;
    readonly ring: string;
    readonly ringGlow: string;
}

interface HoleRectangle extends TargetRectangle {
    rx: number;
}

function lerpHole(
    from: HoleRectangle,
    to: HoleRectangle,
    progress: number,
): HoleRectangle {
    "worklet";
    return {
        x: from.x + (to.x - from.x) * progress,
        y: from.y + (to.y - from.y) * progress,
        width: from.width + (to.width - from.width) * progress,
        height: from.height + (to.height - from.height) * progress,
        rx: from.rx + (to.rx - from.rx) * progress,
    };
}

// Ported from Ryve's guided flow (`client/src/guidedFlow`). The dim is
// composed from cheap primitives: four plain slabs (top, bottom, left, right
// of the hole) and a small "ring" view whose border rounds the hole's
// corners — never one huge-bordered view, which iOS would rasterize on the
// CPU every frame. All geometry derives from one animated hole rectangle, so
// the pieces tile exactly with no seams. On presentation the hole starts so
// large the whole viewport sits inside it, then irises onto the target; on
// step changes and re-measures it glides from wherever it currently is.
// Reduce Motion: no iris or glide — the hole sits on its target and the
// overlay crossfades (GuidedFlow).
//
// `generation` changes whenever the hole moves (GuidedFlow counts changes of
// `layout`): each change starts one animation, and `onSettled(generation)`
// reports that animation's end (at once under Reduce Motion). An animation
// cut short by a newer one never reports. `snapGeneration` equal to the
// current generation jumps the hole onto its target without animating and
// reports it settled (GuidedFlow's recovery when a report never came).
export function SpotlightOverlay({
    layout,
    generation,
    snapGeneration = null,
    onSettled,
    width,
    height,
    paint,
    reducedMotion,
}: {
    layout: GuidedFlowLayout;
    generation: number;
    snapGeneration?: number | null;
    onSettled?: (generation: number) => void;
    width: number;
    height: number;
    paint: SpotlightPaint;
    reducedMotion: boolean;
}) {
    const hole = React.useMemo<HoleRectangle>(
        () => ({
            ...layout.target,
            rx: layout.targetCornerRadius,
        }),
        [layout],
    );
    const holeRef = React.useRef(hole);
    holeRef.current = hole;

    // Fully open: the viewport fits inside the hole, so no dim is visible.
    const openHole = React.useMemo<HoleRectangle>(
        () => ({
            x: -width * 0.5,
            y: -height * 0.5,
            width: width * 2,
            height: height * 2,
            rx: 40,
        }),
        [height, width],
    );

    const animation = useSharedValue<{
        from: HoleRectangle;
        to: HoleRectangle;
    }>({
        from: reducedMotion ? hole : openHole,
        to: reducedMotion ? hole : openHole,
    });
    const progress = useSharedValue(1);

    const onSettledRef = React.useRef(onSettled);
    onSettledRef.current = onSettled;
    const reportSettled = React.useCallback((settled: number) => {
        onSettledRef.current?.(settled);
    }, []);
    React.useEffect(() => {
        if (reducedMotion) {
            animation.value = { from: holeRef.current, to: holeRef.current };
            progress.value = 1;
            reportSettled(generation);
            return;
        }
        // Retarget from wherever the hole currently is, so an interrupted
        // transition continues smoothly instead of jumping.
        const current = animation.value;
        const p = progress.value;
        animation.value = {
            from: lerpHole(current.from, current.to, p),
            to: holeRef.current,
        };
        progress.value = 0;
        const settledGeneration = generation;
        progress.value = withTiming(
            1,
            {
                duration: GUIDED_FLOW_TRANSITION_MS,
                easing: Easing.out(Easing.cubic),
            },
            (finished) => {
                "worklet";
                if (finished) runOnJS(reportSettled)(settledGeneration);
            },
        );
    }, [animation, generation, progress, reducedMotion, reportSettled]);

    React.useEffect(() => {
        if (snapGeneration === null || snapGeneration !== generation) return;
        // A cancelled timing reports `finished: false`: no second report.
        cancelAnimation(progress);
        animation.value = { from: holeRef.current, to: holeRef.current };
        progress.value = 1;
        reportSettled(generation);
    }, [animation, generation, progress, reportSettled, snapGeneration]);

    const topSlabStyle = useAnimatedStyle(() => {
        const current = lerpHole(
            animation.value.from,
            animation.value.to,
            progress.value,
        );
        return {
            top: 0,
            left: 0,
            width,
            height: Math.max(0, current.y - RING_BORDER),
        };
    });
    const bottomSlabStyle = useAnimatedStyle(() => {
        const current = lerpHole(
            animation.value.from,
            animation.value.to,
            progress.value,
        );
        const ringBottom = current.y + current.height + RING_BORDER;
        return {
            top: ringBottom,
            left: 0,
            width,
            height: Math.max(0, height - ringBottom),
        };
    });
    const leftSlabStyle = useAnimatedStyle(() => {
        const current = lerpHole(
            animation.value.from,
            animation.value.to,
            progress.value,
        );
        return {
            top: current.y - RING_BORDER,
            left: 0,
            width: Math.max(0, current.x - RING_BORDER),
            height: current.height + 2 * RING_BORDER,
        };
    });
    const rightSlabStyle = useAnimatedStyle(() => {
        const current = lerpHole(
            animation.value.from,
            animation.value.to,
            progress.value,
        );
        const ringRight = current.x + current.width + RING_BORDER;
        return {
            top: current.y - RING_BORDER,
            left: ringRight,
            width: Math.max(0, width - ringRight),
            height: current.height + 2 * RING_BORDER,
        };
    });
    const ringClipStyle = useAnimatedStyle(() => {
        const current = lerpHole(
            animation.value.from,
            animation.value.to,
            progress.value,
        );
        return {
            top: current.y - RING_BORDER,
            left: current.x - RING_BORDER,
            width: current.width + 2 * RING_BORDER,
            height: current.height + 2 * RING_BORDER,
        };
    });
    const ringPunchStyle = useAnimatedStyle(() => {
        const current = lerpHole(
            animation.value.from,
            animation.value.to,
            progress.value,
        );
        return {
            borderRadius: current.rx + RING_PUNCH_BORDER,
        };
    });
    const outlineStyle = useAnimatedStyle(() => {
        const current = lerpHole(
            animation.value.from,
            animation.value.to,
            progress.value,
        );
        return {
            top: current.y - OUTLINE_WIDTH,
            left: current.x - OUTLINE_WIDTH,
            width: current.width + 2 * OUTLINE_WIDTH,
            height: current.height + 2 * OUTLINE_WIDTH,
            borderRadius: current.rx + OUTLINE_WIDTH,
            // Fade the ring away while the hole is still (nearly) fully open.
            opacity: Math.min(
                1,
                Math.max(0, (width * 2 - current.width) / (width * 0.5)),
            ),
        };
    });

    return (
        <>
            <Animated.View
                pointerEvents="none"
                style={[
                    styles.slab,
                    { backgroundColor: paint.scrim },
                    topSlabStyle,
                ]}
            />
            <Animated.View
                pointerEvents="none"
                style={[
                    styles.slab,
                    { backgroundColor: paint.scrim },
                    bottomSlabStyle,
                ]}
            />
            <Animated.View
                pointerEvents="none"
                style={[
                    styles.slab,
                    { backgroundColor: paint.scrim },
                    leftSlabStyle,
                ]}
            />
            <Animated.View
                pointerEvents="none"
                style={[
                    styles.slab,
                    { backgroundColor: paint.scrim },
                    rightSlabStyle,
                ]}
            />
            <Animated.View
                pointerEvents="none"
                style={[styles.ringClip, ringClipStyle]}
            >
                <Animated.View
                    style={[
                        styles.ringPunch,
                        { borderColor: paint.scrim },
                        ringPunchStyle,
                    ]}
                />
            </Animated.View>
            <Animated.View
                testID="guided-flow-spotlight-ring"
                pointerEvents="none"
                style={[
                    styles.outline,
                    {
                        borderColor: paint.ring,
                        boxShadow: `0px 0px 18px 2px ${paint.ringGlow}`,
                    },
                    outlineStyle,
                ]}
            />
        </>
    );
}

const styles = StyleSheet.create({
    slab: {
        position: "absolute",
        zIndex: 1,
    },
    ringClip: {
        position: "absolute",
        backgroundColor: "transparent",
        overflow: "hidden",
        zIndex: 1,
    },
    ringPunch: {
        position: "absolute",
        top: -RING_PUNCH_OVERHANG,
        left: -RING_PUNCH_OVERHANG,
        right: -RING_PUNCH_OVERHANG,
        bottom: -RING_PUNCH_OVERHANG,
        backgroundColor: "transparent",
        borderWidth: RING_PUNCH_BORDER,
    },
    outline: {
        position: "absolute",
        backgroundColor: "transparent",
        borderWidth: OUTLINE_WIDTH,
        zIndex: 1,
    },
});
