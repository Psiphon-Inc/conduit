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
// Executes the inline desktop sign-in script shipped in public/index.html
// (not a copy) against a faithful location/history port, including
// reloads of the URL it leaves behind.
import { readFileSync } from "fs";
import path from "path";
import vm from "vm";

import {
    canonicalDesktopSignInDoneSearch,
    resolveDesktopSignInDoneResult,
} from "@/src/hosted/desktop/desktopSignInDoneResult";

const ORIGIN = "https://conduit.example.test";
const STATE = "SyntheticState_0123456789abcdef";
const CHALLENGE = "SyntheticChallenge_0123456789-abcdefghijklmnopq";
const W1_QUERY = `?code_challenge=${CHALLENGE}&code_challenge_method=S256&state=${STATE}&port=49152`;

function shippedEarlyScript(): string {
    const html = readFileSync(
        path.join(__dirname, "../../../public/index.html"),
        "utf8",
    );
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    const script = scripts.find((match) =>
        match[1]?.includes("__conduitDesktopSignInQuery"),
    );
    if (!script?.[1]) throw new Error("early script not found");
    return script[1];
}

interface PageLoad {
    /** The address bar after the script ran (what a reload loads). */
    readonly url: string;
    readonly captured: { path: string; search: string } | undefined;
    readonly replaceCalls: number;
}

/** Loads `pathAndQuery` (as the browser parses it) and runs the script. */
function loadPage(pathAndQuery: string): PageLoad {
    // The address bar: origin plus the path as requested (`//x` too).
    let current = new URL(ORIGIN + pathAndQuery);
    let replaceCalls = 0;
    const location = {
        get pathname() {
            return current.pathname;
        },
        get search() {
            return current.search;
        },
        get hash() {
            return current.hash;
        },
        get origin() {
            return current.origin;
        },
    };
    const window: {
        location: typeof location;
        history: {
            state: unknown;
            replaceState(state: unknown, title: string, url: string): void;
        };
        __conduitDesktopSignInQuery?: { path: string; search: string };
    } = {
        location,
        history: {
            state: null,
            replaceState(_state, _title, url) {
                const next = new URL(url, current.href);
                // Browsers throw for a cross-origin replaceState.
                if (next.origin !== current.origin) {
                    throw new Error("SecurityError");
                }
                replaceCalls += 1;
                current = next;
            },
        },
    };
    vm.runInNewContext(shippedEarlyScript(), {
        window,
        URLSearchParams,
        decodeURIComponent,
    });
    return {
        url: current.href.slice(ORIGIN.length),
        captured: window.__conduitDesktopSignInQuery,
        replaceCalls,
    };
}

function doneResultAfterLoad(load: PageLoad) {
    return resolveDesktopSignInDoneResult(new URL(load.url, ORIGIN).search);
}

