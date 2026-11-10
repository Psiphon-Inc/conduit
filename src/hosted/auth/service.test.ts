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
    createHostedAuthService,
    createStubHostedAuthService,
    runHostedAuthWithSignal,
} from "@/src/hosted/auth/service";
import {
    HostedAuthAdapter,
    HostedAuthServiceError,
} from "@/src/hosted/auth/types";

const unusedAppleAdapter: HostedAuthAdapter = {
    signIn: async () => {
        throw new Error("apple adapter should not be invoked in this test");
    },
};

describe("hosted auth service", () => {
    it("does not start abandoned pre-commit work", async () => {
        const owner = new AbortController();
        owner.abort();
        let started = false;
        await expect(
            runHostedAuthWithSignal(owner.signal, async () => {
                started = true;
            }),
        ).rejects.toMatchObject({
            code: "cancelled",
            message: "Hosted sign-in owner cancelled before session commit",
            userMessage: "Sign-in was cancelled.",
        });
        expect(started).toBe(false);
    });

    it("cancels pending pre-commit work and observes its late rejection", async () => {
        const owner = new AbortController();
        let rejectLate: (reason: unknown) => void = () => {};
        const pending = new Promise<void>((_, reject) => {
            rejectLate = reject;
        });
        const result = runHostedAuthWithSignal(owner.signal, () => pending);
        await Promise.resolve();
        const cancelled = expect(result).rejects.toMatchObject({
            code: "cancelled",
        });
        owner.abort();
        await cancelled;
        rejectLate(new Error("Late broker response failed"));
        await Promise.resolve();
    });

    it("retains the diagnostic error when pre-commit work fails", async () => {
        const owner = new AbortController();
        const error = new Error("Broker network unavailable");
        await expect(
            runHostedAuthWithSignal(owner.signal, () => {
                throw error;
            }),
        ).rejects.toBe(error);
        owner.abort(); // The settled operation no longer owns an abort listener.
    });

    it("returns provider payload without mutating broker token", async () => {
        const service = createHostedAuthService({
            adapters: {
                google: {
                    signIn: async () => ({
                        tokenType: "clerk_broker_jwt",
                        brokerToken: "broker.jwt.token.abc",
                        platform: "android",
                        clientVersion: "1.2.3",
                    }),
                },
                apple: unusedAppleAdapter,
            },
        });

        await expect(service.signIn("google")).resolves.toEqual({
            provider: "google",
            tokenType: "clerk_broker_jwt",
            brokerToken: "broker.jwt.token.abc",
            platform: "android",
            clientVersion: "1.2.3",
            // An adapter can't prove an interactive sign-in completed.
            provenance: "reused_session",
        });
    });

    it("maps invalid adapter payloads to user-safe invalid_response errors", async () => {
        const service = createHostedAuthService({
            adapters: {
                google: {
                    signIn: async () => ({
                        tokenType: "clerk_broker_jwt",
                        brokerToken: "",
                        platform: "android",
                        clientVersion: "1.2.3",
                    }),
                },
                apple: unusedAppleAdapter,
            },
        });

        await expect(service.signIn("google")).rejects.toEqual(
            expect.objectContaining<Partial<HostedAuthServiceError>>({
                name: "HostedAuthServiceError",
                code: "invalid_response",
                userMessage:
                    "Sign-in failed because broker data was incomplete.",
            }),
        );
    });

    it("maps cancellation-like errors from providers", async () => {
        const cause = Object.assign(new Error("Flow cancelled by user"), {
            name: "AbortError",
        });
        const service = createHostedAuthService({
            adapters: {
                google: {
                    signIn: async () => {
                        throw cause;
                    },
                },
                apple: unusedAppleAdapter,
            },
        });

        await expect(service.signIn("google")).rejects.toEqual(
            expect.objectContaining<Partial<HostedAuthServiceError>>({
                name: "HostedAuthServiceError",
                code: "cancelled",
                message: "Hosted sign-in was cancelled",
                userMessage: "Sign-in was cancelled.",
                cause,
            }),
        );
    });

    it("uses unavailable stubs when no provider adapters are implemented yet", async () => {
        const service = createStubHostedAuthService();

        await expect(service.signIn("google")).rejects.toEqual(
            expect.objectContaining<Partial<HostedAuthServiceError>>({
                name: "HostedAuthServiceError",
                code: "unavailable",
            }),
        );
        await expect(service.signIn("apple")).rejects.toEqual(
            expect.objectContaining<Partial<HostedAuthServiceError>>({
                name: "HostedAuthServiceError",
                code: "unavailable",
            }),
        );
        await expect(service.restoreSignIn("google")).resolves.toBeNull();
        await expect(service.signOut()).resolves.toBeUndefined();
    });
});
