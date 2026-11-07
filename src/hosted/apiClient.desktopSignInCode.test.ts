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
import { createHostedDesktopSignInCodeClient } from "@/src/hosted/apiClient";
import { DesktopSignInCodeChallengeSchema } from "@/src/hosted/contracts";
import {
    FakeHcb,
    SYNTHETIC_HCB_BASE_URL,
} from "@/src/hosted/testing/hostedTestHarness";

// The desktop sign-in code client against the in-memory fake HCB. Expected
// failures are values; the code is wrapped and never echoed. Synthetic only.
const CHALLENGE = DesktopSignInCodeChallengeSchema.parse(
    "SyntheticChallenge_0123456789-abcdefghijklm",
);
const ACCOUNT = "acct_synthetic_desktop_a";
const ROUTE = "POST /v1/account/desktop-sign-in-codes";

function setup() {
    const hcb = new FakeHcb();
    const session = hcb.issueSession(ACCOUNT);
    const client = createHostedDesktopSignInCodeClient({
        baseUrl: `${SYNTHETIC_HCB_BASE_URL}/`,
        fetchImpl: hcb.fetch,
    });
    return { hcb, session, client };
}

const request = {
    code_challenge: CHALLENGE,
    code_challenge_method: "S256" as const,
};

describe("createDesktopSignInCode", () => {
    it("posts the S256 challenge and display email with the bearer and returns the wrapped 201 code", async () => {
        const { hcb, session, client } = setup();
        const result = await client.createDesktopSignInCode(
            session.accessToken,
            { ...request, display_email: "dana@example.com" },
        );
        expect(result._tag).toBe("ok");
        if (result._tag !== "ok") return;
        expect(result.value.expiresInSeconds).toBe(60);
        expect(
            result.value.code.revealDesktopSignInCode() ===
                hcb.desktopCodes[0].code,
        ).toBe(true);
        expect(hcb.requestsFor(ROUTE)).toEqual([
            {
                method: "POST",
                path: "/v1/account/desktop-sign-in-codes",
                accountId: ACCOUNT,
                body: { ...request, display_email: "dana@example.com" },
            },
        ]);
    });

    it("the wrapped code never appears in logs, JSON or strings", async () => {
        const { hcb, session, client } = setup();
        const result = await client.createDesktopSignInCode(
            session.accessToken,
            request,
        );
        if (result._tag !== "ok") throw new Error("expected a code");
        const raw = hcb.desktopCodes[0].code;
        expect(String(result.value.code).includes(raw)).toBe(false);
        expect(JSON.stringify(result).includes(raw)).toBe(false);
    });

    it("rejects unknown request fields before any request", async () => {
        const { hcb, session, client } = setup();
        const withAccount = { ...request, account_id: ACCOUNT };
        await expect(
            client.createDesktopSignInCode(session.accessToken, withAccount),
        ).rejects.toThrow();
        expect(hcb.requests).toEqual([]);
    });

    it.each([
        [
            429,
            {
                error: { code: "rate_limited", message: "Too many" },
                retry_after_seconds: 7,
            },
            { _tag: "DesktopSignInCodeRateLimitedError", retryAfterSeconds: 7 },
        ],
        [
            401,
            { error: { code: "auth.unauthorized", message: "no" } },
            { _tag: "DesktopSignInCodeUnauthorizedError" },
        ],
        [
            400,
            {
                error: {
                    code: "desktop_sign_in.invalid_challenge",
                    message: "bad",
                },
            },
            {
                _tag: "DesktopSignInCodeRejectedError",
                status: 400,
                code: "desktop_sign_in.invalid_challenge",
            },
        ],
        [
            503,
            { error: { code: "unavailable", message: "down" } },
            {
                _tag: "DesktopSignInCodeUnavailableError",
                reason: "server",
                status: 503,
            },
        ],
    ])("maps %s to a typed failure value", async (status, body, expected) => {
        const { hcb, session, client } = setup();
        hcb.respond(ROUTE, () => ({ status, body }));
        const result = await client.createDesktopSignInCode(
            session.accessToken,
            request,
        );
        expect(result).toEqual({
            _tag: "err",
            error: expect.objectContaining(expected),
        });
    });

    it("a network failure is a value, not a rejection", async () => {
        const client = createHostedDesktopSignInCodeClient({
            baseUrl: SYNTHETIC_HCB_BASE_URL,
            fetchImpl: async () => {
                throw new TypeError("Synthetic network down");
            },
        });
        jest.spyOn(console, "error").mockImplementation(() => {});
        jest.spyOn(console, "log").mockImplementation(() => {});
        const result = await client.createDesktopSignInCode("token", request);
        expect(result).toEqual({
            _tag: "err",
            error: expect.objectContaining({
                _tag: "DesktopSignInCodeUnavailableError",
                reason: "network",
            }),
        });
        jest.restoreAllMocks();
    });

    it("an invalid success body is reported by shape only, never echoing it", async () => {
        const { hcb, session, client } = setup();
        const leaked = "LeakyUnexpectedValue_0123456789!";
        hcb.respond(ROUTE, () => ({
            status: 201,
            body: { code: leaked, expires_in_seconds: 60 },
        }));
        const result = await client.createDesktopSignInCode(
            session.accessToken,
            request,
        );
        expect(result._tag).toBe("err");
        expect(JSON.stringify(result).includes(leaked)).toBe(false);
        if (result._tag === "err")
            expect(result.error.message.includes(leaked)).toBe(false);
    });
});
