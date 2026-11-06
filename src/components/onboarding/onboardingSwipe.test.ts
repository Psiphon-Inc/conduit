import {
    ONBOARDING_PAGES,
    type OnboardingPage,
    forwardPages,
    onboardingDotLevel,
    onboardingDragPosition,
    onboardingPageOffset,
    onboardingSwipeBounds,
    rubberBand,
    settleOnboardingSwipe,
} from "@/src/components/onboarding/onboardingSwipe";

const ALL: readonly OnboardingPage[] = ONBOARDING_PAGES;
const WITHOUT_NOTIFICATIONS: readonly OnboardingPage[] = ONBOARDING_PAGES.slice(
    0,
    2,
);

const bounds = (
    current: number,
    {
        pages = ALL,
        privacyAccepted = false,
        pageCountKnown = true,
    }: {
        pages?: readonly OnboardingPage[];
        privacyAccepted?: boolean;
        pageCountKnown?: boolean;
    } = {},
) =>
    onboardingSwipeBounds({
        pages,
        current,
        privacyAccepted,
        pageCountKnown,
    });

describe("onboardingSwipeBounds", () => {
    test("Welcome: forward to Your privacy, nothing before it", () => {
        expect(bounds(0)).toEqual({ min: 0, max: 1 });
        expect(bounds(0, { pages: WITHOUT_NOTIFICATIONS })).toEqual({
            min: 0,
            max: 1,
        });
    });

    test("Your privacy before Accept and continue: back only", () => {
        expect(bounds(1)).toEqual({ min: 0, max: 1 });
    });

    test("Your privacy once accepted (or on a replay): forward to Stay up to date", () => {
        expect(bounds(1, { privacyAccepted: true })).toEqual({
            min: 0,
            max: 2,
        });
    });

    test("Your privacy, accepted, while the page count is unknown: back only", () => {
        expect(
            bounds(1, { privacyAccepted: true, pageCountKnown: false }),
        ).toEqual({ min: 0, max: 1 });
    });

    test("Your privacy as the last page (Stay up to date skipped): back only, even accepted", () => {
        expect(
            bounds(1, {
                pages: WITHOUT_NOTIFICATIONS,
                privacyAccepted: true,
            }),
        ).toEqual({ min: 0, max: 1 });
    });

    test("Stay up to date: back only, accepted or not", () => {
        expect(bounds(2, { privacyAccepted: true })).toEqual({
            min: 1,
            max: 2,
        });
        expect(bounds(2)).toEqual({ min: 1, max: 2 });
    });
});

