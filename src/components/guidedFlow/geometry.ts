/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */
import type {
    GuidedFlowPlacement,
    GuidedFlowSpotlight,
    TargetRectangle,
} from "@/src/components/guidedFlow/types";

/** Side margin of the callout and minimum clearance from the safe area. */
export const GUIDED_FLOW_SCREEN_MARGIN = 16;
/** Gap between the spotlight hole and the callout; the caret sits in it. */
export const GUIDED_FLOW_CALLOUT_GAP = 20;
export const GUIDED_FLOW_CALLOUT_MAX_WIDTH = 400;
/** Figma `1535:20622`: 22 × 11 caret toward the target. */
export const GUIDED_FLOW_CARET_WIDTH = 22;
export const GUIDED_FLOW_CARET_HEIGHT = 11;
/** Keeps the caret clear of the callout's 24px corners. */
const CARET_EDGE_INSET = 28;

/** Spotlight iris and hole glide (Reduce Motion: none, 150ms crossfade). */
export const GUIDED_FLOW_TRANSITION_MS = 350;
export const GUIDED_FLOW_REDUCED_MOTION_MS = 150;
export const GUIDED_FLOW_DEFAULT_TARGET_PADDING = 8;
/** Estimate used until the callout reports its height. */
export const GUIDED_FLOW_DEFAULT_CALLOUT_HEIGHT = 240;
/**
 * Interactive steps, when neither side fits the whole callout: it may cover
 * a usable target's near edge as long as this much (and half the target)
 * stays uncovered; else it sits beside the target capped to the space
 * there (scrolling inside), if that leaves at least
 * `GUIDED_FLOW_MIN_CLEAR_CALLOUT_HEIGHT`.
 */
export const GUIDED_FLOW_MIN_UNCOVERED_TARGET = 44;
export const GUIDED_FLOW_MIN_CLEAR_CALLOUT_HEIGHT = 160;
/**
 * The hole stays this far inside the viewport, so its 1.5px ring is drawn
 * on screen.
 */
export const GUIDED_FLOW_HOLE_VIEWPORT_MARGIN = 2;

export interface GuidedFlowViewport {
    width: number;
    height: number;
    insetTop: number;
    insetBottom: number;
}

export interface GuidedFlowLayout {
    /** The padded spotlight hole. */
    target: TargetRectangle;
    targetCornerRadius: number;
    callout: TargetRectangle;
    /** Side of the hole the callout ended up on. */
    placement: GuidedFlowPlacement;
    /**
     * Upper bound for the callout's height: it scrolls inside beyond this,
     * so it is never clipped on short screens.
     */
    calloutMaxHeight: number;
    /** Caret x in window coordinates, or null when the callout overlaps. */
    caretX: number | null;
}

