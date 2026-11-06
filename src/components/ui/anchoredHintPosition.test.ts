import {
    ANCHORED_HINT_ARROW,
    ANCHORED_HINT_GAP,
    ANCHORED_HINT_MAX_WIDTH,
    ANCHORED_HINT_MIN_WIDTH,
    ANCHORED_HINT_RADIUS,
    anchoredHintBounds,
    anchoredHintRoom,
    planAnchoredHint,
    positionAnchoredHint,
} from "@/src/components/ui/anchoredHintPosition";

// A 390×800 phone screen inset by 8 on each side.
const bounds = { x: 8, y: 8, width: 374, height: 784 };
// The Home header switch: right-hand side of the header row.
const headerSwitch = { x: 222, y: 18, width: 112, height: 36 };
// The main orb: centred below the header.
const orb = { x: 113, y: 124, width: 176, height: 176 };

describe("planAnchoredHint", () => {
    test("left of the switch, as wide as the space beside it allows", () => {
        const plan = planAnchoredHint({
            anchor: headerSwitch,
            bounds,
            placement: "left",
        });
        expect(plan.placement).toBe("left");
        const room = headerSwitch.x - ANCHORED_HINT_GAP - bounds.x;
        expect(plan.maxWidth).toBe(Math.min(ANCHORED_HINT_MAX_WIDTH, room));
    });

    test("too little room on the left flips to the right, then below", () => {
        const nearLeft = { x: 30, y: 18, width: 112, height: 36 };
        expect(
            planAnchoredHint({ anchor: nearLeft, bounds, placement: "left" })
                .placement,
        ).toBe("right");
        const wide = { x: 40, y: 18, width: 310, height: 36 };
        expect(
            planAnchoredHint({ anchor: wide, bounds, placement: "left" }),
        ).toEqual({ placement: "below", maxWidth: ANCHORED_HINT_MAX_WIDTH });
    });

    test("above the orb, falling back below it when the orb touches the top", () => {
        expect(
            planAnchoredHint({ anchor: orb, bounds, placement: "above" }),
        ).toEqual({ placement: "above", maxWidth: ANCHORED_HINT_MAX_WIDTH });
        expect(
            planAnchoredHint({
                anchor: { ...orb, y: 20 },
                bounds,
                placement: "above",
            }).placement,
        ).toBe("below");
    });

    test("a narrow screen limits the bubble's width", () => {
        const narrow = { x: 8, y: 8, width: 180, height: 600 };
        expect(
            planAnchoredHint({
                anchor: { x: 40, y: 300, width: 100, height: 100 },
                bounds: narrow,
                placement: "above",
            }).maxWidth,
        ).toBe(180);
    });

    test("no room anywhere keeps the requested side", () => {
        const tiny = { x: 0, y: 0, width: 100, height: 60 };
        const plan = planAnchoredHint({
            anchor: { x: 10, y: 10, width: 80, height: 40 },
            bounds: tiny,
            placement: "left",
        });
        expect(plan.placement).toBe("left");
        expect(plan.maxWidth).toBe(ANCHORED_HINT_MIN_WIDTH);
    });
});

