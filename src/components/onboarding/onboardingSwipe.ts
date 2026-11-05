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
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */

/**
 * Swipe rules and geometry of the first-launch pager (`OnboardingPager`,
 * `src/app/(app)/onboarding.tsx`). Pure functions, so the gates are unit
 * tested; the drag and release helpers are worklets (they run in the pan
 * gesture's callbacks on the UI thread).
 *
 * Positions are page indexes as floats: 0 is Welcome, 1.5 is halfway between
 * Your privacy and Stay up to date. "Forward" is the reading direction (to
 * the next page), whatever the layout direction.
 */

/** Pages in order; Stay up to date is left out when no prompt is needed. */
export const ONBOARDING_PAGES = [
    "welcome",
    "privacy",
    "notifications",
] as const;
export type OnboardingPage = (typeof ONBOARDING_PAGES)[number];

/** The page indexes a swipe from the current page may settle on. */
export interface OnboardingSwipeBounds {
    /** The page a back swipe reaches (the current page on the first). */
    readonly min: number;
    /** The page a forward swipe reaches (the current page when gated). */
    readonly max: number;
}

/**
 * Where a swipe from `current` may go:
 *
 * - back one page, from any page but the first;
 * - forward one page from Welcome;
 * - forward from Your privacy only once privacy is accepted (an explicit
 *   tap on Accept and continue; a replay from an onboarded install counts as
 *   accepted) and the page count is known (Stay up to date may still be
 *   left out);
 * - never forward from Stay up to date: it ends with its buttons only.
 *
 * `pages` are the pages shown (Stay up to date only when it is needed).
 */
export function onboardingSwipeBounds({
    pages,
    current,
    privacyAccepted,
    pageCountKnown,
}: {
    readonly pages: readonly OnboardingPage[];
    readonly current: number;
    readonly privacyAccepted: boolean;
    readonly pageCountKnown: boolean;
}): OnboardingSwipeBounds {
    const min = current > 0 ? current - 1 : current;
    const page = pages[current];
    const hasNext = current + 1 < pages.length;
    const forward =
        hasNext &&
        (page === "welcome" ||
            (page === "privacy" && privacyAccepted && pageCountKnown));
    return { min, max: forward ? current + 1 : current };
}

/** At most this much of a page width shows past a gated edge. */
const RUBBER_BAND_LIMIT = 0.3;
/** Initial resistance past an edge (1 would follow the finger). */
const RUBBER_BAND_RESISTANCE = 0.55;

/**
 * How far (in pages) the pager moves for a drag of `overshoot` pages past a
 * gated edge: it starts at about half the finger's speed and never passes
 * `RUBBER_BAND_LIMIT` of a page.
 */
export function rubberBand(overshoot: number): number {
    "worklet";
    if (overshoot <= 0) return 0;
    return (
        RUBBER_BAND_LIMIT *
        (1 - 1 / ((overshoot * RUBBER_BAND_RESISTANCE) / RUBBER_BAND_LIMIT + 1))
    );
}

/**
 * Pages moved forward for a horizontal finger movement of `deltaX` px (screen
 * coordinates, positive to the right). Left-to-right layouts read forward to
 * the left (the next page comes in from the right); right-to-left layouts
 * mirror that.
 */
export function forwardPages(
    deltaX: number,
    width: number,
    rtl: boolean,
): number {
    "worklet";
    if (width <= 0) return 0;
    return (rtl ? deltaX : -deltaX) / width;
}

/**
 * The position while dragging: `start` plus the finger's movement, free
 * between the bounds and rubber-banded past them.
 */
export function onboardingDragPosition({
    start,
    translationX,
    width,
    rtl,
    bounds,
}: {
    readonly start: number;
    readonly translationX: number;
    readonly width: number;
    readonly rtl: boolean;
    readonly bounds: OnboardingSwipeBounds;
}): number {
    "worklet";
    const raw = start + forwardPages(translationX, width, rtl);
    if (raw > bounds.max) return bounds.max + rubberBand(raw - bounds.max);
    if (raw < bounds.min) return bounds.min - rubberBand(bounds.min - raw);
    return raw;
}

/** A release faster than this (px/s) turns the page even when short of half. */
const FLING_VELOCITY = 500;

/**
 * The page a release settles on: the nearest page to where it was let go,
 * or, when flung, the next page in the fling's direction (so a quick flick
 * turns the page before it is half across). Never outside the bounds, so a
 * gated edge always springs back. Measured from the position, not the drag's
 * start, so grabbing a page mid-turn still settles the way it is moved.
 */
export function settleOnboardingSwipe({
    position,
    velocityX,
    rtl,
    bounds,
}: {
    readonly position: number;
    readonly velocityX: number;
    readonly rtl: boolean;
    readonly bounds: OnboardingSwipeBounds;
}): number {
    "worklet";
    const velocity = rtl ? velocityX : -velocityX;
    const target =
        velocity > FLING_VELOCITY
            ? Math.ceil(position)
            : velocity < -FLING_VELOCITY
              ? Math.floor(position)
              : Math.round(position);
    return Math.min(bounds.max, Math.max(bounds.min, target));
}

/**
 * Horizontal offset (px) of page `index` when the pager is at `position`:
 * the current page at 0, the next one a page width away in the reading
 * direction (to the right in left-to-right layouts, to the left in
 * right-to-left ones).
 */
export function onboardingPageOffset(
    index: number,
    position: number,
    width: number,
    rtl: boolean,
): number {
    "worklet";
    return (index - position) * width * (rtl ? -1 : 1);
}

/**
 * How much page `index`'s dot is lit at `position`: 1 on its page, fading to
 * 0 a page away (so two neighbouring dots share the light mid-swipe).
 */
export function onboardingDotLevel(index: number, position: number): number {
    "worklet";
    return Math.max(0, 1 - Math.abs(index - position));
}