export interface CalculateGuidedFlowLayoutOptions {
    target: TargetRectangle;
    spotlight: GuidedFlowSpotlight;
    placement: GuidedFlowPlacement;
    calloutHeight: number;
    viewport: GuidedFlowViewport;
    /**
     * The target is usable (an interactive step): when neither side has
     * room for the whole callout, it goes on the roomier side, capped to
     * that space (it scrolls inside), instead of covering the target.
     */
    keepTargetClear?: boolean;
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

export function guidedFlowCalloutWidth(viewport: GuidedFlowViewport): number {
    return Math.max(
        0,
        Math.min(
            GUIDED_FLOW_CALLOUT_MAX_WIDTH,
            viewport.width - GUIDED_FLOW_SCREEN_MARGIN * 2,
        ),
    );
}

/**
 * The spotlight's padding around its target: the same on every side, so the
 * hole (and its ring) stays centred on the target. A target closer to a
 * screen edge than the step's padding (the floating nav, 8px above the
 * bottom edge where there is no bottom inset) gets less padding on every
 * side rather than a hole cut short on that one. Sides where the target
 * already reaches past the screen don't count: it is clipped there anyway.
 */
export function guidedFlowHolePadding(
    target: TargetRectangle,
    spotlight: GuidedFlowSpotlight,
    viewport: { readonly width: number; readonly height: number },
): number {
    const requested = spotlight.padding ?? GUIDED_FLOW_DEFAULT_TARGET_PADDING;
    const room = [
        target.x,
        target.y,
        viewport.width - (target.x + target.width),
        viewport.height - (target.y + target.height),
    ]
        .filter((distance) => distance >= 0)
        .map((distance) => distance - GUIDED_FLOW_HOLE_VIEWPORT_MARGIN);
    return clamp(Math.min(requested, ...room), 0, requested);
}

/**
 * Hole and callout geometry for one step. The callout goes on the preferred
 * side when it fits there, flips when only the other side fits, and when
 * neither side fits (a tall target on a short screen) stays on the preferred
 * side clamped inside the safe area, overlapping the target's far part and
 * dropping the caret. Its height is capped by the safe area, so it scrolls
 * rather than clips. With `keepTargetClear` (a usable target), when
 * neither side fits it keeps most of the target uncovered: see
 * `GUIDED_FLOW_MIN_UNCOVERED_TARGET`.
 */
export function calculateGuidedFlowLayout({
    target,
    spotlight,
    placement,
    calloutHeight,
    viewport,
    keepTargetClear = false,
}: CalculateGuidedFlowLayoutOptions): GuidedFlowLayout {
    const padding = guidedFlowHolePadding(target, spotlight, viewport);
    const edge = GUIDED_FLOW_HOLE_VIEWPORT_MARGIN;
    // Only a target that itself reaches past the screen gets clipped here;
    // the padding already keeps every other hole on screen.
    const left = clamp(target.x - padding, edge, viewport.width - edge);
    const top = clamp(target.y - padding, edge, viewport.height - edge);
    const right = clamp(
        target.x + target.width + padding,
        left,
        viewport.width - edge,
    );
    const bottom = clamp(
        target.y + target.height + padding,
        top,
        viewport.height - edge,
    );
    const hole = { x: left, y: top, width: right - left, height: bottom - top };

    const minTop = viewport.insetTop + GUIDED_FLOW_SCREEN_MARGIN;
    const maxBottom =
        viewport.height - viewport.insetBottom - GUIDED_FLOW_SCREEN_MARGIN;
    const spaceAbove = hole.y - GUIDED_FLOW_CALLOUT_GAP - minTop;
    const spaceBelow =
        maxBottom - (hole.y + hole.height + GUIDED_FLOW_CALLOUT_GAP);
    const other: GuidedFlowPlacement =
        placement === "above" ? "below" : "above";
    const safeHeight = Math.max(0, maxBottom - minTop);
    const fullHeight = Math.min(calloutHeight, safeHeight);
    const fitsFull = (side: GuidedFlowPlacement) =>
        (side === "above" ? spaceAbove : spaceBelow) >= fullHeight;
    const holeBottom = hole.y + hole.height;

    let side: GuidedFlowPlacement;
    let height = fullHeight;
    let calloutMaxHeight = safeHeight;
    let calloutTop: number;
    let overlapping: boolean;
    if (fitsFull(placement) || fitsFull(other)) {
        side = fitsFull(placement) ? placement : other;
        calloutTop =
            side === "above"
                ? hole.y - GUIDED_FLOW_CALLOUT_GAP - height
                : holeBottom + GUIDED_FLOW_CALLOUT_GAP;
        overlapping = false;
    } else {
        // Neither side fits the whole callout.
        const roomier: GuidedFlowPlacement =
            spaceAbove > spaceBelow ? "above" : "below";
        const roomierSpace = Math.max(spaceAbove, spaceBelow);
        // The whole callout on the roomier side, as close as the safe area
        // allows, covering the target's near edge.
        const pinnedTop =
            roomier === "above"
                ? minTop
                : Math.max(minTop, maxBottom - fullHeight);
        const covered =
            roomier === "above"
                ? clamp(pinnedTop + fullHeight - hole.y, 0, hole.height)
                : clamp(holeBottom - pinnedTop, 0, hole.height);
        const uncovered = hole.height - covered;
        if (
            keepTargetClear &&
            uncovered >=
                Math.max(GUIDED_FLOW_MIN_UNCOVERED_TARGET, hole.height / 2)
        ) {
            // A usable target stays mostly uncovered (its centre included):
            // better than a callout that hides its buttons in a scroll.
            side = roomier;
            calloutTop = pinnedTop;
            // No caret unless it fits in the gap left beside the hole.
            const gap =
                roomier === "above"
                    ? hole.y - (pinnedTop + fullHeight)
                    : pinnedTop - holeBottom;
            overlapping = gap < GUIDED_FLOW_CARET_HEIGHT;
        } else if (
            keepTargetClear &&
            roomierSpace >= GUIDED_FLOW_MIN_CLEAR_CALLOUT_HEIGHT
        ) {
            // Beside the target, capped to the space there (it scrolls).
            side = roomier;
            calloutMaxHeight = roomierSpace;
            height = Math.min(fullHeight, roomierSpace);
            calloutTop =
                side === "above"
                    ? hole.y - GUIDED_FLOW_CALLOUT_GAP - height
                    : holeBottom + GUIDED_FLOW_CALLOUT_GAP;
            overlapping = false;
        } else {
            // Keep the requested side. Steps request the side that keeps
            // their target's key part clear (e.g. "below" a tall card at the
            // top keeps its header visible while the callout covers the
            // rest).
            side = placement;
            calloutTop =
                side === "above"
                    ? hole.y - GUIDED_FLOW_CALLOUT_GAP - height
                    : holeBottom + GUIDED_FLOW_CALLOUT_GAP;
            overlapping = true;
        }
    }
    calloutTop = clamp(
        calloutTop,
        minTop,
        Math.max(minTop, maxBottom - height),
    );
    const width = guidedFlowCalloutWidth(viewport);
    const calloutX = (viewport.width - width) / 2;
    const targetCentre = hole.x + hole.width / 2;
    const caretX = overlapping
        ? null
        : clamp(
              targetCentre,
              calloutX + CARET_EDGE_INSET,
              calloutX + width - CARET_EDGE_INSET,
          );

    return {
        target: hole,
        targetCornerRadius:
            spotlight.shape === "circle"
                ? Math.min(hole.width, hole.height) / 2
                : spotlight.cornerRadius + padding,
        callout: { x: calloutX, y: calloutTop, width, height },
        placement: side,
        calloutMaxHeight,
        caretX,
    };
}

/**
 * Corner strips aim for this height, so the staircase hugs the arc. A corner
 * gets at most `CORNER_STRIPS_MAX` strips, so a large radius (the orb's
 * circle) gets taller ones.
 */
const CORNER_STRIP_TARGET_HEIGHT = 6;
const CORNER_STRIPS_MAX = 12;
/**
 * Every blocker reaches this far past its nominal edge (into the hole, its
 * neighbouring blockers and the box edge). Native layout snaps each edge to
 * the nearest physical pixel, moving it by at most half a pixel (half a dp
 * at 1x, less above), so an overlap of a whole dp leaves no touchable sliver
 * outside the drawn hole at any density.
 */
const BLOCKER_OVERLAP = 1;

/**
 * The touch blockers of an interactive step. Four rectangles tile the
 * viewport around the hole's bounding box (top and bottom full width, left
 * and right beside it); in each rounded corner (a circle is a square hole
 * whose corner radius is half its side) a staircase of strips covers the
 * scrim between the box and the arc. Each strip is as wide as the scrim at
 * its edge nearest the box's corner, so the touchable aperture never extends
 * past the visible hole, while the hole's centre and most of its area stay
 * free. All blockers overlap by `BLOCKER_OVERLAP`, so pixel snapping can't
 * open a gap. Touches in the aperture reach the view underneath. Rectangles
 * with no area are dropped.
 */
export function guidedFlowBlockerSlabs(
    hole: TargetRectangle,
    viewport: { readonly width: number; readonly height: number },
    cornerRadius = 0,
): TargetRectangle[] {
    const left = clamp(hole.x, 0, viewport.width);
    const right = clamp(hole.x + hole.width, left, viewport.width);
    const top = clamp(hole.y, 0, viewport.height);
    const bottom = clamp(hole.y + hole.height, top, viewport.height);
    const overlap = BLOCKER_OVERLAP;
    const slabs: TargetRectangle[] = [
        { x: 0, y: 0, width: viewport.width, height: top + overlap },
        {
            x: 0,
            y: bottom - overlap,
            width: viewport.width,
            height: viewport.height - bottom + overlap,
        },
        { x: 0, y: top, width: left + overlap, height: bottom - top },
        {
            x: right - overlap,
            y: top,
            width: viewport.width - right + overlap,
            height: bottom - top,
        },
    ];
    const radius = Math.max(
        0,
        Math.min(cornerRadius, (right - left) / 2, (bottom - top) / 2),
    );
    const strips = Math.min(
        CORNER_STRIPS_MAX,
        Math.ceil(radius / CORNER_STRIP_TARGET_HEIGHT),
    );
    // The scrim's width at `distance` from the box's top (or bottom) edge:
    // widest at the edge, none from `radius` on.
    const scrimAt = (distance: number) => {
        const fromCentre = radius - Math.max(0, distance);
        return fromCentre <= 0
            ? 0
            : radius - Math.sqrt(radius * radius - fromCentre * fromCentre);
    };
    for (let index = 0; index < strips; index++) {
        // The strip's near and far sides, from the box's top (or bottom)
        // edge, each pushed out by the overlap; its width is the scrim's at
        // its (pushed-out) near side, plus the overlap on both sides.
        const near = (index * radius) / strips - overlap;
        const far = ((index + 1) * radius) / strips + overlap;
        const width = scrimAt(near) + 2 * overlap;
        const height = far - near;
        for (const y of [top + near, bottom - far]) {
            slabs.push(
                { x: left - overlap, y, width, height },
                { x: right + overlap - width, y, width, height },
            );
        }
    }
    return slabs.filter((slab) => slab.width > 0 && slab.height > 0);
}
