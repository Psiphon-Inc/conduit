import {
    GUIDED_FLOW_CALLOUT_GAP,
    GUIDED_FLOW_SCREEN_MARGIN,
    calculateGuidedFlowLayout,
    guidedFlowBlockerSlabs,
    guidedFlowCalloutWidth,
    guidedFlowHolePadding,
} from "@/src/components/guidedFlow/geometry";
import type { TargetRectangle } from "@/src/components/guidedFlow/types";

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

describe("the hole is centred on its target", () => {
    const navSpotlight = {
        shape: "rounded-rectangle" as const,
        cornerRadius: 28,
        padding: 6,
    };
    /** Distance from the target to the hole, per side. */
    const paddings = (
        target: TargetRectangle,
        hole: TargetRectangle,
    ): number[] => [
        target.x - hole.x,
        target.y - hole.y,
        hole.x + hole.width - (target.x + target.width),
        hole.y + hole.height - (target.y + target.height),
    ];

    it("pads the floating nav equally on every side where it sits 8px above the screen's bottom edge", () => {
        // The web lab and phones without a bottom inset: the nav (pill and
        // Ryve button) at 780…836 of 844. Clamping the hole to the screen
        // margin once cut its bottom padding to 0 (ring 7px above the nav,
        // ~1px below).
        const nav = { x: 47, y: 780, width: 296, height: 56 };
        const layout = calculateGuidedFlowLayout({
            target: nav,
            spotlight: navSpotlight,
            placement: "above",
            calloutHeight: 230,
            viewport: { width: 390, height: 844, insetTop: 0, insetBottom: 0 },
            keepTargetClear: true,
        });
        expect(paddings(nav, layout.target)).toEqual([6, 6, 6, 6]);
        expect(layout.targetCornerRadius).toBe(34);
        expect(layout.placement).toBe("above");
    });

    it("shrinks the padding on every side, not one, for a target nearer a screen edge than its padding", () => {
        const target = { x: 47, y: 836, width: 296, height: 4 };
        const viewport = { width: 390, height: 844 };
        // 4px below it, less the 2px that keep the ring on screen.
        expect(guidedFlowHolePadding(target, navSpotlight, viewport)).toBe(2);
        const layout = calculateGuidedFlowLayout({
            target,
            spotlight: navSpotlight,
            placement: "above",
            calloutHeight: 200,
            viewport: { ...viewport, insetTop: 0, insetBottom: 0 },
        });
        expect(paddings(target, layout.target)).toEqual([2, 2, 2, 2]);
        expect(layout.targetCornerRadius).toBe(30);
    });

    it("clips only a target that itself reaches past the screen, keeping the padding on its other sides", () => {
        const target = { x: 16, y: 700, width: 358, height: 300 };
        const layout = calculateGuidedFlowLayout({
            target,
            spotlight: { shape: "rounded-rectangle", cornerRadius: 24 },
            placement: "above",
            calloutHeight: 200,
            viewport: phone,
        });
        expect(layout.target).toEqual({
            x: 8,
            y: 692,
            width: 374,
            height: 844 - 2 - 692,
        });
    });

    it("keeps every Home tour target's padding symmetric at 390×844", () => {
        const viewport = {
            width: 390,
            height: 844,
            insetTop: 0,
            insetBottom: 0,
        };
        for (const [target, spotlight] of [
            [
                { x: 113, y: 125, width: 176, height: 176 },
                { shape: "circle" as const, padding: 22 },
            ],
            [
                { x: 227, y: 18, width: 103, height: 36 },
                {
                    shape: "rounded-rectangle" as const,
                    cornerRadius: 18,
                    padding: 6,
                },
            ],
            [
                { x: 16, y: 506, width: 358, height: 272 },
                {
                    shape: "rounded-rectangle" as const,
                    cornerRadius: 24,
                    padding: 4,
                },
            ],
            [{ x: 47, y: 780, width: 296, height: 56 }, navSpotlight],
        ] as const) {
            const layout = calculateGuidedFlowLayout({
                target,
                spotlight,
                placement: "below",
                calloutHeight: 240,
                viewport,
                keepTargetClear: true,
            });
            const sides = paddings(target, layout.target);
            expect(sides).toEqual(sides.map(() => spotlight.padding));
        }
    });
});

