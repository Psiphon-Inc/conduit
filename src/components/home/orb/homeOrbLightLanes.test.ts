import { connectionLightSeed } from "@/src/components/canvas/connectionLightMotion";
import { placeHomeOrb } from "@/src/components/home/orb/homeOrbGeometry";
import {
    HOME_ORB_LIGHT_SPAWN_SCALE,
    homeOrbLightClockRuns,
    resolveHomeOrbLightLanes,
} from "@/src/components/home/orb/homeOrbLightLanes";
import { HOME_ORB_LIGHT_CAP } from "@/src/components/home/orb/homeOrbSemantics";

describe("resolveHomeOrbLightLanes", () => {
    test("no lights, no lanes", () => {
        expect(
            resolveHomeOrbLightLanes(
                [
                    { slot: "centre", lights: 0 },
                    { slot: "pool", lights: 0 },
                ],
                360,
            ),
        ).toEqual([]);
    });

    test("one lane per orb with lights, min(n, cap) lights, one shared motion buffer", () => {
        const lanes = resolveHomeOrbLightLanes(
            [
                { slot: "centre", lights: 3 },
                { slot: "left", lights: 0 },
                { slot: "pool", lights: 40 },
            ],
            360,
        );
        expect(lanes.map((lane) => [lane.slot, lane.lights.length])).toEqual([
            ["centre", 3],
            ["pool", HOME_ORB_LIGHT_CAP],
        ]);
        expect(
            lanes.flatMap((lane) =>
                lane.lights.map((light) => light.motionIndex),
            ),
        ).toEqual(
            Array.from({ length: 3 + HOME_ORB_LIGHT_CAP }, (_, index) => index),
        );
    });

    test("lanes sit on their orb's centre and follow 2.5's lane shape", () => {
        for (const width of [320, 390]) {
            const lanes = resolveHomeOrbLightLanes(
                [
                    { slot: "centre", lights: 12 },
                    { slot: "left", lights: 12 },
                    { slot: "pool", lights: 12 },
                ],
                width,
            );
            for (const lane of lanes) {
                const place = placeHomeOrb(lane.slot, width);
                expect(lane.centreX).toBeCloseTo(place.left + place.radius);
                expect(lane.centreY).toBeCloseTo(place.top + place.radius);
                expect(lane.orbRadius).toBeCloseTo(place.radius);
                // Exit straight up: 2 r for the large ("local") orb, 1.8 r
                // for the small ("hosted") ones.
                const exit = lane.slot === "centre" ? 2 : 1.8;
                expect(lane.endPoint.x).toBe(0);
                expect(lane.endPoint.y).toBeCloseTo(-exit * place.radius);
                expect(lane.secondLastPoint.y).toBeCloseTo(
                    (-exit * place.radius) / 2,
                );
                for (const light of lane.lights) {
                    const { spawnX, spawnY } = light.motionPlan;
                    const distance = Math.hypot(spawnX, spawnY);
                    // Spawned below the orb, outside its rim, within
                    // 2.5's 1.8–2.6 r scaled for this orb.
                    expect(spawnY).toBeGreaterThan(0);
                    expect(distance).toBeGreaterThan(place.radius);
                    const scale = HOME_ORB_LIGHT_SPAWN_SCALE[lane.slot];
                    expect(distance).toBeGreaterThanOrEqual(
                        1.8 * scale * place.radius - 1e-6,
                    );
                    expect(distance).toBeLessThanOrEqual(
                        2.6 * scale * place.radius + 1e-6,
                    );
                    expect(light.orbRadius).toBeCloseTo(place.radius);
                }
            }
        }
    });

    test("a light keeps its seeded path as the count changes", () => {
        const [two] = resolveHomeOrbLightLanes(
            [{ slot: "left", lights: 2 }],
            360,
        );
        const [five] = resolveHomeOrbLightLanes(
            [{ slot: "left", lights: 5 }],
            360,
        );
        expect(two.lights.map((light) => light.seed)).toEqual([
            connectionLightSeed("home-left-0"),
            connectionLightSeed("home-left-1"),
        ]);
        expect(
            five.lights.slice(0, 2).map((light) => light.motionPlan),
        ).toEqual(two.lights.map((light) => light.motionPlan));
    });
});

describe("homeOrbLightClockRuns (2.5 Reduce Motion: lights stay, static)", () => {
    const base = {
        motion: true,
        reducedMotion: false,
        appActive: true,
        lightCount: 3,
    };

    test("runs while Home shows live lights", () => {
        expect(homeOrbLightClockRuns(base)).toBe(true);
    });

    test("stops under Reduce Motion, unfocused/frozen, backgrounded, or without lights", () => {
        expect(homeOrbLightClockRuns({ ...base, reducedMotion: true })).toBe(
            false,
        );
        expect(homeOrbLightClockRuns({ ...base, motion: false })).toBe(false);
        expect(homeOrbLightClockRuns({ ...base, appActive: false })).toBe(
            false,
        );
        expect(homeOrbLightClockRuns({ ...base, lightCount: 0 })).toBe(false);
    });
});
