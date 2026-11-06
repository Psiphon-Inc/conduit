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
    HostedApiClientRequestError,
    HostedDesktopSignInCodeRateLimitedError,
    createHostedDesktopSignInCodeClient,
} from "@/src/hosted/apiClient";
import type { DesktopSignInCodeChallenge } from "@/src/hosted/contracts";

// Synthetic values shaped like hosted-conduit HCB S1 (fixture values are not reused).
const CHALLENGE =
    "SyntheticChallenge_0123456789-abcdefghijklm" as DesktopSignInCodeChallenge;
const CODE = "SyntheticOneTimeCode_0123456789-abcdefghijk";

function respond(status: number, body: unknown) {
    return jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        text: async () =>
            typeof body === "string" ? body : JSON.stringify(body),
    });
}

function client(fetchImpl: jest.Mock) {
    return createHostedDesktopSignInCodeClient({
        baseUrl: "https://hcb.example.test/",
        fetchImpl,
    });
}

describe("createDesktopSignInCode", () => {
    it("posts the S256 challenge and display email with the bearer and returns the 201 code", async () => {
        const fetchImpl = respond(201, {
            code: CODE,
            expires_in_seconds: 60,
        });
        await expect(
            client(fetchImpl).createDesktopSignInCode("access-synthetic", {
                code_challenge: CHALLENGE,
                code_challenge_method: "S256",
                display_email: "dana@example.com",
            }),
        ).resolves.toEqual({ code: CODE, expiresInSeconds: 60 });
        expect(fetchImpl).toHaveBeenCalledWith(
            "https://hcb.example.test/v1/account/desktop-sign-in-codes",
            expect.objectContaining({
                method: "POST",
                cache: "no-store",
                headers: {
                    authorization: "Bearer access-synthetic",
                    "content-type": "application/json",
                },
            }),
        );
        expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
            code_challenge: CHALLENGE,
            code_challenge_method: "S256",
            display_email: "dana@example.com",
        });
    });

    it("omits display_email when not given and rejects unknown request fields before fetching", async () => {
        const fetchImpl = respond(201, { code: CODE, expires_in_seconds: 60 });
        await client(fetchImpl).createDesktopSignInCode("access", {
            code_challenge: CHALLENGE,
            code_challenge_method: "S256",
        });
        expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
            code_challenge: CHALLENGE,
            code_challenge_method: "S256",
        });
        const unused = respond(201, {});
        await expect(
            client(unused).createDesktopSignInCode("access", {
                code_challenge: CHALLENGE,
                code_challenge_method: "S256",
                account_id: "acct_synthetic",
            } as never),
        ).rejects.toThrow();
        expect(unused).not.toHaveBeenCalled();
    });

    it("maps 429 rate_limited with retry_after_seconds", async () => {
        const fetchImpl = respond(429, {
            error: { code: "rate_limited", message: "Too many requests" },
            retry_after_seconds: 7,
        });
        const error = await client(fetchImpl)
            .createDesktopSignInCode("access", {
                code_challenge: CHALLENGE,
                code_challenge_method: "S256",
            })
            .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(HostedDesktopSignInCodeRateLimitedError);
        expect(error).toMatchObject({ status: 429, retryAfterSeconds: 7 });
    });

    it.each([
        [401, "auth.unauthorized"],
        [400, "desktop_sign_in.invalid_challenge"],
        [500, "desktop_sign_in.code_create_failed"],
    ])("maps %s to a request error with its code", async (status, code) => {
        const fetchImpl = respond(status, {
            error: { code, message: "synthetic" },
        });
        await expect(
            client(fetchImpl).createDesktopSignInCode("access", {
                code_challenge: CHALLENGE,
                code_challenge_method: "S256",
            }),
        ).rejects.toMatchObject({ status, code });
    });

    it("reports an invalid success body by shape only, never echoing it", async () => {
        const leaked = "LeakyUnexpectedValue_0123456789";
        const fetchImpl = respond(201, { code: `${leaked}!`, extra: leaked });
        const error = await client(fetchImpl)
            .createDesktopSignInCode("access", {
                code_challenge: CHALLENGE,
                code_challenge_method: "S256",
            })
            .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(HostedApiClientRequestError);
        expect(String((error as Error).message)).not.toContain(leaked);
    });
});
