/**
 * Home connection lights (decision, “Connection lights
 * restored”): 2.5's flying lights on the 2.6 Home orbs, one per connected
 * peer (`HomeOrb.lights`, already clamped), in place of the orbiting
 * peer marks.
 *
 * The motion is 2.5's, unchanged (`connectionLightMotion`): each light
 * spawns below its orb inside a wedge, fades in as it nears the rim, passes
 * behind the orb body through the centre (a white pulse just inside each
 * rim), leaves through the top and fades, then ping-pongs back, looping on
 * a seeded 3.5–6.5 s period. Only the geometry is adapted to the Home
 * composition; this module builds it, `HomeOrbLights` draws it.
 */
import {
    type ConnectionLightMotionPlan,
    type ConnectionLightMotionSpec,
    type ConnectionLightPoint,
    connectionLightSeed,
    createConnectionLightMotionPlan,
} from "@/src/components/canvas/connectionLightMotion";
import {
    HOME_ORB_CIRCLES,
    placeHomeOrb,
} from "@/src/components/home/orb/homeOrbGeometry";
import {
    type HomeOrb,
    type HomeOrbSlot,
} from "@/src/components/home/orb/homeOrbSemantics";
import { clampLights } from "@/src/components/orb-scene/orbUtils";
import { visualTestLightElapsedMs } from "@/src/components/orb-scene/visualTestControl";

/** 2.5's lane mid point: lights pass through the orb centre. */
const HOME_ORB_LIGHT_MID_POINT: ConnectionLightPoint = { x: 0, y: 0 };

/**
 * Spawn distance scale (2.5 `lightSpawnXRangeScale`). The small orbs keep
 * 2.5's full 1.8–2.6 r. The centre orb sits 16 px above the feed, so at
 * full scale most of its lights would spawn under the cards; 0.75 keeps the
 * spawn outside the rim (1.35–1.95 r) and about half of it above the feed
 * (the rest shows faintly through the glass cards).
 */
export const HOME_ORB_LIGHT_SPAWN_SCALE: Readonly<Record<HomeOrbSlot, number>> =
    {
        centre: 0.75,
        left: 1,
        pool: 1,
    };

/**
 * 2.5's scene scale for the vertical bias of hosted lanes: the Figma frame
 * width (360), so the bias is the same at every stage width. The Figma
 * small orbs are 2.5's hosted orbs (radius 0.1 / 0.075 of the scene).
 */
const HOME_ORB_LIGHT_SCENE_WIDTH = 360;

/**
 * The frozen light clock (visual lab `frozen`, unit tests): the middle of
 * the 2.5 scrub window, as 2.5's `lights-multiple` scenario.
 */
export const HOME_ORB_FROZEN_LIGHT_ELAPSED_MS = visualTestLightElapsedMs(0.5);

export interface HomeOrbLight extends ConnectionLightMotionSpec {
    /** Index within its orb (stable React key and seed). */
    readonly index: number;
    /** Slot in the scene's shared `[lfo, x, y]` motion buffer. */
    readonly motionIndex: number;
    readonly seed: number;
    readonly motionPlan: ConnectionLightMotionPlan;
}

export interface HomeOrbLightLane {
    readonly slot: HomeOrbSlot;
    /** Orb centre in stage coordinates (before the idle float). */
    readonly centreX: number;
    readonly centreY: number;
    readonly orbRadius: number;
    readonly secondLastPoint: ConnectionLightPoint;
    readonly endPoint: ConnectionLightPoint;
    readonly lights: readonly HomeOrbLight[];
}

/**
 * 2.5 lane rules (`OrbSceneNative` lane specs): the large orb is the
 * "local" lane (exit 2 r, no vertical bias); the small orbs are hosted
 * lanes (exit 1.8 r, a narrower spawn wedge the smaller the orb).
 */
function laneShape(slot: HomeOrbSlot, orbRadius: number) {
    if (slot === "centre") {
        return { verticalBias: 0, exitDistance: orbRadius * 2 };
    }
    const sizeRatio = HOME_ORB_CIRCLES[slot].r / HOME_ORB_LIGHT_SCENE_WIDTH;
    return {
        verticalBias: Math.max(0, Math.min(1, (0.12 - sizeRatio) / 0.05)),
        exitDistance: orbRadius * 1.8,
    };
}

/**
 * One lane per orb with lights, in orb order; motion indexes run across
 * lanes so the whole scene shares one motion buffer. Seeds derive from
 * `home-<slot>-<index>`, so a light keeps its path as counts change.
 */
export function resolveHomeOrbLightLanes(
    orbs: readonly Pick<HomeOrb, "slot" | "lights">[],
    width: number,
): readonly HomeOrbLightLane[] {
    let motionIndex = 0;
    const lanes: HomeOrbLightLane[] = [];
    for (const orb of orbs) {
        const count = clampLights(orb.lights);
        if (count === 0) continue;
        const { left, top, radius } = placeHomeOrb(orb.slot, width);
        const { verticalBias, exitDistance } = laneShape(orb.slot, radius);
        const secondLastPoint = { x: 0, y: -exitDistance * 0.5 };
        const endPoint = { x: 0, y: -exitDistance };
        const lights = Array.from({ length: count }, (_, index) => {
            const seed = connectionLightSeed(`home-${orb.slot}-${index}`);
            return {
                index,
                motionIndex: motionIndex++,
                seed,
                motionPlan: createConnectionLightMotionPlan(
                    seed,
                    radius,
                    HOME_ORB_LIGHT_SPAWN_SCALE[orb.slot],
                    verticalBias,
                ),
                orbRadius: radius,
                midPoint: HOME_ORB_LIGHT_MID_POINT,
                secondLastPoint,
                endPoint,
            };
        });
        lanes.push({
            slot: orb.slot,
            centreX: left + radius,
            centreY: top + radius,
            orbRadius: radius,
            secondLastPoint,
            endPoint,
            lights,
        });
    }
    return lanes;
}

/**
 * Whether the scene's light clock advances. As in 2.5 it stops under Reduce
 * Motion (the lights stay where they are: static, still one per peer), and
 * also while the orbs' idle motion is off (Home unfocused, lab `frozen`),
 * while the app is in the background, and with no lights to move.
 */
export function homeOrbLightClockRuns({
    motion,
    reducedMotion,
    appActive,
    lightCount,
}: {
    readonly motion: boolean;
    readonly reducedMotion: boolean;
    readonly appActive: boolean;
    readonly lightCount: number;
}): boolean {
    return motion && !reducedMotion && appActive && lightCount > 0;
}
