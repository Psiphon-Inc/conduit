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
import {
    type DesktopAccountHint,
    computeDesktopAccountHint,
    desktopHandoffRouteParams,
    isDesktopAccountHintMatch,
    parseDesktopAccountHandoff,
} from "@/src/hosted/desktop/desktopAccountHandoff";

// Synthetic account IDs; expected hints computed independently
// (Python hashlib) from SHA-256("conduit-desktop-account:" + account_id).
const ACCOUNT_A = "acct_synthetic_desktop_a";
const HINT_A = "b5992c4b7552984b";
const ACCOUNT_B = "acct_synthetic_browser_b";

describe("computeDesktopAccountHint", () => {
    it("is the first 16 hex of SHA-256 over the prefixed account ID", () => {
        expect(computeDesktopAccountHint(ACCOUNT_A)).toBe(HINT_A);
        expect(computeDesktopAccountHint(ACCOUNT_B)).toBe("32b6d0af7d6bb1aa");
    });

    it("never contains the account ID", () => {
        expect(computeDesktopAccountHint(ACCOUNT_A)).not.toContain("acct");
    });
});

describe("parseDesktopAccountHandoff", () => {
    it("ordinary visits without from=desktop ignore any hint", () => {
        expect(parseDesktopAccountHandoff({})).toEqual({ kind: "none" });
        expect(
            parseDesktopAccountHandoff({ desktop_account: "not-a-hint" }),
        ).toEqual({ kind: "none" });
        expect(
            parseDesktopAccountHandoff({
                from: "email",
                desktop_account: HINT_A,
            }),
        ).toEqual({ kind: "none" });
    });

    it("accepts from=desktop with a 16-hex hint", () => {
        expect(
            parseDesktopAccountHandoff({
                from: "desktop",
                desktop_account: HINT_A,
            }),
        ).toEqual({ kind: "desktop", accountHint: HINT_A });
    });

    it.each([
        ["missing", undefined],
        ["empty", ""],
        ["15 hex", HINT_A.slice(1)],
        ["17 hex", `${HINT_A}0`],
        ["upper-case", HINT_A.toUpperCase()],
        ["an account ID", ACCOUNT_A],
        ["repeated", [HINT_A, HINT_A]],
    ])(
        "from=desktop with a %s hint is invalid, never dropped",
        (_label, hint) => {
            expect(
                parseDesktopAccountHandoff({
                    from: "desktop",
                    desktop_account: hint,
                }),
            ).toEqual({ kind: "invalid" });
        },
    );

    it("a repeated from=desktop is invalid", () => {
        expect(
            parseDesktopAccountHandoff({
                from: ["desktop", "desktop"],
                desktop_account: HINT_A,
            }),
        ).toEqual({ kind: "invalid" });
    });
});

describe("isDesktopAccountHintMatch", () => {
    it("matches only the hinted account", () => {
        const hint = HINT_A as DesktopAccountHint;
        expect(isDesktopAccountHintMatch(hint, ACCOUNT_A)).toBe(true);
        expect(isDesktopAccountHintMatch(hint, ACCOUNT_B)).toBe(false);
    });

    it("route params carry the hint, never the account ID", () => {
        expect(desktopHandoffRouteParams(HINT_A as DesktopAccountHint)).toEqual(
            { from: "desktop", desktop_account: HINT_A },
        );
    });
});
