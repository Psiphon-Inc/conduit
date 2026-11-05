import {
    SLIDER_DOT_MIN_SPACING,
    sliderAdjacentStep,
    sliderCeilingIndex,
    sliderDragStep,
    sliderNearestIndex,
    sliderPositionOf,
    sliderStepDots,
    sliderStepValues,
} from "@/src/components/sliderSteps";

const PEERS = sliderStepValues(1, 25);
/** Half steps below 5, whole steps to 10: uneven values, even spacing. */
const SPEED = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 9, 10];

describe("sliderStepValues", () => {
    test("defaults to every integer from min to max", () => {
        expect(sliderStepValues(2, 5)).toEqual([2, 3, 4, 5]);
        expect(PEERS).toHaveLength(25);
    });

    test("uses explicit steps when given", () => {
        expect(sliderStepValues(1, 10, SPEED)).toEqual(SPEED);
    });

    test("an empty range still has one value", () => {
        expect(sliderStepValues(3, 1)).toEqual([3]);
    });
});

describe("sliderPositionOf (thumb and marker placement)", () => {
    test("steps sit evenly along the track by index", () => {
        expect(sliderPositionOf(1, PEERS)).toBe(0);
        expect(sliderPositionOf(25, PEERS)).toBe(1);
        expect(sliderPositionOf(13, PEERS)).toBe(0.5);
        // 2 MB/s is the third of 14 steps; 6 MB/s the tenth.
        expect(sliderPositionOf(2, SPEED)).toBeCloseTo(2 / 13);
        expect(sliderPositionOf(6, SPEED)).toBeCloseTo(9 / 13);
    });

    test("a value between steps (e.g. a legacy normal rate) interpolates", () => {
        expect(sliderPositionOf(2.25, SPEED)).toBeCloseTo(2.5 / 13);
        expect(sliderPositionOf(5.5, SPEED)).toBeCloseTo(8.5 / 13);
    });

    test("values outside the steps clamp to the ends", () => {
        expect(sliderPositionOf(0.5, SPEED)).toBe(0);
        expect(sliderPositionOf(60, SPEED)).toBe(1);
        expect(sliderPositionOf(4, [4])).toBe(0);
    });
});

describe("sliderNearestIndex / sliderCeilingIndex", () => {
    test("nearest step, the lower one on a tie", () => {
        expect(sliderNearestIndex(2.4, SPEED)).toBe(3);
        expect(sliderNearestIndex(1.25, SPEED)).toBe(0);
        expect(sliderNearestIndex(99, SPEED)).toBe(SPEED.length - 1);
    });

    test("the ceiling is the last step at or below it", () => {
        expect(sliderCeilingIndex(PEERS, 2)).toBe(1);
        expect(sliderCeilingIndex(SPEED, 2.3)).toBe(2);
        expect(sliderCeilingIndex(SPEED, 0.5)).toBe(0);
        expect(sliderCeilingIndex(SPEED, 99)).toBe(SPEED.length - 1);
        expect(sliderCeilingIndex(SPEED)).toBe(SPEED.length - 1);
    });
});

describe("sliderDragStep (clamp at the ceiling)", () => {
    const ceiling = sliderCeilingIndex(PEERS, 2); // Normal: 2 → index 1

    test("below the ceiling the thumb follows the finger and rounds to a step", () => {
        expect(sliderDragStep(0, 25, ceiling)).toEqual({
            index: 0,
            position: 0,
            pushing: false,
        });
        const near = sliderDragStep(0.03, 25, ceiling);
        expect(near.index).toBe(1);
        expect(near.position).toBeCloseTo(0.03);
        expect(near.pushing).toBe(false);
    });

    test("past the ceiling the thumb stays at the marker and reports the push", () => {
        for (const finger of [0.5, 1, 1.4])
            expect(sliderDragStep(finger, 25, ceiling)).toEqual({
                index: 1,
                position: 1 / 24,
                pushing: true,
            });
    });

    test("within half a step past the ceiling: pinned, not yet pushing", () => {
        const step = sliderDragStep(1 / 24 + 0.01, 25, ceiling);
        expect(step).toEqual({ index: 1, position: 1 / 24, pushing: false });
    });

    test("no ceiling: the whole track", () => {
        expect(sliderDragStep(1, 25, 24)).toEqual({
            index: 24,
            position: 1,
            pushing: false,
        });
    });

    test("uneven steps map by index", () => {
        const step = sliderDragStep(9 / 13, SPEED.length, SPEED.length - 1);
        expect(SPEED[step.index]).toBe(6);
    });

    test("a single step never moves", () => {
        expect(sliderDragStep(0.7, 1, 0)).toEqual({
            index: 0,
            position: 0,
            pushing: false,
        });
    });
});

