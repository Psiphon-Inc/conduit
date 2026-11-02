import React from "react";
import Animated, {
    type FrameInfo,
    type SharedValue,
    useAnimatedStyle,
    useDerivedValue,
    useFrameCallback,
    useSharedValue,
} from "react-native-reanimated";

import { isE2EReducedMotion, isPerf } from "@/src/common/e2e";
import { evaluateConnectionLightMotionBuffer } from "@/src/components/canvas/connectionLightMotion";
import {
    HOME_ORB_FROZEN_LIGHT_ELAPSED_MS,
    type HomeOrbLightLane,
    homeOrbLightClockRuns,
    resolveHomeOrbLightLanes,
} from "@/src/components/home/orb/homeOrbLightLanes";
import {
    type HomeOrb,
    type HomeOrbSlot,
} from "@/src/components/home/orb/homeOrbSemantics";
import { NativeConnectionLight } from "@/src/components/orb-scene/native/NativeConnectionLight";
import { useAppIsActive, useReducedMotionPreference } from "@/src/hooks";

/**
 * Reduce Motion for the light clock, as 2.5's orb scene: the system setting,
 * or the Android mock E2E build's flag (`ReducedMotionConfig` does not stop
 * a frame callback), except in perf builds, which measure the animation.
 */
export function useHomeOrbLightsReducedMotion(): boolean {
    const system = useReducedMotionPreference();
    return system || (isE2EReducedMotion() && !isPerf());
}

/** Test ID of one orb's lights layer, e.g. `orb-primary-lights`. */
export function homeOrbLightsTestId(orbTestId: string): string {
    return `${orbTestId}-lights`;
}

/** Test ID of one light, e.g. `orb-primary-light-0`. */
export function homeOrbLightTestId(orbTestId: string, index: number): string {
    return `${orbTestId}-light-${index}`;
}

/**
 * The Home orbs' connection lights (see `homeOrbLightLanes.ts`), drawn by 2.5's
 * `NativeConnectionLight` (react-native-svg sprites; same colour
 * `skin.orb.light`, size, fade envelope and white rim pulse). Rendered in the
 * fixed orb scene BEHIND every orb body: the bodies are translucent, so a
 * light crossing a rim dims and tints through the shell (2.5's absorption
 * approximation).
 *
 * Performance: one frame callback per scene advances a shared clock, one
 * derived buffer evaluates every light's `[lfo, x, y]` on the UI thread and
 * each light reads its slot in an animated style — no React render per
 * frame, nothing tied to the feed's scroll. The clock stops under Reduce
 * Motion, while Home is unfocused or backgrounded, and in lab stills.
 */
export function HomeOrbLights({
    orbs,
    width,
    motion,
    frozen,
    floats,
    floatAmplitude,
    orbTestIds,
}: {
    readonly orbs: readonly HomeOrb[];
    readonly width: number;
    /** Idle motion allowed (Home focused, not a lab still). */
    readonly motion: boolean;
    /** Lab stills: the clock is pinned (`HOME_ORB_FROZEN_LIGHT_ELAPSED_MS`). */
    readonly frozen: boolean;
    /** The orbs' idle float (−1…1), so each lane floats with its orb. */
    readonly floats: Readonly<Record<HomeOrbSlot, SharedValue<number>>>;
    /** Float travel in px at this stage scale. */
    readonly floatAmplitude: number;
    readonly orbTestIds: Readonly<Record<HomeOrbSlot, string>>;
}) {
    const reducedMotion = useHomeOrbLightsReducedMotion();
    const appActive = useAppIsActive();
    // Home resolves its orbs on every render; rebuild lanes only when a
    // light count or the stage width changes.
    const laneKey = orbs.map((orb) => `${orb.slot}:${orb.lights}`).join(",");
    const lanes = React.useMemo(
        () => resolveHomeOrbLightLanes(orbs, width),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [laneKey, width],
    );
    const specs = React.useMemo(
        () => lanes.flatMap((lane) => lane.lights),
        [lanes],
    );
    const elapsed = useSharedValue(
        frozen ? HOME_ORB_FROZEN_LIGHT_ELAPSED_MS : 0,
    );
    // Stable worklet: `useFrameCallback` re-registers whenever its callback
    // identity changes, and Home re-renders often.
    const onFrame = React.useCallback(
        (frame: FrameInfo) => {
            "worklet";
            if (frame.timeSincePreviousFrame != null) {
                elapsed.value += frame.timeSincePreviousFrame;
            }
        },
        [elapsed],
    );
    const clock = useFrameCallback(onFrame, false);
    const runs = homeOrbLightClockRuns({
        motion: motion && !frozen,
        reducedMotion,
        appActive,
        lightCount: specs.length,
    });

    React.useEffect(() => {
        if (frozen) {
            clock.setActive(false);
            elapsed.value = HOME_ORB_FROZEN_LIGHT_ELAPSED_MS;
            return;
        }
        clock.setActive(runs);
        return () => clock.setActive(false);
    }, [clock, elapsed, frozen, runs]);

    const buffer = useDerivedValue(
        () => evaluateConnectionLightMotionBuffer(specs, elapsed.value),
        [elapsed, specs],
    );

    if (lanes.length === 0) return null;
    return (
        <>
            {lanes.map((lane) => (
                <HomeOrbLightLaneView
                    key={lane.slot}
                    lane={lane}
                    buffer={buffer}
                    float={floats[lane.slot]}
                    floatAmplitude={floatAmplitude}
                    orbTestId={orbTestIds[lane.slot]}
                    frozenElapsedMs={
                        frozen ? HOME_ORB_FROZEN_LIGHT_ELAPSED_MS : undefined
                    }
                />
            ))}
        </>
    );
}

/** Zero-size anchor at an orb's centre, floating with the orb. */
function HomeOrbLightLaneView({
    lane,
    buffer,
    float,
    floatAmplitude,
    orbTestId,
    frozenElapsedMs,
}: {
    readonly lane: HomeOrbLightLane;
    readonly buffer: SharedValue<number[]>;
    readonly float: SharedValue<number>;
    readonly floatAmplitude: number;
    readonly orbTestId: string;
    readonly frozenElapsedMs: number | undefined;
}) {
    const anchorStyle = useAnimatedStyle(() => ({
        transform: [{ translateY: float.value * floatAmplitude }],
    }));
    return (
        <Animated.View
            testID={homeOrbLightsTestId(orbTestId)}
            pointerEvents="none"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            style={[
                {
                    position: "absolute",
                    left: lane.centreX,
                    top: lane.centreY,
                    width: 0,
                    height: 0,
                },
                anchorStyle,
            ]}
        >
            {lane.lights.map((light) => (
                <NativeConnectionLight
                    key={light.index}
                    testID={homeOrbLightTestId(orbTestId, light.index)}
                    active
                    orbRadius={lane.orbRadius}
                    midPoint={light.midPoint}
                    secondLastPoint={lane.secondLastPoint}
                    endPoint={lane.endPoint}
                    randomize
                    sharedMotionBuffer={buffer}
                    sharedMotionIndex={light.motionIndex}
                    visualFrozenElapsedMs={frozenElapsedMs}
                />
            ))}
        </Animated.View>
    );
}
