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
/**
 * Geometry of the 2.5 explanation scene (onboarding view 1: phone →
 * firewall band → orb → Psiphon band) for a given scene size. The 2.5 scene
 * was full-screen width × a quarter of the screen height; in 2.6 it fills
 * the first-launch pages' illustration panel, whose aspect differs, so the
 * orb is sized and placed from the panel's own size: fully visible between
 * the two bands with `ORB_MARGIN` to spare, never larger than 2.5's h / 2.5.
 * Horizontal proportions (bands, phone, logo) are 2.5's.
 */
export const EXPLANATION_ORB_MARGIN = 8;
const PHONE_ASPECT = 85 / 50;
const LOGO_SIZE = 40;

export interface ExplanationLayout {
    readonly leftBand: { readonly x: number; readonly width: number };
    readonly rightBand: { readonly x: number; readonly width: number };
    readonly phone: {
        readonly x: number;
        readonly y: number;
        readonly width: number;
        readonly height: number;
    };
    readonly logo: {
        readonly x: number;
        readonly y: number;
        readonly size: number;
    };
    readonly orb: {
        readonly cx: number;
        readonly cy: number;
        readonly radius: number;
    };
}

export function explanationLayout(
    sceneWidth: number,
    sceneHeight: number,
): ExplanationLayout {
    const phoneWidth = sceneWidth * 0.1;
    const phoneHeight = phoneWidth * PHONE_ASPECT;
    const leftBand = { x: phoneWidth * 1.5, width: sceneWidth * 0.1 };
    const rightBand = { x: sceneWidth * 0.8, width: sceneWidth * 0.2 };
    const gapStart = leftBand.x + leftBand.width;
    const gapEnd = rightBand.x;
    const radius = Math.max(
        0,
        Math.min(
            sceneHeight / 2.5,
            sceneHeight / 2 - EXPLANATION_ORB_MARGIN,
            (gapEnd - gapStart) / 2 - EXPLANATION_ORB_MARGIN,
        ),
    );
    // 2.5 put the orb's centre at 0.6 × width; keep that where it fits.
    const cx = Math.min(
        Math.max(sceneWidth * 0.6, gapStart + EXPLANATION_ORB_MARGIN + radius),
        gapEnd - EXPLANATION_ORB_MARGIN - radius,
    );
    const size = Math.min(LOGO_SIZE, rightBand.width - 8, sceneHeight - 8);
    return {
        leftBand,
        rightBand,
        phone: {
            x: sceneWidth * 0.05,
            // 2.5's h / 3 top centred the phone in its shorter scene.
            y: (sceneHeight - phoneHeight) / 2,
            width: phoneWidth,
            height: phoneHeight,
        },
        logo: {
            x: rightBand.x + (rightBand.width - size) / 2,
            y: sceneHeight / 2 - size / 2,
            size,
        },
        orb: { cx, cy: sceneHeight / 2, radius },
    };
}