describe("positionAnchoredHint", () => {
    const bubble = { width: 136, height: 38 };

    test("left: ends a gap before the anchor, centred on it, arrow at its centre", () => {
        const at = positionAnchoredHint({
            anchor: headerSwitch,
            bubble,
            bounds,
            placement: "left",
        });
        expect(at.left + bubble.width).toBe(headerSwitch.x - ANCHORED_HINT_GAP);
        expect(at.top + bubble.height / 2).toBe(
            headerSwitch.y + headerSwitch.height / 2,
        );
        expect(at.arrowOffset).toBe(bubble.height / 2);
    });

    test("above: a gap over the anchor, centred, arrow under its centre", () => {
        const at = positionAnchoredHint({
            anchor: orb,
            bubble,
            bounds,
            placement: "above",
        });
        expect(at.top + bubble.height).toBe(orb.y - ANCHORED_HINT_GAP);
        expect(at.left + bubble.width / 2).toBe(orb.x + orb.width / 2);
        expect(at.arrowOffset).toBe(bubble.width / 2);
    });

    test("stays inside the bounds; the arrow still points at the anchor, clear of the corners", () => {
        const edge = { x: 340, y: 300, width: 40, height: 40 };
        const at = positionAnchoredHint({
            anchor: edge,
            bubble,
            bounds,
            placement: "above",
        });
        expect(at.left + bubble.width).toBe(bounds.x + bounds.width);
        expect(at.left + at.arrowOffset).toBe(edge.x + edge.width / 2);
        const corner = { x: 376, y: 300, width: 6, height: 6 };
        const clamped = positionAnchoredHint({
            anchor: corner,
            bubble,
            bounds,
            placement: "above",
        });
        expect(clamped.arrowOffset).toBe(
            bubble.width - ANCHORED_HINT_RADIUS - ANCHORED_HINT_ARROW,
        );
    });

    test("right and below mirror left and above", () => {
        const anchor = { x: 40, y: 200, width: 60, height: 40 };
        const right = positionAnchoredHint({
            anchor,
            bubble,
            bounds,
            placement: "right",
        });
        expect(right.left).toBe(anchor.x + anchor.width + ANCHORED_HINT_GAP);
        const below = positionAnchoredHint({
            anchor,
            bubble,
            bounds,
            placement: "below",
        });
        expect(below.top).toBe(anchor.y + anchor.height + ANCHORED_HINT_GAP);
        expect(below.left).toBe(bounds.x);
    });
});

describe("positionAnchoredHint with the measured size", () => {
    test("a tall bubble (large text) that doesn't fit above the orb goes below it, never over it", () => {
        // 106 free above the orb; the bubble wrapped to 5 lines.
        const tall = { width: 240, height: 120 };
        const at = positionAnchoredHint({
            anchor: orb,
            bubble: tall,
            bounds,
            placement: "above",
        });
        expect(at.placement).toBe("below");
        expect(at.top).toBe(orb.y + orb.height + ANCHORED_HINT_GAP);
        // One that fits stays above.
        expect(
            positionAnchoredHint({
                anchor: orb,
                bubble: { width: 240, height: 90 },
                bounds,
                placement: "above",
            }).placement,
        ).toBe("above");
    });

    test("a bubble wider than the space beside the switch goes below it", () => {
        const at = positionAnchoredHint({
            anchor: headerSwitch,
            bubble: { width: 230, height: 38 },
            bounds,
            placement: "left",
        });
        expect(at.placement).toBe("below");
        expect(at.top).toBe(
            headerSwitch.y + headerSwitch.height + ANCHORED_HINT_GAP,
        );
        // The bubble is clamped to the bounds; the arrow still points at
        // the switch's centre.
        expect(at.left + at.arrowOffset).toBe(
            headerSwitch.x + headerSwitch.width / 2,
        );
    });

    test("with no side that fits it keeps the planned side, clamped", () => {
        const huge = { width: 374, height: 784 };
        expect(
            positionAnchoredHint({
                anchor: orb,
                bubble: huge,
                bounds,
                placement: "above",
            }),
        ).toMatchObject({ placement: "above", left: 8, top: 8 });
    });
});

test("anchoredHintRoom measures each side less the gap", () => {
    expect(anchoredHintRoom(orb, bounds)).toEqual({
        left: orb.x - ANCHORED_HINT_GAP - bounds.x,
        right: 382 - (orb.x + orb.width) - ANCHORED_HINT_GAP,
        above: orb.y - ANCHORED_HINT_GAP - bounds.y,
        below: 792 - (orb.y + orb.height) - ANCHORED_HINT_GAP,
    });
});

test("anchoredHintBounds keeps the bubble inside the safe area, in host coordinates", () => {
    // A full-screen host under a 47pt status bar and a 34pt home indicator.
    expect(
        anchoredHintBounds({
            host: { x: 0, y: 0, width: 390, height: 844 },
            window: { width: 390, height: 844 },
            insets: { top: 47, right: 0, bottom: 34, left: 0 },
        }),
    ).toEqual({ x: 8, y: 55, width: 374, height: 844 - 47 - 34 - 16 });
    // A host that starts below the status bar: its own top is the limit.
    expect(
        anchoredHintBounds({
            host: { x: 0, y: 60, width: 390, height: 700 },
            window: { width: 390, height: 844 },
            insets: { top: 47, right: 0, bottom: 34, left: 0 },
            margin: 0,
        }),
    ).toEqual({ x: 0, y: 0, width: 390, height: 700 });
});