describe("Home tour step 3: the whole This Device card", () => {
    const spotlight = {
        shape: "rounded-rectangle" as const,
        cornerRadius: 24,
        padding: 4,
    };

    it("390×844: the card at the bottom of the screen, the callout above it with its caret", () => {
        const card = { x: 16, y: 506, width: 358, height: 272 };
        const layout = calculateGuidedFlowLayout({
            target: card,
            spotlight,
            placement: "above",
            calloutHeight: 240,
            viewport: { width: 390, height: 844, insetTop: 0, insetBottom: 0 },
            keepTargetClear: true,
        });
        expect(layout.target).toEqual({
            x: 12,
            y: 502,
            width: 366,
            height: 280,
        });
        expect(layout.placement).toBe("above");
        expect(layout.callout).toMatchObject({
            y: 502 - GUIDED_FLOW_CALLOUT_GAP - 240,
            height: 240,
        });
        expect(layout.caretX).toBe(195);
    });

    it("320×568: card and callout can't both fit; the callout keeps to the top margin and covers none of the card", () => {
        // Scrolled so the card's bottom is 12px above the screen's: a 280px
        // hole and a 260px callout need 560px, 536 are available.
        const card = { x: 16, y: 284, width: 288, height: 272 };
        const layout = calculateGuidedFlowLayout({
            target: card,
            spotlight,
            placement: "above",
            calloutHeight: 260,
            viewport: { width: 320, height: 568, insetTop: 0, insetBottom: 0 },
            keepTargetClear: true,
        });
        expect(layout.target).toEqual({
            x: 12,
            y: 280,
            width: 296,
            height: 280,
        });
        expect(layout.placement).toBe("above");
        expect(layout.callout).toMatchObject({ y: 16, height: 260 });
        // Its bottom stops above the card (inside the hole's padding at most).
        expect(layout.callout.y + layout.callout.height).toBeLessThanOrEqual(
            card.y,
        );
        // Too little gap for the caret: none.
        expect(layout.caretX).toBeNull();
    });

    it("a longer callout there (a longer translation) still leaves 44px and over half of the card uncovered", () => {
        const card = { x: 16, y: 284, width: 288, height: 272 };
        const layout = calculateGuidedFlowLayout({
            target: card,
            spotlight,
            placement: "above",
            calloutHeight: 300,
            viewport: { width: 320, height: 568, insetTop: 0, insetBottom: 0 },
            keepTargetClear: true,
        });
        expect(layout.placement).toBe("above");
        const covered =
            layout.callout.y + layout.callout.height - layout.target.y;
        expect(covered).toBe(36);
        expect(covered).toBeLessThan(layout.target.height / 2);
        expect(layout.caretX).toBeNull();
    });
});

