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
 * Resolves the desktop sign-in done page from its query. Success only for
 * an empty query (conduit-go's success redirect is the bare path): a
 * duplicate, an unknown `status` or error code, or only unknown parameters
 * are the generic failure, never success. Mirrors the inline script in
 * `public/index.html`, which reduces the page's query to
 * `canonicalDesktopSignInDoneSearch` before the app starts.
 */
export function resolveDesktopSignInDoneResult(
    search: string,
): DesktopSignInDoneResult {
    // `location.search` is "" for both no query and a bare "?".
    if (search === "" || search === "?") return { kind: "signed_in" };
    const params = new URLSearchParams(search);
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
    if (status === "pending") return { kind: "pending" };
    return { kind: "failed", reason: "generic" };
}

/**
 * The canonical, non-sensitive query for a done page query: what the
 * address bar keeps so a reload shows the same result. `""` only for
 * success; every other parameter (state, challenge, unknown) is dropped.
 */
export function canonicalDesktopSignInDoneSearch(search: string): string {
    const result = resolveDesktopSignInDoneResult(search);
    if (result.kind === "signed_in") return "";
    const params = new URLSearchParams(search);
    const errors = params.getAll("error");
    const [error] = errors;
    if (
        params.getAll("status").length <= 1 &&
        errors.length === 1 &&
        error !== undefined &&
        Object.prototype.hasOwnProperty.call(
            DESKTOP_SIGN_IN_ERROR_REASONS,
            error,
        )
    ) {
        return `?error=${error}`;
    }
    return result.kind === "pending" ? "?status=pending" : "?error=generic";
}
