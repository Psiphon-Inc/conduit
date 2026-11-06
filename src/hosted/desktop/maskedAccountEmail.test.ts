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
import { maskAccountEmailForDisplay } from "@/src/hosted/desktop/maskedAccountEmail";

describe("maskAccountEmailForDisplay", () => {
    it.each([
        ["dana@example.com", "d•••@example.com"],
        ["x@example.org", "x•••@example.org"],
        ["first.last+tag@sub.example.net", "f•••@sub.example.net"],
    ])("masks %s as %s", (email, masked) => {
        expect(maskAccountEmailForDisplay(email)).toBe(masked);
    });

    it.each(["", "no-at-sign", "@example.com", "dana@"])(
        "returns null for %p",
        (email) => {
            expect(maskAccountEmailForDisplay(email)).toBeNull();
        },
    );
});
