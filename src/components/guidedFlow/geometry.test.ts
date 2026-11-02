import {
    GUIDED_FLOW_CALLOUT_GAP,
    GUIDED_FLOW_SCREEN_MARGIN,
    calculateGuidedFlowLayout,
    guidedFlowCalloutWidth,
} from "@/src/components/guidedFlow/geometry";

const phone = { width: 390, height: 844, insetTop: 47, insetBottom: 34 };
const small = { width: 320, height: 568, insetTop: 20, insetBottom: 0 };

describe("guided-flow geometry", () => {
    it("pads a circular target into a round hole with the callout below", () => {
        const layout = calculateGuidedFlowLayout({
            target: { x: 101, y: 150, width: 176, height: 176 },
            spotlight: { shape: "circle", padding: 22 },
            placement: "below",
            calloutHeight: 250,
            viewport: phone,
        });

        expect(layout.target).toEqual({
            x: 79,
            y: 128,
            width: 220,
            height: 220,
        });
        expect(layout.targetCornerRadius).toBe(110);
        expect(layout.placement).toBe("below");
        expect(layout.callout.y).toBe(128 + 220 + GUIDED_FLOW_CALLOUT_GAP);
        // Centred, 16 from each edge (Figma 328 of 360).
        expect(layout.callout.x).toBe(GUIDED_FLOW_SCREEN_MARGIN);
        expect(layout.callout.width).toBe(390 - 32);
        // The caret points at the target's centre.
        expect(layout.caretX).toBe(189);
    });

    it("flips to the other side when the preferred side lacks room", () => {
        // The nav sits at the bottom: "below" cannot fit, so it goes above.
        const layout = calculateGuidedFlowLayout({
            target: { x: 47, y: 772, width: 296, height: 56 },
            spotlight: {
                shape: "rounded-rectangle",
                cornerRadius: 28,
                padding: 6,
            },
            placement: "below",
            calloutHeight: 230,
            viewport: phone,
        });

        expect(layout.placement).toBe("above");
        expect(layout.callout.y).toBe(766 - GUIDED_FLOW_CALLOUT_GAP - 230);
        expect(layout.targetCornerRadius).toBe(34);
        expect(layout.caretX).not.toBeNull();
    });

    it("flips an above-placement callout below a header target", () => {
        const layout = calculateGuidedFlowLayout({
            target: { x: 222, y: 30, width: 104, height: 36 },
            spotlight: {
                shape: "rounded-rectangle",
                cornerRadius: 18,
                padding: 6,
            },
            placement: "above",
            calloutHeight: 200,
            viewport: phone,
        });

        expect(layout.placement).toBe("below");
        // The caret stays inside the callout's straight edge near the target.
        expect(layout.caretX).toBeLessThanOrEqual(
            layout.callout.x + layout.callout.width - 28,
        );
    });

    it("overlaps the far edge of a tall target on a short screen, without a caret", () => {
        const layout = calculateGuidedFlowLayout({
            target: { x: 16, y: 120, width: 288, height: 330 },
            spotlight: {
                shape: "rounded-rectangle",
                cornerRadius: 24,
                padding: 4,
            },
            placement: "below",
            calloutHeight: 280,
            viewport: small,
        });

        // Neither side fits: the requested side, clamped on screen, so the
        // card's top (its header) stays clear.
        expect(layout.placement).toBe("below");
        expect(layout.callout.y).toBeGreaterThan(120 + 40);
        expect(layout.caretX).toBeNull();
        expect(layout.callout.y).toBeGreaterThanOrEqual(
            small.insetTop + GUIDED_FLOW_SCREEN_MARGIN,
        );
        expect(layout.callout.y + layout.callout.height).toBeLessThanOrEqual(
            small.height - small.insetBottom - GUIDED_FLOW_SCREEN_MARGIN,
        );
    });

    it("caps the callout at the safe area so it scrolls instead of clipping", () => {
        const layout = calculateGuidedFlowLayout({
            target: { x: 100, y: 100, width: 50, height: 50 },
            spotlight: { shape: "circle" },
            placement: "below",
            calloutHeight: 900,
            viewport: small,
        });

        const maxHeight =
            small.height -
            small.insetTop -
            small.insetBottom -
            2 * GUIDED_FLOW_SCREEN_MARGIN;
        expect(layout.calloutMaxHeight).toBe(maxHeight);
        expect(layout.callout.height).toBe(maxHeight);
        expect(layout.callout.y).toBe(
            small.insetTop + GUIDED_FLOW_SCREEN_MARGIN,
        );
    });

    it("fits 320-wide screens and caps the width on wide ones", () => {
        expect(guidedFlowCalloutWidth(small)).toBe(288);
        expect(guidedFlowCalloutWidth({ ...phone, width: 1440 })).toBe(400);
    });
});
