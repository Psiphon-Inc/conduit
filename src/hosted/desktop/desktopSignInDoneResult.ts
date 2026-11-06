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
 * The W2 `/desktop-sign-in/done` result the desktop redirected to: signed
 * in, still pending (never a success claim), or failed with a short reason.
 */
export type DesktopSignInDoneResult =
    | { readonly kind: "signed_in" }
    | { readonly kind: "pending" }
    | {
          readonly kind: "failed";
          readonly reason: "cancelled" | "timed_out" | "generic";
      };

/** Desktop sign-in error codes (conduit-go doc 02) with their own short reason. */
const DESKTOP_SIGN_IN_ERROR_REASONS: Readonly<
    Record<string, "cancelled" | "timed_out">
> = {
    "sign_in.cancelled": "cancelled",
    "sign_in.denied": "cancelled",
    "sign_in.timed_out": "timed_out",
};

/**
 * Resolves the desktop sign-in done page from its query. Success only with
 * neither `status` nor `error`; `status` other than `pending`, a duplicate
 * or an unknown error code is the generic failure, never success.
 */
export function resolveDesktopSignInDoneResult(
    search: string | URLSearchParams,
): DesktopSignInDoneResult {
    const params =
        typeof search === "string" ? new URLSearchParams(search) : search;
    const statuses = params.getAll("status");
    const errors = params.getAll("error");
    if (statuses.length > 1 || errors.length > 1) {
        return { kind: "failed", reason: "generic" };
    }
    const [error] = errors;
    if (error !== undefined) {
        return {
            kind: "failed",
            reason: Object.prototype.hasOwnProperty.call(
                DESKTOP_SIGN_IN_ERROR_REASONS,
                error,
            )
                ? DESKTOP_SIGN_IN_ERROR_REASONS[error]
                : "generic",
        };
    }
    const [status] = statuses;
    if (status === undefined) return { kind: "signed_in" };
    if (status === "pending") return { kind: "pending" };
    return { kind: "failed", reason: "generic" };
}
