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
 * Hole and callout geometry for one step. The callout goes on the preferred
 * side when it fits there, flips when only the other side fits, and when
 * neither side fits (a tall target on a short screen) stays on the preferred
 * side clamped inside the safe area, overlapping the target's far part and
 * dropping the caret. Its height is capped by the safe area, so it scrolls
 * rather than clips.
 */
export function calculateGuidedFlowLayout({
    target,
    spotlight,
    placement,
    calloutHeight,
    viewport,
}: CalculateGuidedFlowLayoutOptions): GuidedFlowLayout {
    const padding = spotlight.padding ?? GUIDED_FLOW_DEFAULT_TARGET_PADDING;
    const edge = GUIDED_FLOW_SCREEN_MARGIN / 2;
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
    const calloutMaxHeight = Math.max(0, maxBottom - minTop);
    const height = Math.min(calloutHeight, calloutMaxHeight);
    const spaceAbove = hole.y - GUIDED_FLOW_CALLOUT_GAP - minTop;
    const spaceBelow =
        maxBottom - (hole.y + hole.height + GUIDED_FLOW_CALLOUT_GAP);
    const fits = (side: GuidedFlowPlacement) =>
        (side === "above" ? spaceAbove : spaceBelow) >= height;
    const other: GuidedFlowPlacement =
        placement === "above" ? "below" : "above";
    // Neither side fits: keep the requested side. Steps request the side
    // that keeps their target's key part clear (e.g. "below" a card scrolled
    // to the top keeps its header visible while the callout covers the rest).
    const side: GuidedFlowPlacement = fits(placement)
        ? placement
        : fits(other)
          ? other
          : placement;
    const overlapping = !fits(side);
    const preferredTop =
        side === "above"
            ? hole.y - GUIDED_FLOW_CALLOUT_GAP - height
            : hole.y + hole.height + GUIDED_FLOW_CALLOUT_GAP;
    const calloutTop = clamp(
        preferredTop,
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
