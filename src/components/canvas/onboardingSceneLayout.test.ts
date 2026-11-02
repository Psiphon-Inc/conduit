import {
    EXPLANATION_ORB_MARGIN,
    explanationLayout,
} from "@/src/components/canvas/onboardingSceneLayout";

// Panel sizes: 390×844 and 320×568 screens (panel = column − 2, height =
// 30% of the window clamped 132–268, minus its border), a short screen at
// the 132 floor, and the 600 column on wide web.
const PANELS: [number, number][] = [
    [356, 251],
    [286, 168],
    [286, 130],
    [566, 266],
];

describe("explanation scene layout", () => {
    test.each(PANELS)(
        "%s×%s: the whole story fits — phone, bands, orb between them, logo",
        (width, height) => {
            const { leftBand, rightBand, phone, logo, orb } = explanationLayout(
                width,
                height,
            );
            const gap = EXPLANATION_ORB_MARGIN - 0.01;
            // Orb fully inside the panel and between the bands, with margin.
            expect(orb.cy - orb.radius).toBeGreaterThanOrEqual(gap);
            expect(orb.cy + orb.radius).toBeLessThanOrEqual(height - gap);
            expect(orb.cx - orb.radius).toBeGreaterThanOrEqual(
                leftBand.x + leftBand.width + gap,
            );
            expect(orb.cx + orb.radius).toBeLessThanOrEqual(rightBand.x - gap);
            expect(orb.radius).toBeLessThanOrEqual(height / 2.5);
            expect(orb.radius).toBeGreaterThan(height / 5);
            // Phone on the left of the firewall band, inside the panel.
            expect(phone.x + phone.width).toBeLessThanOrEqual(leftBand.x);
            expect(phone.y).toBeGreaterThanOrEqual(0);
            expect(phone.y + phone.height).toBeLessThanOrEqual(height);
            // Psiphon logo inside the right band and the panel.
            expect(logo.x).toBeGreaterThanOrEqual(rightBand.x);
            expect(logo.x + logo.size).toBeLessThanOrEqual(width);
            expect(logo.y).toBeGreaterThanOrEqual(0);
            expect(logo.y + logo.size).toBeLessThanOrEqual(height);
        },
    );

    test("keeps 2.5's composition in 2.5's own scene (390 wide, short)", () => {
        const { orb } = explanationLayout(390, 190);
        expect(orb.radius).toBeCloseTo(190 / 2.5);
        // 2.5 left the orb 2px from the right band; the margin nudges it.
        expect(Math.abs(orb.cx - 390 * 0.6)).toBeLessThanOrEqual(
            EXPLANATION_ORB_MARGIN,
        );
    });
});
