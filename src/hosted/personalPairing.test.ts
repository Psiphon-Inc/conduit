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
 */
import { QueryClient } from "@tanstack/react-query";

import { HostedApiClientRequestError } from "@/src/hosted/apiClient";
import type { ConduitView } from "@/src/hosted/contracts";
import {
    HostedPersonalCompartmentRollRateLimitedError,
    readHostedPairingSnapshot,
    resolveHostedPersonalPairingState,
    rollHostedPersonalCompartmentId,
    rollHostedPersonalCompartmentIdForReset,
} from "@/src/hosted/personalPairing";
import { hostedQueryKeys } from "@/src/hosted/queryKeys";
import type { HostedSession } from "@/src/hosted/sessionClient";
import { createPersonalPairingResetAttempt } from "@/src/pairing/reset";

// Redacted fixtures, not real identities.
const OLD = "A".repeat(43);
const NEW = `${"B".repeat(42)}A`;

function conduit(overrides: Partial<ConduitView>): ConduitView {
    return {
        conduit_id: "cond_1",
        proxy_id: "st_1",
        status: "active",
        traffic_scope: "personal",
        personal_compartment_id: OLD,
        ...overrides,
    };
}

const ready = {
    hasHostedSession: true,
    entitlementAllowed: true,
    stationPhase: "active" as const,
};

describe("resolveHostedPersonalPairingState", () => {
    it("shares the active personal conduit's ID only while ready", () => {
        expect(
            resolveHostedPersonalPairingState({
                ...ready,
                conduits: [conduit({})],
            }),
        ).toEqual({
            hostedPersonalCompartmentId: OLD,
            ready: true,
            preparing: false,
        });
    });

    it("does not share a provisioning (e.g. just-rolled) desired ID", () => {
        const state = resolveHostedPersonalPairingState({
            ...ready,
            stationPhase: "provisioning",
            conduits: [conduit({ status: "provisioning" })],
        });
        expect(state.hostedPersonalCompartmentId).toBeNull();
        expect(state.ready).toBe(false);
        expect(state.preparing).toBe(true);
    });

    it("prefers the active personal conduit over another conduit's ID", () => {
        const state = resolveHostedPersonalPairingState({
            ...ready,
            conduits: [
                conduit({
                    conduit_id: "cond_p",
                    status: "provisioning",
                    personal_compartment_id: NEW,
                }),
                conduit({ conduit_id: "cond_c", traffic_scope: "public" }),
            ],
        });
        expect(state.hostedPersonalCompartmentId).toBe(OLD);
    });

    it("rejects malformed IDs and signed-out snapshots", () => {
        expect(
            resolveHostedPersonalPairingState({
                ...ready,
                conduits: [conduit({ personal_compartment_id: "not-an-id" })],
            }).hostedPersonalCompartmentId,
        ).toBeNull();
        expect(
            resolveHostedPersonalPairingState({
                ...ready,
                hasHostedSession: false,
                conduits: [conduit({})],
            }).hostedPersonalCompartmentId,
        ).toBeNull();
    });
});

describe("readHostedPairingSnapshot", () => {
    it("reads the session's account and its active personal conduit from the cache", () => {
        const client = new QueryClient();
        const base = "https://hosted.example.test";
        expect(readHostedPairingSnapshot(client, `${base}/`)).toEqual({
            accountId: null,
            acknowledgedId: null,
        });
        client.setQueryData(hostedQueryKeys.session(base), {
            accountId: "acct_1",
        });
        const snapshot = (status: "active" | "provisioning") => ({
            entitlement: { status: "active" },
            conduits: [conduit({ status })],
        });
        client.setQueryData(
            hostedQueryKeys.conduits(base, "acct_1"),
            snapshot("provisioning"),
        );
        expect(readHostedPairingSnapshot(client, ` ${base}/`)).toEqual({
            accountId: "acct_1",
            acknowledgedId: null,
        });
        client.setQueryData(
            hostedQueryKeys.conduits(base, "acct_1"),
            snapshot("active"),
        );
        expect(readHostedPairingSnapshot(client, base)).toEqual({
            accountId: "acct_1",
            acknowledgedId: OLD,
        });
        client.setQueryData(hostedQueryKeys.conduits(base, "acct_1"), {
            ...snapshot("active"),
            entitlement: { status: "expired" },
        });
        expect(
            readHostedPairingSnapshot(client, base).acknowledgedId,
        ).toBeNull();
        client.clear();
    });
});

interface RecordedRequest {
    url: string;
    init: RequestInit;
}

function recordingFetch(responses: { status: number; body: unknown }[]): {
    fetchImpl: typeof fetch;
    requests: RecordedRequest[];
} {
    const requests: RecordedRequest[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
        requests.push({ url, init });
        const next = responses.shift();
        if (!next) throw new Error("unexpected request");
        return new Response(JSON.stringify(next.body), {
            status: next.status,
        });
    }) as unknown as typeof fetch;
    return { fetchImpl, requests };
}

