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
import { resolveDesktopSignInDoneResult } from "@/src/hosted/desktop/desktopSignInDoneResult";

describe("resolveDesktopSignInDoneResult", () => {
    it("is signed in only with an empty query", () => {
        expect(resolveDesktopSignInDoneResult("")).toEqual({
            kind: "signed_in",
        });
        expect(resolveDesktopSignInDoneResult("?")).toEqual({
            kind: "signed_in",
        });
        // Unknown-only parameters are never a success claim.
        expect(resolveDesktopSignInDoneResult("?utm=x")).toEqual({
            kind: "failed",
            reason: "generic",
        });
    });

    it("pending never reports success", () => {
        expect(resolveDesktopSignInDoneResult("?status=pending")).toEqual({
            kind: "pending",
        });
    });

    it.each([
        ["sign_in.cancelled", "cancelled"],
        ["sign_in.denied", "cancelled"],
        ["sign_in.timed_out", "timed_out"],
        ["sign_in.rejected", "generic"],
        ["sign_in.unavailable", "generic"],
        ["toString", "generic"],
        ["<script>", "generic"],
        ["", "generic"],
    ])("maps error=%s to %s", (code, reason) => {
        expect(
            resolveDesktopSignInDoneResult(
                `?error=${encodeURIComponent(code)}`,
            ),
        ).toEqual({ kind: "failed", reason });
    });

    it.each([
        "?status=done",
        "?status=",
        "?status=pending&status=pending",
        "?error=sign_in.cancelled&error=sign_in.cancelled",
        "?status=pending&error=sign_in.timed_out",
    ])("never reports success for %s", (search) => {
        const result = resolveDesktopSignInDoneResult(search);
        expect(result.kind).toBe("failed");
    });
});
