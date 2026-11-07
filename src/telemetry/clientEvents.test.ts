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
    recordClientEvent,
    recordClientEventError,
    recordVisibleClientError,
    redactUrlQueriesInText,
} from "@/src/telemetry/clientEvents";

// Synthetic desktop sign-in values: none may reach a client event or log.
const STATE = "synthetic-state-telemetry-0123456789";
const CHALLENGE = "SyntheticChallenge_0123456789-abcdefghijklm";
const ROUTE = `https://app.example.test/desktop-sign-in?code_challenge=${CHALLENGE}&state=${STATE}&port=49152`;

describe("client event URL query redaction", () => {
    it.each([
        [ROUTE, "https://app.example.test/desktop-sign-in?[redacted]"],
        [
            `Navigation to /desktop-sign-in?state=${STATE} failed`,
            "Navigation to /desktop-sign-in?[redacted] failed",
        ],
        [
            "http://127.0.0.1:49152/callback?code=x&state=y",
            "http://127.0.0.1:49152/callback?[redacted]",
        ],
        [
            "https://app.example.test/account#frag",
            "https://app.example.test/account?[redacted]",
        ],
        ["no url here", "no url here"],
    ])("redacts %s", (input, expected) => {
        expect(redactUrlQueriesInText(input)).toBe(expected);
    });

    it("events, errors and visible errors never log a route query", () => {
        const logged: unknown[][] = [];
        const log = jest
            .spyOn(console, "log")
            .mockImplementation((...args) => void logged.push(args));
        const error = jest
            .spyOn(console, "error")
            .mockImplementation((...args) => void logged.push(args));
        try {
            recordClientEvent("route.synthetic", {
                url: ROUTE,
                nested: { href: ROUTE, list: [ROUTE] },
            });
            recordClientEventError(
                "route.synthetic_error",
                new Error(`Failed at ${ROUTE}`),
                { url: ROUTE },
            );
            recordVisibleClientError(`Could not open ${ROUTE}`);
        } finally {
            log.mockRestore();
            error.mockRestore();
        }
        const text = JSON.stringify(logged);
        expect(text.includes(STATE)).toBe(false);
        expect(text.includes(CHALLENGE)).toBe(false);
        expect(text.includes("/desktop-sign-in")).toBe(true);
    });
});