describe("drag and release", () => {
    const width = 400;

    test("forward is a drag to the left, mirrored right-to-left", () => {
        expect(forwardPages(-200, width, false)).toBe(0.5);
        expect(forwardPages(200, width, false)).toBe(-0.5);
        expect(forwardPages(200, width, true)).toBe(0.5);
        expect(forwardPages(-200, width, true)).toBe(-0.5);
        expect(forwardPages(-200, 0, false)).toBe(0);
    });

    test("rubber band: resists from the start and never passes 30% of a page", () => {
        expect(rubberBand(0)).toBe(0);
        expect(rubberBand(-1)).toBe(0);
        expect(rubberBand(0.1)).toBeLessThan(0.1);
        expect(rubberBand(0.1)).toBeGreaterThan(0.03);
        expect(rubberBand(1)).toBeLessThan(0.3);
        expect(rubberBand(100)).toBeLessThan(0.3);
        expect(rubberBand(0.5)).toBeLessThan(rubberBand(1));
    });

    test("between the bounds the pager follows the finger", () => {
        const position = onboardingDragPosition({
            start: 0,
            translationX: -100,
            width,
            rtl: false,
            bounds: bounds(0),
        });
        expect(position).toBeCloseTo(0.25);
        expect(
            onboardingDragPosition({
                start: 0,
                translationX: 100,
                width,
                rtl: true,
                bounds: bounds(0),
            }),
        ).toBeCloseTo(0.25);
    });

    test("past a gated edge it rubber-bands: Your privacy unaccepted, Stay up to date, back on Welcome", () => {
        const forward = (current: number, rtl = false, accepted = false) =>
            onboardingDragPosition({
                start: current,
                translationX: (rtl ? 1 : -1) * width,
                width,
                rtl,
                bounds: bounds(current, { privacyAccepted: accepted }),
            });
        expect(forward(1)).toBeCloseTo(1 + rubberBand(1));
        expect(forward(1, true)).toBeCloseTo(1 + rubberBand(1));
        expect(forward(2, false, true)).toBeCloseTo(2 + rubberBand(1));
        expect(forward(1, false, true)).toBeCloseTo(2);
        expect(
            onboardingDragPosition({
                start: 0,
                translationX: width,
                width,
                rtl: false,
                bounds: bounds(0),
            }),
        ).toBeCloseTo(-rubberBand(1));
    });

    const settle = (
        current: number,
        position: number,
        velocityX: number,
        {
            rtl = false,
            privacyAccepted = false,
        }: { rtl?: boolean; privacyAccepted?: boolean } = {},
    ) =>
        settleOnboardingSwipe({
            position,
            velocityX,
            rtl,
            bounds: bounds(current, { privacyAccepted }),
        });

    test("a release past half a page turns it; short of half it springs back", () => {
        expect(settle(0, 0.6, 0)).toBe(1);
        expect(settle(0, 0.4, 0)).toBe(0);
        expect(settle(1, 0.4, 0)).toBe(0);
        expect(settle(1, 0.6, 0)).toBe(1);
    });

    test("a fling turns the page even when short of half, but only the way it moved", () => {
        // Left-to-right: a forward fling moves to the left (negative).
        expect(settle(0, 0.1, -800)).toBe(1);
        expect(settle(0, 0.1, 800)).toBe(0);
        expect(settle(1, 0.9, 800)).toBe(0);
        // Right-to-left mirrors it.
        expect(settle(0, 0.1, 800, { rtl: true })).toBe(1);
        expect(settle(1, 0.9, -800, { rtl: true })).toBe(0);
        // A slow drift does not.
        expect(settle(0, 0.1, -200)).toBe(0);
    });

    test("a page grabbed mid-turn settles the way it is moved", () => {
        // A button turn from Welcome to Your privacy, caught at 0.3 and
        // flung forward, or let go at 0.8.
        expect(settle(1, 0.3, -800)).toBe(1);
        expect(settle(1, 0.8, 0)).toBe(1);
        // Caught at 0.6 and flung back.
        expect(settle(1, 0.6, 800)).toBe(0);
    });

    test("a release never settles past a gate", () => {
        // Your privacy, not accepted: even a full drag and a fling.
        expect(settle(1, 1 + rubberBand(1), -2000)).toBe(1);
        // Accepted: the same swipe reaches Stay up to date.
        expect(settle(1, 1.7, -2000, { privacyAccepted: true })).toBe(2);
        // Stay up to date: forward does nothing.
        expect(
            settle(2, 2 + rubberBand(1), -2000, { privacyAccepted: true }),
        ).toBe(2);
        // Back from Welcome does nothing.
        expect(settle(0, -rubberBand(1), 2000)).toBe(0);
    });
});

describe("geometry", () => {
    test("the next page sits a width away in the reading direction", () => {
        expect(onboardingPageOffset(1, 0, 400, false)).toBe(400);
        expect(onboardingPageOffset(1, 0, 400, true)).toBe(-400);
        expect(onboardingPageOffset(0, 0.5, 400, false)).toBe(-200);
        expect(onboardingPageOffset(1, 1, 400, true)).toBeCloseTo(0);
    });

    test("dots: the current page's dot lit, neighbours sharing the light mid-swipe", () => {
        expect(onboardingDotLevel(0, 0)).toBe(1);
        expect(onboardingDotLevel(1, 0)).toBe(0);
        expect(onboardingDotLevel(2, 0)).toBe(0);
        expect(onboardingDotLevel(0, 0.25)).toBe(0.75);
        expect(onboardingDotLevel(1, 0.25)).toBe(0.25);
    });
});
