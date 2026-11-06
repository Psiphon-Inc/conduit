/**
 * Geometry for `AnchoredHint`: where a short hint bubble goes next to the
 * control it explains. Everything is in the hint host's coordinates.
 */

export type AnchoredHintPlacement = "above" | "below" | "left" | "right";

export interface AnchoredHintRect {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

export interface AnchoredHintSize {
    readonly width: number;
    readonly height: number;
}

/** Space between the anchor and the bubble's edge (the arrow sits in it). */
export const ANCHORED_HINT_GAP = 10;
/** Widest bubble; longer messages wrap. */
export const ANCHORED_HINT_MAX_WIDTH = 240;
/** Narrowest bubble worth showing beside an anchor before trying another side. */
export const ANCHORED_HINT_MIN_WIDTH = 96;
/** Height assumed for a one-line bubble before it has been measured. */
export const ANCHORED_HINT_ESTIMATED_HEIGHT = 40;
export const ANCHORED_HINT_RADIUS = 12;
/** Half the arrow's base. */
export const ANCHORED_HINT_ARROW = 6;

const FALLBACK_ORDER: Readonly<
    Record<AnchoredHintPlacement, readonly AnchoredHintPlacement[]>
> = {
    left: ["left", "right", "below", "above"],
    right: ["right", "left", "below", "above"],
    above: ["above", "below", "left", "right"],
    below: ["below", "above", "left", "right"],
};

function isHorizontal(placement: AnchoredHintPlacement): boolean {
    return placement === "left" || placement === "right";
}

function clamp(value: number, min: number, max: number): number {
    return max < min ? min : Math.min(max, Math.max(min, value));
}

/** Free space on each side of the anchor, inside `bounds`, less the gap. */
export function anchoredHintRoom(
    anchor: AnchoredHintRect,
    bounds: AnchoredHintRect,
    gap = ANCHORED_HINT_GAP,
): Readonly<Record<AnchoredHintPlacement, number>> {
    return {
        left: anchor.x - gap - bounds.x,
        right: bounds.x + bounds.width - (anchor.x + anchor.width) - gap,
        above: anchor.y - gap - bounds.y,
        below: bounds.y + bounds.height - (anchor.y + anchor.height) - gap,
    };
}

/**
 * Picks the side for the bubble before it is measured (assuming a one-line
 * height; `positionAnchoredHint` re-checks with the measured size), and how
 * wide it may grow there: the requested side when it has room (at least
 * `ANCHORED_HINT_MIN_WIDTH` beside the anchor, or a one-line height above or
 * below it), else the opposite side, then the other axis. With no room
 * anywhere it keeps the requested side and `positionAnchoredHint` clamps the
 * bubble into the bounds.
 */
export function planAnchoredHint({
    anchor,
    bounds,
    placement,
    gap = ANCHORED_HINT_GAP,
}: {
    readonly anchor: AnchoredHintRect;
    readonly bounds: AnchoredHintRect;
    readonly placement: AnchoredHintPlacement;
    readonly gap?: number;
}): { readonly placement: AnchoredHintPlacement; readonly maxWidth: number } {
    const room = anchoredHintRoom(anchor, bounds, gap);
    const fullWidth = Math.max(
        0,
        Math.min(ANCHORED_HINT_MAX_WIDTH, bounds.width),
    );
    for (const side of FALLBACK_ORDER[placement]) {
        if (isHorizontal(side)) {
            if (room[side] >= ANCHORED_HINT_MIN_WIDTH)
                return {
                    placement: side,
                    maxWidth: Math.min(ANCHORED_HINT_MAX_WIDTH, room[side]),
                };
        } else if (room[side] >= ANCHORED_HINT_ESTIMATED_HEIGHT) {
            return { placement: side, maxWidth: fullWidth };
        }
    }
    return {
        placement,
        maxWidth: isHorizontal(placement)
            ? Math.max(
                  ANCHORED_HINT_MIN_WIDTH,
                  Math.min(fullWidth, room[placement]),
              )
            : fullWidth,
    };
}

/**
 * Places the measured bubble beside the anchor: on the planned side when the
 * bubble's real size fits there, else on the first side that fits (opposite
 * side first, then the other axis), so large text or a long translation never
 * gets clamped over the control it explains. Centred on the anchor along the
 * other axis, then kept inside `bounds`. Only when no side fits does it stay
 * on the planned side, clamped. `arrowOffset` is where the arrow points at
 * the anchor's centre, measured along the bubble's facing edge from its top
 * (left/right) or left (above/below) corner, kept clear of the rounded
 * corners.
 */
export function positionAnchoredHint({
    anchor,
    bubble,
    bounds,
    placement: planned,
    gap = ANCHORED_HINT_GAP,
}: {
    readonly anchor: AnchoredHintRect;
    readonly bubble: AnchoredHintSize;
    readonly bounds: AnchoredHintRect;
    readonly placement: AnchoredHintPlacement;
    readonly gap?: number;
}): {
    readonly placement: AnchoredHintPlacement;
    readonly left: number;
    readonly top: number;
    readonly arrowOffset: number;
} {
    const room = anchoredHintRoom(anchor, bounds, gap);
    const fits = (side: AnchoredHintPlacement) =>
        isHorizontal(side)
            ? room[side] >= bubble.width && bounds.height >= bubble.height
            : room[side] >= bubble.height && bounds.width >= bubble.width;
    const placement = FALLBACK_ORDER[planned].find(fits) ?? planned;
    const centreX = anchor.x + anchor.width / 2;
    const centreY = anchor.y + anchor.height / 2;
    const minLeft = bounds.x;
    const maxLeft = bounds.x + bounds.width - bubble.width;
    const minTop = bounds.y;
    const maxTop = bounds.y + bounds.height - bubble.height;
    const arrowMin = ANCHORED_HINT_RADIUS + ANCHORED_HINT_ARROW;
    if (isHorizontal(placement)) {
        const left = clamp(
            placement === "left"
                ? anchor.x - gap - bubble.width
                : anchor.x + anchor.width + gap,
            minLeft,
            maxLeft,
        );
        const top = clamp(centreY - bubble.height / 2, minTop, maxTop);
        return {
            placement,
            left,
            top,
            arrowOffset: clamp(
                centreY - top,
                Math.min(arrowMin, bubble.height / 2),
                Math.max(bubble.height - arrowMin, bubble.height / 2),
            ),
        };
    }
    const top = clamp(
        placement === "above"
            ? anchor.y - gap - bubble.height
            : anchor.y + anchor.height + gap,
        minTop,
        maxTop,
    );
    const left = clamp(centreX - bubble.width / 2, minLeft, maxLeft);
    return {
        placement,
        left,
        top,
        arrowOffset: clamp(
            centreX - left,
            Math.min(arrowMin, bubble.width / 2),
            Math.max(bubble.width - arrowMin, bubble.width / 2),
        ),
    };
}

/**
 * The part of the window the bubble may use, in host coordinates: the host's
 * own rectangle inside the window less its safe-area insets, inset by
 * `margin`.
 */
export function anchoredHintBounds({
    host,
    window,
    insets,
    margin = 8,
}: {
    readonly host: AnchoredHintRect;
    readonly window: AnchoredHintSize;
    readonly insets: {
        readonly top: number;
        readonly right: number;
        readonly bottom: number;
        readonly left: number;
    };
    readonly margin?: number;
}): AnchoredHintRect {
    const left = Math.max(host.x, insets.left) + margin;
    const top = Math.max(host.y, insets.top) + margin;
    const right =
        Math.min(host.x + host.width, window.width - insets.right) - margin;
    const bottom =
        Math.min(host.y + host.height, window.height - insets.bottom) - margin;
    return {
        x: left - host.x,
        y: top - host.y,
        width: Math.max(0, right - left),
        height: Math.max(0, bottom - top),
    };
}