describe("desktop sign-in early script (public/index.html)", () => {
    test("W1: keeps the link query in memory and removes it from the URL", () => {
        const load = loadPage(`/desktop-sign-in${W1_QUERY}#frag`);
        expect(load.url).toBe("/desktop-sign-in");
        expect(load.captured).toEqual({
            path: "/desktop-sign-in",
            search: W1_QUERY,
        });
        // A reload has nothing left (the invalid-link page).
        expect(loadPage(load.url).captured).toEqual({
            path: "/desktop-sign-in",
            search: "",
        });
    });

    test.each([
        "/%64esktop-sign-in",
        "/desktop%2Dsign-in",
        "/%64%65sktop-sign-in",
        "/desktop-sign-in/",
        "//desktop-sign-in",
        "///desktop-sign-in//",
        "/x/../desktop-sign-in",
        "/%2e/desktop-sign-in",
        "/x%2F..%2Fdesktop-sign-in",
        "/desktop-sign-in/./",
    ])(
        "W1 path variant %s served as the page becomes its canonical path",
        (variant) => {
            const load = loadPage(`${variant}${W1_QUERY}`);
            expect(load.url).toBe("/desktop-sign-in");
            expect(load.captured).toEqual({
                path: "/desktop-sign-in",
                search: W1_QUERY,
            });
        },
    );

    test.each([
        "/Desktop-Sign-In",
        "/DESKTOP-SIGN-IN/done",
        "/%2564esktop-sign-in",
        "/desktop-sign-in;x",
        "/desktop-sign-in%",
        "/desktop-sign-in%zz/done",
        "/desktop_sign_in",
        "/%25%36%34esktop-sign-in",
    ])(
        "look-alike %s fails closed: query and fragment dropped, nothing captured",
        (variant) => {
            const load = loadPage(`${variant}${W1_QUERY}#frag`);
            expect(load.captured).toBeUndefined();
            expect(load.url).not.toContain("?");
            expect(load.url).not.toContain("#");
            expect(load.url).not.toContain(STATE);
            expect(load.url).not.toContain(CHALLENGE);
        },
    );

    test.each(["/account?tab=1", "/hosted-setup?intent=renew#x", "/"])(
        "ordinary page %s is untouched",
        (url) => {
            const load = loadPage(url);
            expect(load.url).toBe(url);
            expect(load.replaceCalls).toBe(0);
            expect(load.captured).toBeUndefined();
        },
    );

    test.each([
        // [query, canonical query, result]
        ["", "", { kind: "signed_in" }],
        ["?", "", { kind: "signed_in" }],
        [
            `?status=pending&state=${STATE}`,
            "?status=pending",
            { kind: "pending" },
        ],
        ["?status=pending", "?status=pending", { kind: "pending" }],
        [
            `?error=sign_in.denied&state=${STATE}`,
            "?error=sign_in.denied",
            { kind: "failed", reason: "cancelled" },
        ],
        [
            "?error=sign_in.timed_out",
            "?error=sign_in.timed_out",
            { kind: "failed", reason: "timed_out" },
        ],
        [
            "?error=sign_in.cancelled&status=pending",
            "?error=sign_in.cancelled",
            { kind: "failed", reason: "cancelled" },
        ],
        [
            "?error=%3Cscript%3E",
            "?error=generic",
            { kind: "failed", reason: "generic" },
        ],
        [
            `?state=${STATE}`,
            "?error=generic",
            { kind: "failed", reason: "generic" },
        ],
        ["?&", "?error=generic", { kind: "failed", reason: "generic" }],
        [
            "?status=done",
            "?error=generic",
            { kind: "failed", reason: "generic" },
        ],
        [
            "?status=pending&status=pending",
            "?error=generic",
            { kind: "failed", reason: "generic" },
        ],
        [
            "?error=sign_in.denied&error=sign_in.denied",
            "?error=generic",
            { kind: "failed", reason: "generic" },
        ],
        ["?error=", "?error=generic", { kind: "failed", reason: "generic" }],
        [
            "?status=%E0%A4%A",
            "?error=generic",
            { kind: "failed", reason: "generic" },
        ],
    ] as const)(
        "W2 %s: canonical query %s survives reloads with the same result",
        (query, canonical, result) => {
            const load = loadPage(`/desktop-sign-in/done${query}#frag`);
            expect(load.url).toBe(`/desktop-sign-in/done${canonical}`);
            expect(load.captured).toBeUndefined();
            expect(doneResultAfterLoad(load)).toEqual(result);
            // Mirrors the app's resolver and canonical form.
            const browserSearch = new URL(query, ORIGIN).search;
            expect(canonicalDesktopSignInDoneSearch(browserSearch)).toBe(
                canonical,
            );
            expect(resolveDesktopSignInDoneResult(browserSearch)).toEqual(
                result,
            );
            // Reload, twice: unchanged and still the same result.
            const reloaded = loadPage(load.url);
            expect(reloaded.url).toBe(load.url);
            expect(reloaded.replaceCalls).toBe(0);
            expect(doneResultAfterLoad(reloaded)).toEqual(result);
            expect(doneResultAfterLoad(loadPage(reloaded.url))).toEqual(result);
        },
    );

    test.each([
        "/desktop-sign-in%2Fdone",
        "/desktop-sign-in/./done",
        "/desktop-sign-in//done/",
        "/%64esktop-sign-in/done",
    ])("W2 path variant %s keeps only the canonical result", (variant) => {
        const load = loadPage(`${variant}?status=pending&state=${STATE}`);
        expect(load.url).toBe("/desktop-sign-in/done?status=pending");
        expect(doneResultAfterLoad(load)).toEqual({ kind: "pending" });
    });
});
