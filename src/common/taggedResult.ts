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
 * An expected success or failure as a value (coding standards: expected
 * failures are values). Rejections stay reserved for defects.
 */
export type TaggedResult<T, E extends Error> =
    | { readonly _tag: "ok"; readonly value: T }
    | { readonly _tag: "err"; readonly error: E };

/** Wraps a success value in a `TaggedResult`. */
export function okResult<T>(value: T): {
    readonly _tag: "ok";
    readonly value: T;
} {
    return { _tag: "ok", value };
}

/** Wraps an expected failure in a `TaggedResult`. */
export function errResult<E extends Error>(
    error: E,
): { readonly _tag: "err"; readonly error: E } {
    return { _tag: "err", error };
}
