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
import { DesktopSignInCode } from "@/src/hosted/desktop/desktopSignInCode";
import {
    buildDesktopLoopbackCallbackUrl,
    parseDesktopSignInLink,
} from "@/src/hosted/desktop/desktopSignInRequest";

// Synthetic values only: shaped like the desktop's PKCE/state output.
const CHALLENGE = "SyntheticChallenge_0123456789-abcdefghijklm";
const STATE = "synthetic-state-0123456789";

function link(overrides: Record<string, string | null> = {}): string {
    const params = new URLSearchParams();
    const values: Record<string, string | null> = {
        code_challenge: CHALLENGE,
        code_challenge_method: "S256",
        state: STATE,
        port: "49152",
        ...overrides,
    };
    for (const [name, value] of Object.entries(values)) {
        if (value !== null) params.set(name, value);
    }
    return `?${params.toString()}`;
}

describe("parseDesktopSignInLink", () => {
    it("accepts a complete link with defaults: next=done, loopback delivery", () => {
        expect(CHALLENGE).toHaveLength(43);
        const result = parseDesktopSignInLink(link());
        expect(result).toEqual({
            kind: "valid",
            request: {
                codeChallenge: CHALLENGE,
                state: STATE,
                port: 49152,
                next: "done",
                delivery: "loopback",
            },
        });
    });

    it("accepts next=plans, mode=code and a short client_version (dropped)", () => {
        const result = parseDesktopSignInLink(
            link({ next: "plans", mode: "code", client_version: "2.7.0" }),
        );
        expect(result).toEqual({
            kind: "valid",
            request: expect.objectContaining({
                next: "plans",
                delivery: "code",
            }),
        });
        expect(JSON.stringify(result)).not.toContain("2.7.0");
    });

    it.each([
        ["missing", null],
        ["42 characters", CHALLENGE.slice(0, 42)],
        ["44 characters", `${CHALLENGE}A`],
        ["non-base64url", `${CHALLENGE.slice(0, 42)}+`],
    ])("rejects a %s code_challenge", (_label, value) => {
        expect(parseDesktopSignInLink(link({ code_challenge: value }))).toEqual(
            { kind: "invalid", reason: "invalid_code_challenge" },
        );
    });

    it.each([null, "plain", "s256", ""])(
        "rejects code_challenge_method %p",
        (value) => {
            expect(
                parseDesktopSignInLink(link({ code_challenge_method: value })),
            ).toEqual({
                kind: "invalid",
                reason: "invalid_code_challenge_method",
            });
        },
    );

    it.each([
        ["missing", null],
        ["21 characters", "a".repeat(21)],
        ["129 characters", "a".repeat(129)],
        ["non-base64url", `${"a".repeat(21)}.`],
    ])("rejects a %s state", (_label, value) => {
        expect(parseDesktopSignInLink(link({ state: value }))).toEqual({
            kind: "invalid",
            reason: "invalid_state",
        });
    });

    it("accepts state lengths 22 and 128", () => {
        expect(
            parseDesktopSignInLink(link({ state: "a".repeat(22) })).kind,
        ).toBe("valid");
        expect(
            parseDesktopSignInLink(link({ state: "a".repeat(128) })).kind,
        ).toBe("valid");
    });

    it.each([
        null,
        "1023",
        "65536",
        "0",
        "01024",
        "+1024",
        "1024.0",
        "8080x",
        "",
    ])("rejects port %p, also with mode=code", (value) => {
        for (const mode of [null, "code"]) {
            expect(parseDesktopSignInLink(link({ port: value, mode }))).toEqual(
                { kind: "invalid", reason: "invalid_port" },
            );
        }
    });

    it.each(["1024", "65535"])("accepts boundary port %s", (value) => {
        expect(parseDesktopSignInLink(link({ port: value }))).toEqual({
            kind: "valid",
            request: expect.objectContaining({ port: Number(value) }),
        });
    });

    it.each(["", "Done", "account", "https://example.com"])(
        "rejects next=%p",
        (value) => {
            expect(parseDesktopSignInLink(link({ next: value }))).toEqual({
                kind: "invalid",
                reason: "invalid_next",
            });
        },
    );

    it.each(["", "loopback", "CODE"])("rejects mode=%p", (value) => {
        expect(parseDesktopSignInLink(link({ mode: value }))).toEqual({
            kind: "invalid",
            reason: "invalid_mode",
        });
    });

    it("accepts a 64-character client_version and rejects 65", () => {
        expect(
            parseDesktopSignInLink(link({ client_version: "v".repeat(64) }))
                .kind,
        ).toBe("valid");
        expect(
            parseDesktopSignInLink(link({ client_version: "v".repeat(65) })),
        ).toEqual({ kind: "invalid", reason: "invalid_client_version" });
    });

    it.each([
        "code_challenge",
        "code_challenge_method",
        "state",
        "port",
        "next",
        "client_version",
        "mode",
    ])("rejects a repeated %s", (name) => {
        const repeated = `${link({ next: "done", client_version: "1", mode: "code" })}&${name}=${
            new URLSearchParams(
                link({ next: "done", client_version: "1", mode: "code" }),
            ).get(name) ?? ""
        }`;
        expect(parseDesktopSignInLink(repeated)).toEqual({
            kind: "invalid",
            reason: "duplicate_parameter",
        });
    });

    it("ignores unknown parameters such as a redirect URL", () => {
        const result = parseDesktopSignInLink(
            `${link()}&redirect_uri=${encodeURIComponent("https://example.com/")}`,
        );
        expect(result.kind).toBe("valid");
        expect(JSON.stringify(result)).not.toContain("example.com");
    });
});

describe("buildDesktopLoopbackCallbackUrl", () => {
    const request = parseDesktopSignInLink(link());
    if (request.kind !== "valid") throw new Error("fixture link is invalid");

    it("targets IPv4 loopback on the validated port with the code and state", () => {
        const code = DesktopSignInCode.parseDesktopSignInCode(
            "synthetic_code-1234567890",
        );
        if (!code) throw new Error("fixture code is invalid");
        expect(
            buildDesktopLoopbackCallbackUrl(request.request, {
                kind: "code",
                code,
            }),
        ).toBe(
            `http://127.0.0.1:49152/callback?code=synthetic_code-1234567890&state=${STATE}`,
        );
    });

    it("reports Cancel as error=access_denied with the state", () => {
        expect(
            buildDesktopLoopbackCallbackUrl(request.request, {
                kind: "access_denied",
            }),
        ).toBe(
            `http://127.0.0.1:49152/callback?error=access_denied&state=${STATE}`,
        );
    });
});

describe("DesktopSignInCode", () => {
    it.each(["", "short", "has spaces in it ok", "a".repeat(257), 42, null])(
        "rejects %p",
        (value) => {
            expect(DesktopSignInCode.parseDesktopSignInCode(value)).toBeNull();
        },
    );
});
