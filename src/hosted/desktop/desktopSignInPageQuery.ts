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
 * The query of a desktop sign-in page (W1/W2). On a full page load,
 * `public/index.html` keeps it in memory and removes it from the address
 * bar before any asset, font or history entry can carry it; in-app
 * navigation still has it in `location.search`. Memory only, never stored.
 */
export function readDesktopSignInPageQuery(): string {
    if (typeof window === "undefined") return "";
    if (window.location.search) return window.location.search;
    const captured = globalThis.__conduitDesktopSignInQuery;
    return captured && captured.path === window.location.pathname
        ? captured.search
        : "";
}