describe("sliderAdjacentStep (screen reader adjust)", () => {
    test("moves one step, half steps included", () => {
        expect(sliderAdjacentStep(1.5, 1, SPEED, SPEED.length - 1)).toEqual({
            value: 2,
            blocked: false,
        });
        expect(sliderAdjacentStep(6, -1, SPEED, SPEED.length - 1)).toEqual({
            value: 5,
            blocked: false,
        });
    });

    test("a value between steps moves to its neighbours, never past them", () => {
        expect(sliderAdjacentStep(2.3, 1, SPEED, SPEED.length - 1)).toEqual({
            value: 2.5,
            blocked: false,
        });
        expect(sliderAdjacentStep(2.3, -1, SPEED, SPEED.length - 1)).toEqual({
            value: 2,
            blocked: false,
        });
    });

    test("an increment at the ceiling is refused and keeps the value", () => {
        expect(sliderAdjacentStep(2, 1, PEERS, 1)).toEqual({
            value: 2,
            blocked: true,
        });
        // Never lowers a value, even one above the ceiling.
        expect(sliderAdjacentStep(9, 1, PEERS, 1)).toEqual({
            value: 9,
            blocked: true,
        });
        // An off-step ceiling that is itself a step (2.3 inserted).
        const withNormal = [1, 1.5, 2, 2.3, 2.5, 3];
        expect(sliderAdjacentStep(2.3, 1, withNormal, 3)).toEqual({
            value: 2.3,
            blocked: true,
        });
        expect(sliderAdjacentStep(2, 1, withNormal, 3)).toEqual({
            value: 2.3,
            blocked: false,
        });
        expect(sliderAdjacentStep(2.3, -1, withNormal, 3)).toEqual({
            value: 2,
            blocked: false,
        });
    });

    test("a decrement at the bottom stays there", () => {
        expect(sliderAdjacentStep(1, -1, PEERS, 24)).toEqual({
            value: 1,
            blocked: false,
        });
    });
});

describe("sliderStepDots", () => {
    test("one dot per step when they fit (≤ 25 for peers)", () => {
        const dots = sliderStepDots(PEERS, 300);
        expect(dots).toHaveLength(25);
        expect(dots[0]).toEqual({ index: 0, value: 1, position: 0 });
    });

    test("only whole-number steps get a dot", () => {
        const dots = sliderStepDots(SPEED, 400);
        expect(dots.map((dot) => dot.value)).toEqual([
            1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
        ]);
    });

    test("thinned to multiples of 2, 5 or 10 at narrow widths", () => {
        const speed40 = [
            ...SPEED.slice(0, 8),
            ...Array.from({ length: 36 }, (_, at) => 5 + at),
        ];
        const at = (width: number) =>
            sliderStepDots(speed40, width).map((dot) => dot.value);
        // 43 gaps: every whole MB/s needs 43 × 7 = 301 px.
        expect(at(320)).toHaveLength(40);
        expect(at(250)).toEqual(
            Array.from({ length: 20 }, (_, index) => (index + 1) * 2),
        );
        expect(at(100)).toEqual([5, 10, 15, 20, 25, 30, 35, 40]);
        expect(at(50)).toEqual([10, 20, 30, 40]);
        expect(at(10)).toEqual([]);
        for (const width of [320, 250, 100, 50]) {
            const dots = sliderStepDots(speed40, width);
            for (let index = 1; index < dots.length; index++)
                expect(
                    (dots[index].position - dots[index - 1].position) * width,
                ).toBeGreaterThanOrEqual(SLIDER_DOT_MIN_SPACING);
        }
    });

    test("no track, no dots", () => {
        expect(sliderStepDots(PEERS, 0)).toEqual([]);
        expect(sliderStepDots([3], 300)).toEqual([]);
    });
});
