import { type HomeOrbSlot } from "@/src/components/home/orb/homeOrbSemantics";

/**
 * Home orb composition from Figma `Orbs` (`1406:20449` in the 360-wide off
 * frame; the live frame `1406:20497` is the same within 1 px). Coordinates
 * are in composition space: its box is 292.7 × 202.7 and its centre sits
 * 5.64 px left of the screen centre. Figma places the composition 24 below the
 * header row and 21 above the cards in the off frame (header row ends 121,
 * orbs 145–348, cards 369) but 44 / 10 in the live frame; Home uses the mean
 * (34 / 16) so the glow has faded out (≈3%) where the scroll view clips it.
 */
export const HOME_ORB_COMPOSITION = {
    width: 292.71,
    height: 202.73,
    centreOffsetX: -5.64,
    topGap: 34,
    bottomGap: 16,
} as const;

export interface HomeOrbCircle {
    readonly cx: number;
    readonly cy: number;
    readonly r: number;
}

export const HOME_ORB_CIRCLES: Readonly<Record<HomeOrbSlot, HomeOrbCircle>> = {
    // Ellipse 38, 175.75 px.
    centre: { cx: 157.875, cy: 114.85, r: 87.875 },
    // Ellipse 39, 73 px.
    left: { cx: 36.5, cy: 48.475, r: 36.5 },
    // Ellipse 40, 53.1 px.
    pool: { cx: 266.16, cy: 26.555, r: 26.555 },
};

/**
 * Figma glow: drop shadow spread 15, blur σ 14.3, knocked out inside the orb.
 * `HOME_ORB_GLOW_STOPS` samples its 1-D profile Φ((15 − d) / 14.3) at
 * distance d beyond the rim.
 */
export const HOME_ORB_GLOW_EXTENT = 52;
export const HOME_ORB_GLOW_STOPS: readonly (readonly [number, number])[] = [
    [0, 0.85],
    [7.5, 0.7],
    [15, 0.5],
    [22.5, 0.3],
    [30, 0.147],
    [37.5, 0.058],
    [45, 0.018],
    [52, 0],
];

/** Figma peach radial: elliptical 1.138r × 1.176r, averaged to a circle. */
export const HOME_ORB_RING_RADIUS = 1.157;
export const HOME_ORB_RING_END = 0.9038;
/** Figma rim highlight: centre offset (−0.187r, −0.150r), radius ≈ 1.18r. */
export const HOME_ORB_HIGHLIGHT = {
    dx: -0.187,
    dy: -0.15,
    radius: 1.18,
    start: 0.8122,
} as const;

/** Stage height between the Home header and the station cards. */
export function homeOrbStageHeight(scale: number): number {
    return Math.round(
        HOME_ORB_COMPOSITION.topGap +
            HOME_ORB_COMPOSITION.height * scale +
            HOME_ORB_COMPOSITION.bottomGap,
    );
}

/** Narrow screens (< 309 px) scale the composition down; never up. */
export function homeOrbScale(stageWidth: number): number {
    return Math.min(1, Math.max(0.6, (stageWidth - 16) / 292.71));
}

/** An orb's box in stage coordinates (top-left of its circle). */
export interface HomeOrbPlacement {
    readonly left: number;
    readonly top: number;
    readonly radius: number;
}

/** Places a slot's circle in a stage `width` wide. */
export function placeHomeOrb(
    slot: HomeOrbSlot,
    width: number,
): HomeOrbPlacement {
    const scale = homeOrbScale(width);
    const originX =
        width / 2 +
        HOME_ORB_COMPOSITION.centreOffsetX * scale -
        (HOME_ORB_COMPOSITION.width * scale) / 2;
    const circle = HOME_ORB_CIRCLES[slot];
    return {
        left: originX + (circle.cx - circle.r) * scale,
        top: HOME_ORB_COMPOSITION.topGap + (circle.cy - circle.r) * scale,
        radius: circle.r * scale,
    };
}