describe("guidedFlowBlockerSlabs", () => {
    const viewport = { width: 390, height: 844 };
    const blocked = (slabs: TargetRectangle[], x: number, y: number) =>
        slabs.some(
            (slab) =>
                x >= slab.x &&
                x < slab.x + slab.width &&
                y >= slab.y &&
                y < slab.y + slab.height,
        );

    it("tiles the viewport around the hole, overlapping 1dp into it, and leaves the rest of the hole empty", () => {
        const hole = { x: 100, y: 200, width: 120, height: 50 };
        const slabs = guidedFlowBlockerSlabs(hole, viewport);
        expect(slabs).toEqual([
            { x: 0, y: 0, width: 390, height: 201 },
            { x: 0, y: 249, width: 390, height: 595 },
            { x: 0, y: 200, width: 101, height: 50 },
            { x: 219, y: 200, width: 171, height: 50 },
        ]);
        // Free from 1dp inside the hole's edges; blocked just outside.
        expect(blocked(slabs, 101, 201)).toBe(false);
        expect(blocked(slabs, 218.9, 248.9)).toBe(false);
        expect(blocked(slabs, 160, 225)).toBe(false);
        expect(blocked(slabs, 100.5, 225)).toBe(true);
        expect(blocked(slabs, 99.9, 225)).toBe(true);
        expect(blocked(slabs, 220, 225)).toBe(true);
        expect(blocked(slabs, 160, 199.9)).toBe(true);
        expect(blocked(slabs, 160, 250)).toBe(true);
    });

    it("leaves only 1dp edge blockers where the hole touches the viewport's edges", () => {
        // A full-width nav hole at the very bottom.
        const slabs = guidedFlowBlockerSlabs(
            { x: 0, y: 760, width: 390, height: 84 },
            viewport,
        );
        expect(slabs).toEqual([
            { x: 0, y: 0, width: 390, height: 761 },
            { x: 0, y: 843, width: 390, height: 1 },
            { x: 0, y: 760, width: 1, height: 84 },
            { x: 389, y: 760, width: 1, height: 84 },
        ]);
        expect(blocked(slabs, 195, 800)).toBe(false);
    });

    it("clamps a hole that extends past the viewport", () => {
        const slabs = guidedFlowBlockerSlabs(
            { x: -10, y: 800, width: 420, height: 100 },
            viewport,
        );
        expect(slabs[0]).toEqual({ x: 0, y: 0, width: 390, height: 801 });
        expect(blocked(slabs, 195, 799.9)).toBe(true);
        expect(blocked(slabs, 195, 820)).toBe(false);
    });
});

describe("keepTargetClear (interactive steps)", () => {
    // A 74px header low on a 320×568 screen: neither side fits a 260px
    // callout (above: 293 - 20 - 36 = 237; below: 552 - 387 = 165).
    const header = { x: 16, y: 297, width: 288, height: 66 };
    const spotlight = {
        shape: "rounded-rectangle" as const,
        cornerRadius: 24,
        padding: 4,
    };
    const uncovered = (
        layout: ReturnType<typeof calculateGuidedFlowLayout>,
    ) => {
        const { target, callout } = layout;
        const top = Math.max(target.y, callout.y);
        const bottom = Math.min(
            target.y + target.height,
            callout.y + callout.height,
        );
        return target.height - Math.max(0, bottom - top);
    };

    it("otherwise overlaps most of the target on the preferred side", () => {
        const layout = calculateGuidedFlowLayout({
            target: header,
            spotlight,
            placement: "below",
            calloutHeight: 260,
            viewport: small,
        });
        expect(layout.caretX).toBeNull();
        expect(uncovered(layout)).toBeLessThan(layout.target.height / 2);
    });

    it("keeps the whole callout on the roomier side, covering only the target's near edge", () => {
        const layout = calculateGuidedFlowLayout({
            target: header,
            spotlight,
            placement: "below",
            calloutHeight: 260,
            viewport: small,
            keepTargetClear: true,
        });
        expect(layout.placement).toBe("above");
        expect(layout.callout.height).toBe(260);
        expect(layout.callout.y).toBe(
            small.insetTop + GUIDED_FLOW_SCREEN_MARGIN,
        );
        // 3px of the 74px hole under the callout; the centre is free.
        expect(uncovered(layout)).toBe(71);
        expect(layout.calloutMaxHeight).toBe(568 - 20 - 16 - 16);
    });

    it("sits beside the target capped to the space there when covering would take too much", () => {
        // A 100px hole mid-screen and a 300px callout: pinned below it would
        // cover 78px; beside it below there are 202px.
        const layout = calculateGuidedFlowLayout({
            target: { x: 16, y: 230, width: 288, height: 100 },
            spotlight: { ...spotlight, padding: 0 },
            placement: "below",
            calloutHeight: 300,
            viewport: small,
            keepTargetClear: true,
        });
        expect(layout.placement).toBe("below");
        expect(layout.calloutMaxHeight).toBe(202);
        expect(layout.callout).toMatchObject({ y: 350, height: 202 });
        expect(layout.caretX).not.toBeNull();
        expect(uncovered(layout)).toBe(100);
    });

    it("changes nothing when a side fits, and overlaps when no side leaves a usable callout", () => {
        const fits = calculateGuidedFlowLayout({
            target: { ...header, y: 60 },
            spotlight,
            placement: "below",
            calloutHeight: 260,
            viewport: small,
            keepTargetClear: true,
        });
        expect(fits.placement).toBe("below");
        expect(fits.caretX).not.toBeNull();
        const tall = calculateGuidedFlowLayout({
            target: { x: 16, y: 120, width: 288, height: 330 },
            spotlight,
            placement: "below",
            calloutHeight: 260,
            viewport: small,
            keepTargetClear: true,
        });
        expect(tall.caretX).toBeNull();
        expect(tall.calloutMaxHeight).toBe(568 - 20 - 16 - 16);
    });
});

