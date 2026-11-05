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
 */

/**
 * Step model of `EditableNumberSlider`. The selectable values (“steps”) sit
 * evenly along the track by index, so uneven steps (e.g. half steps at the
 * low end) get more room where they are finer. Positions are fractions of
 * the track, 0 … 1. An optional ceiling is the highest selectable step: the
 * track still runs to the last step, but the thumb stops at the ceiling.
 */

/** Selectable values: `steps` when given, else every integer min … max. */
export function sliderStepValues(
    min: number,
    max: number,
    steps?: readonly number[],
): number[] {
    if (steps && steps.length > 0) return [...steps];
    const values: number[] = [];
    for (let value = min; value <= max; value++) values.push(value);
    return values.length > 0 ? values : [min];
}

/**
 * Track position (0 … 1) of any value, interpolated between its neighbouring
 * steps; values outside the steps clamp to the ends.
 */
export function sliderPositionOf(
    value: number,
    steps: readonly number[],
): number {
    "worklet";
    const last = steps.length - 1;
    if (last <= 0 || value <= steps[0]) return 0;
    if (value >= steps[last]) return 1;
    for (let index = 1; index <= last; index++) {
        if (value <= steps[index]) {
            const lower = steps[index - 1];
            const span = steps[index] - lower;
            const within = span > 0 ? (value - lower) / span : 0;
            return (index - 1 + within) / last;
        }
    }
    return 1;
}

/** Index of the step nearest to `value` (the lower one on a tie). */
export function sliderNearestIndex(
    value: number,
    steps: readonly number[],
): number {
    "worklet";
    let nearest = 0;
    for (let index = 1; index < steps.length; index++) {
        if (Math.abs(steps[index] - value) < Math.abs(steps[nearest] - value))
            nearest = index;
    }
    return nearest;
}

/**
 * Index of the highest selectable step: the last step at or below
 * `ceiling` (the first step if none is), or the last step without one.
 */
export function sliderCeilingIndex(
    steps: readonly number[],
    ceiling?: number,
): number {
    if (ceiling === undefined) return Math.max(0, steps.length - 1);
    let index = 0;
    for (let next = 1; next < steps.length; next++) {
        if (steps[next] <= ceiling) index = next;
    }
    return index;
}

/**
 * Where a drag lands: the finger's track position (0 … 1, already clamped
 * to the track) → the selected step index, the thumb position, and whether
 * the finger is pushing past the ceiling. The thumb follows the finger
 * continuously below the ceiling and stays pinned at it above.
 */
export function sliderDragStep(
    position: number,
    stepCount: number,
    ceilingIndex: number,
): { index: number; position: number; pushing: boolean } {
    "worklet";
    const last = stepCount - 1;
    if (last <= 0) return { index: 0, position: 0, pushing: false };
    const clamped = Math.min(1, Math.max(0, position));
    const raw = Math.round(clamped * last);
    const ceilingPosition = ceilingIndex / last;
    if (raw > ceilingIndex)
        return {
            index: ceilingIndex,
            position: ceilingPosition,
            pushing: true,
        };
    return {
        index: raw,
        position: Math.min(clamped, ceilingPosition),
        pushing: false,
    };
}

/**
 * One step up or down from `value` (screen reader adjust actions): the next
 * step above (or below) it within 0 … ceiling, so a value between steps
 * moves to its neighbour and an increment never lowers the value. `blocked`
 * when an increment is refused at (or above) the ceiling; the value then
 * stays as it is.
 */
export function sliderAdjacentStep(
    value: number,
    direction: 1 | -1,
    steps: readonly number[],
    ceilingIndex: number,
): { value: number; blocked: boolean } {
    if (direction === 1) {
        for (let index = 0; index <= ceilingIndex; index++)
            if (steps[index] > value)
                return { value: steps[index], blocked: false };
        return { value, blocked: true };
    }
    let below: number | null = null;
    for (let index = 0; index <= ceilingIndex; index++)
        if (steps[index] < value) below = steps[index];
    return { value: below ?? value, blocked: false };
}

/** Closest two step dots may sit (px); denser dots are thinned. */
export const SLIDER_DOT_MIN_SPACING = 7;
const SLIDER_DOT_STRIDES = [1, 2, 5, 10] as const;

/**
 * Step dots shown while the thumb is held: one per whole-number step, thinned
 * to multiples of 2, 5 or 10 when the track is too narrow for every dot
 * (`SLIDER_DOT_MIN_SPACING`). Empty when even multiples of 10 do not fit.
 */
export function sliderStepDots(
    steps: readonly number[],
    usableWidth: number,
    minSpacing: number = SLIDER_DOT_MIN_SPACING,
): { index: number; value: number; position: number }[] {
    const last = steps.length - 1;
    if (last <= 0 || usableWidth <= 0) return [];
    const whole = steps
        .map((value, index) => ({ index, value, position: index / last }))
        .filter((step) => Number.isInteger(step.value));
    for (const stride of SLIDER_DOT_STRIDES) {
        const kept = whole.filter((step) => step.value % stride === 0);
        const fits = kept.every(
            (step, at) =>
                at === 0 ||
                (step.position - kept[at - 1].position) * usableWidth >=
                    minSpacing,
        );
        if (fits) return kept;
    }
    return [];
}
