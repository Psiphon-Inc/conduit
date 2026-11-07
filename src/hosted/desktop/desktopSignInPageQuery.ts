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

/** What `public/index.html` captured before removing the query from the URL. */
interface CapturedDesktopSignInQuery {
    readonly path: string;
    readonly search: string;
}

declare global {
    // Set once per page load by the inline script in public/index.html.
    var __conduitDesktopSignInQuery: CapturedDesktopSignInQuery | undefined;
}

/**
 * The query of a desktop sign-in page. On a full page load,
 * `public/index.html` has already rewritten the URL before the app starts:
 * W1's query (PKCE challenge, state) is only in memory (captured here) and
 * gone from the address bar, so no asset, font or history entry carries
 * it; W2's query is reduced to its canonical result, which stays in the
 * address bar so a reload shows the same result. In-app navigation still
 * has the query in `location.search`. Memory only, never stored.
 */
export function readDesktopSignInPageQuery(): string {
    if (typeof window === "undefined") return "";
    if (window.location.search) return window.location.search;
    const captured = globalThis.__conduitDesktopSignInQuery;
    return captured && captured.path === window.location.pathname
        ? captured.search
        : "";
}