describe("guidedFlowBlockerSlabs with a rounded or circular hole", () => {
    const viewport = { width: 390, height: 844 };
    const covered = (slabs: TargetRectangle[], x: number, y: number) =>
        slabs.some(
            (slab) =>
                x >= slab.x &&
                x < slab.x + slab.width &&
                y >= slab.y &&
                y < slab.y + slab.height,
        );
    /** Inside the drawn hole: a rectangle with rounded corners. */
    const visible = (
        hole: TargetRectangle,
        radius: number,
        x: number,
        y: number,
    ) => {
        if (
            x < hole.x ||
            x >= hole.x + hole.width ||
            y < hole.y ||
            y >= hole.y + hole.height
        )
            return false;
        const cx = clamp(x, hole.x + radius, hole.x + hole.width - radius);
        const cy = clamp(y, hole.y + radius, hole.y + hole.height - radius);
        return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
    };
    function clamp(value: number, min: number, max: number) {
        return Math.min(Math.max(value, min), max);
    }
    /** Every point outside the drawn hole is blocked; most inside is free. */
    function expectAperture(
        hole: TargetRectangle,
        radius: number,
        minFree: number,
    ) {
        const slabs = guidedFlowBlockerSlabs(hole, viewport, radius);
        let inside = 0;
        let free = 0;
        for (let x = hole.x - 4; x < hole.x + hole.width + 4; x += 0.5)
            for (let y = hole.y - 4; y < hole.y + hole.height + 4; y += 0.5) {
                if (visible(hole, radius, x, y)) {
                    inside++;
                    if (!covered(slabs, x, y)) free++;
                } else
                    expect({ x, y, covered: covered(slabs, x, y) }).toEqual({
                        x,
                        y,
                        covered: true,
                    });
            }
        expect(free / inside).toBeGreaterThan(minFree);
        expect(
            covered(slabs, hole.x + hole.width / 2, hole.y + hole.height / 2),
        ).toBe(false);
        return slabs;
    }

    it("a circle (the orb): no touch outside the circle, its centre and most of it free", () => {
        expectAperture({ x: 79, y: 128, width: 220, height: 220 }, 110, 0.9);
    });

    it("a pill (the switch) and a rounded header", () => {
        // Small shapes lose relatively more to the 1dp overlap.
        expectAperture({ x: 260, y: 40, width: 112, height: 48 }, 24, 0.8);
        expectAperture({ x: 12, y: 480, width: 366, height: 70 }, 28, 0.9);
    });

    it("a neighbouring control in the box's corner, outside the circle, is blocked", () => {
        const hole = { x: 79, y: 128, width: 220, height: 220 };
        const slabs = guidedFlowBlockerSlabs(hole, viewport, 110);
        // A 44px orb button tucked into the box's top-right corner.
        const neighbour = { x: 262, y: 128, width: 44, height: 44 };
        for (let x = neighbour.x; x < neighbour.x + neighbour.width; x++)
            for (let y = neighbour.y; y < neighbour.y + neighbour.height; y++)
                if (!visible(hole, 110, x, y))
                    expect(covered(slabs, x, y)).toBe(true);
        // Its centre, outside the circle, can't be tapped through the hole.
        expect(covered(slabs, 284, 150)).toBe(true);
    });
});

