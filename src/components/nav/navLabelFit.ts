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
/** Nav tab label paint: Jura Bold 12/14 (app-layout.md). */
export const NAV_LABEL_FONT_SIZE = 12;
/** Labels shrink to at most this fraction of their size before ellipsizing. */
export const NAV_LABEL_MIN_SCALE = 0.75;
/** A tab is never narrower than its 48px target. */
export const NAV_ITEM_MIN_WIDTH = 48;
/**
 * Layout reports whole pixels on web (a 52.297px label measures 52), so each
 * cap keeps 1px over the scaled natural width; a cap below the real width
 * would ellipsize the label.
 */
export const NAV_LABEL_ROUNDING_SLACK = 1;

/**
 * Room the three tab items share at a viewport width: the 8px side
 * margins, the 56px OAT and its 8px gap, the pill's minimum padding (8 + 8)
 * and the minimum item gaps (4 + 4) come off the top.
 */
export function navLabelBudget(viewportWidth: number): number {
    return viewportWidth - 16 - 64 - 16 - 8;
}

/**
 * Tab labels stay on one line and never break mid-word: when their natural
 * single-line widths (at 12px) don't fit the budget, all three shrink by the
 * same factor (≥ `NAV_LABEL_MIN_SCALE`), so the tabs share the room by need
 * and keep one type size. Only if even that is too wide do they ellipsize,
 * each capped at its share of the budget. Returns the scale and each label's
 * width cap (also its item's maximum width).
 */
export function fitNavLabels(
    naturalWidths: readonly number[],
    budget: number,
): { scale: number; caps: number[] } {
    const items = (scale: number) =>
        naturalWidths.map((width) =>
            Math.max(
                NAV_ITEM_MIN_WIDTH,
                Math.ceil(width * scale) + NAV_LABEL_ROUNDING_SLACK,
            ),
        );
    const total = (scale: number) =>
        items(scale).reduce((sum, width) => sum + width, 0);
    if (total(1) <= budget) return { scale: 1, caps: items(1) };
    if (total(NAV_LABEL_MIN_SCALE) <= budget) {
        let low = NAV_LABEL_MIN_SCALE;
        let high = 1;
        for (let i = 0; i < 12; i++) {
            const mid = (low + high) / 2;
            if (total(mid) <= budget) low = mid;
            else high = mid;
        }
        return { scale: low, caps: items(low) };
    }
    const natural = naturalWidths.reduce((sum, width) => sum + width, 0);
    return {
        scale: NAV_LABEL_MIN_SCALE,
        caps: naturalWidths.map((width) =>
            Math.max(
                NAV_ITEM_MIN_WIDTH,
                Math.floor((budget * width) / Math.max(1, natural)),
            ),
        ),
    };
}