describe("rollHostedPersonalCompartmentId", () => {
    it("posts an idempotent empty roll and returns the new ID", async () => {
        const { fetchImpl, requests } = recordingFetch([
            {
                status: 200,
                body: {
                    personal_compartment_id: NEW,
                    previous_personal_compartment_id: OLD,
                    hosted_personal_station_restart: "queued",
                    poll_after_seconds: 5,
                },
            },
        ]);
        await expect(
            rollHostedPersonalCompartmentId({
                baseUrl: "https://hosted.example.test/",
                accessToken: "token",
                idempotencyKey: "pairing-reset-key",
                fetchImpl,
            }),
        ).resolves.toEqual({ personalCompartmentId: NEW, pollAfterSeconds: 5 });
        expect(requests).toHaveLength(1);
        expect(requests[0].url).toBe(
            "https://hosted.example.test/v1/account/personal-compartment-id/roll",
        );
        expect(requests[0].init.method).toBe("POST");
        expect(requests[0].init.body).toBe("{}");
        expect(requests[0].init.headers).toMatchObject({
            authorization: "Bearer token",
            "Idempotency-Key": "pairing-reset-key",
        });
    });

    it("reports rate limiting with retry-after", async () => {
        const { fetchImpl } = recordingFetch([
            {
                status: 429,
                body: {
                    error: {
                        code: "personal_compartment_id_rate_limited",
                        message:
                            "Personal Compartment ID was rolled too recently.",
                    },
                    retry_after_seconds: 42,
                },
            },
        ]);
        const error = await rollHostedPersonalCompartmentId({
            baseUrl: "https://hosted.example.test",
            accessToken: "token",
            idempotencyKey: "k",
            fetchImpl,
        }).catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(
            HostedPersonalCompartmentRollRateLimitedError,
        );
        expect(error).toMatchObject({ retryAfterSeconds: 42, status: 429 });
    });

    it("rejects an invalid success body without echoing it", async () => {
        const { fetchImpl } = recordingFetch([
            { status: 200, body: { personal_compartment_id: "short" } },
        ]);
        const error = await rollHostedPersonalCompartmentId({
            baseUrl: "https://hosted.example.test",
            accessToken: "token",
            idempotencyKey: "k",
            fetchImpl,
        }).catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(HostedApiClientRequestError);
        expect(String((error as Error).message)).not.toContain("short");
    });
});

describe("rollHostedPersonalCompartmentIdForReset", () => {
    const session = (
        accountId: string,
        accessToken: string,
    ): HostedSession => ({
        accountId,
        accessToken,
        accessTokenExpiresAtMs: 0,
        refreshToken: "r",
        refreshTokenExpiresAtMs: 0,
        personalPairingWrapperBaseUrl: null,
        accountProfile: null,
    });
    const attempt = createPersonalPairingResetAttempt((n) => new Uint8Array(n));

    it("refreshes once on 401 and replays with the same idempotency key", async () => {
        const { fetchImpl, requests } = recordingFetch([
            {
                status: 401,
                body: { error: { code: "auth.unauthorized", message: "no" } },
            },
            { status: 200, body: { personal_compartment_id: NEW } },
        ]);
        await expect(
            rollHostedPersonalCompartmentIdForReset({
                baseUrl: "https://hosted.example.test",
                attempt,
                accountId: "acct_1",
                ensureSession: async () => session("acct_1", "stale"),
                refreshSession: async () => session("acct_1", "fresh"),
                fetchImpl,
            }),
        ).resolves.toEqual({
            personalCompartmentId: NEW,
            pollAfterSeconds: null,
        });
        expect(
            requests.map((request) => [
                (request.init.headers as Record<string, string>).authorization,
                (request.init.headers as Record<string, string>)[
                    "Idempotency-Key"
                ],
            ]),
        ).toEqual([
            ["Bearer stale", attempt.idempotencyKey],
            ["Bearer fresh", attempt.idempotencyKey],
        ]);
    });

    it("never rolls another account's ID", async () => {
        const { fetchImpl, requests } = recordingFetch([]);
        await expect(
            rollHostedPersonalCompartmentIdForReset({
                baseUrl: "https://hosted.example.test",
                attempt,
                accountId: "acct_1",
                ensureSession: async () => session("acct_2", "token"),
                refreshSession: async () => session("acct_2", "token"),
                fetchImpl,
            }),
        ).rejects.toMatchObject({ reason: "stale" });
        expect(requests).toEqual([]);
    });

    it("maps failures to reset reasons", async () => {
        const rateLimited = recordingFetch([
            {
                status: 429,
                body: {
                    error: {
                        code: "personal_compartment_id_rate_limited",
                        message: "x",
                    },
                    retry_after_seconds: 30,
                },
            },
        ]);
        await expect(
            rollHostedPersonalCompartmentIdForReset({
                baseUrl: "https://hosted.example.test",
                attempt,
                accountId: "acct_1",
                ensureSession: async () => session("acct_1", "token"),
                refreshSession: async () => session("acct_1", "token"),
                fetchImpl: rateLimited.fetchImpl,
            }),
        ).rejects.toMatchObject({
            reason: "rate-limited",
            retryAfterSeconds: 30,
        });
        const unavailable = recordingFetch([
            {
                status: 503,
                body: { error: { code: "system", message: "down" } },
            },
        ]);
        await expect(
            rollHostedPersonalCompartmentIdForReset({
                baseUrl: "https://hosted.example.test",
                attempt,
                accountId: "acct_1",
                ensureSession: async () => session("acct_1", "token"),
                refreshSession: async () => session("acct_1", "token"),
                fetchImpl: unavailable.fetchImpl,
            }),
        ).rejects.toMatchObject({ reason: "request-failed" });
        await expect(
            rollHostedPersonalCompartmentIdForReset({
                baseUrl: "",
                attempt,
                accountId: "acct_1",
                ensureSession: async () => session("acct_1", "token"),
                refreshSession: async () => session("acct_1", "token"),
            }),
        ).rejects.toMatchObject({ reason: "unavailable" });
    });
});