describe("guidedFlowBlockerSlabs under native pixel snapping", () => {
    const viewport = { width: 411.43, height: 891.43 };
    /** Native layout: each edge snapped to the nearest physical pixel. */
    const snap = (slab: TargetRectangle, density: number) => {
        const round = (value: number) => Math.round(value * density) / density;
        const left = round(slab.x);
        const top = round(slab.y);
        return {
            x: left,
            y: top,
            width: round(slab.x + slab.width) - left,
            height: round(slab.y + slab.height) - top,
        };
    };
    const blocked = (slabs: TargetRectangle[], x: number, y: number) =>
        slabs.some(
            (slab) =>
                x >= slab.x &&
                x < slab.x + slab.width &&
                y >= slab.y &&
                y < slab.y + slab.height,
        );

    // Fractional holes as measured on devices: the orb's circle and a pill.
    const holes = [
        { hole: { x: 95.71, y: 129.15, width: 220.03, height: 220.03 } },
        { hole: { x: 263.37, y: 41.81, width: 111.62, height: 48.29 } },
    ].map(({ hole }) => ({
        hole,
        radius: Math.min(hole.width, hole.height) / 2,
    }));

    for (const density of [2, 2.625, 3])
        it(`blocks every point just outside the arc at ${density}x`, () => {
            for (const { hole, radius } of holes) {
                const slabs = guidedFlowBlockerSlabs(
                    hole,
                    viewport,
                    radius,
                ).map((slab) => snap(slab, density));
                const corners = [
                    [hole.x + radius, hole.y + radius, -1, -1],
                    [hole.x + hole.width - radius, hole.y + radius, 1, -1],
                    [hole.x + radius, hole.y + hole.height - radius, -1, 1],
                    [
                        hole.x + hole.width - radius,
                        hole.y + hole.height - radius,
                        1,
                        1,
                    ],
                ];
                const touchable: [number, number][] = [];
                for (const [cx, cy, sx, sy] of corners)
                    for (let step = 0; step <= 720; step++) {
                        const angle = (step / 720) * (Math.PI / 2);
                        // 0.01dp outside the arc.
                        const distance = radius + 0.01;
                        const x = cx + sx * Math.cos(angle) * distance;
                        const y = cy + sy * Math.sin(angle) * distance;
                        if (!blocked(slabs, x, y)) touchable.push([x, y]);
                    }
                expect(touchable).toEqual([]);
                // Just outside the box's straight edges too.
                const midX = hole.x + hole.width / 2;
                const midY = hole.y + hole.height / 2;
                for (const [x, y] of [
                    [midX, hole.y - 0.01],
                    [midX, hole.y + hole.height + 0.01],
                    [hole.x - 0.01, midY],
                    [hole.x + hole.width + 0.01, midY],
                ])
                    expect(blocked(slabs, x, y)).toBe(true);
                // The centre stays usable.
                expect(blocked(slabs, midX, midY)).toBe(false);
            }
        });

    it("the reported sliver at 3x: just outside the arc, above a strip's snapped top, is blocked", () => {
        const { hole, radius } = holes[0];
        const slabs = guidedFlowBlockerSlabs(hole, viewport, radius).map(
            (slab) => snap(slab, 3),
        );
        // Sample a fine grid over the top-left corner square: every point
        // outside the circle is blocked.
        const cx = hole.x + radius;
        const cy = hole.y + radius;
        const touchable: [number, number][] = [];
        for (let x = hole.x - 0.5; x < cx; x += 0.05)
            for (let y = hole.y - 0.5; y < hole.y + 30; y += 0.05)
                if (
                    Math.hypot(x - cx, y - cy) > radius &&
                    !blocked(slabs, x, y)
                )
                    touchable.push([x, y]);
        expect(touchable).toEqual([]);
    });
});
