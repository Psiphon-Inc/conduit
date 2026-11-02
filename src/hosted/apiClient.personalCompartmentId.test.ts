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
    HostedPersonalCompartmentIdConflictError,
    HostedPersonalCompartmentIdRateLimitedError,
    HostedPersonalCompartmentIdReplaceUnsupportedError,
    createHostedPersonalCompartmentIdClient,
} from "@/src/hosted/apiClient";

// Redacted IDs with the shape of hosted-conduit `spec/fixtures/hcb/account/
// replace-personal-compartment-id.*` (fixture values are not reused).
const DEVICE = `${"D".repeat(42)}A`;
const EXPECTED = `${"E".repeat(42)}A`;
const CURRENT = `${"C".repeat(42)}A`;

function respond(status: number, body: unknown) {
    return jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        text: async () =>
            typeof body === "string" ? body : JSON.stringify(body),
    });
}

function client(fetchImpl: jest.Mock) {
    return createHostedPersonalCompartmentIdClient({
        baseUrl: "https://hcb.example.test/",
        fetchImpl,
    });
}

const replaceInput = {
    personalCompartmentId: DEVICE,
    expectedPersonalCompartmentId: EXPECTED,
    idempotencyKey: "pairing-keep-key",
};

describe("replacePersonalCompartmentId", () => {
    it("posts both IDs with bearer and Idempotency-Key and returns the new current ID (success fixture shape)", async () => {
        const fetchImpl = respond(200, {
            personal_compartment_id: DEVICE,
            previous_personal_compartment_id: EXPECTED,
            hosted_personal_station_restart: "queued",
            poll_after_seconds: 5,
            // Unknown fields are tolerated.
            future_field: { anything: true },
        });
        await expect(
            client(fetchImpl).replacePersonalCompartmentId(
                "access-token",
                replaceInput,
            ),
        ).resolves.toEqual({
            personalCompartmentId: DEVICE,
            pollAfterSeconds: 5,
        });
        expect(fetchImpl).toHaveBeenCalledWith(
            "https://hcb.example.test/v1/account/personal-compartment-id/replace",
            expect.objectContaining({
                method: "POST",
                cache: "no-store",
                headers: {
                    authorization: "Bearer access-token",
                    "content-type": "application/json",
                    "Idempotency-Key": "pairing-keep-key",
                },
                body: JSON.stringify({
                    personal_compartment_id: DEVICE,
                    expected_personal_compartment_id: EXPECTED,
                }),
            }),
        );
    });

    it("accepts the no-op shape (not_applicable, no poll)", async () => {
        const fetchImpl = respond(200, {
            personal_compartment_id: DEVICE,
            previous_personal_compartment_id: DEVICE,
            hosted_personal_station_restart: "not_applicable",
        });
        await expect(
            client(fetchImpl).replacePersonalCompartmentId("t", {
                ...replaceInput,
                expectedPersonalCompartmentId: DEVICE,
            }),
        ).resolves.toEqual({
            personalCompartmentId: DEVICE,
            pollAfterSeconds: null,
        });
    });

    it("maps 409 personal_compartment_id_conflict with the current ID (conflict fixture shape)", async () => {
        const fetchImpl = respond(409, {
            error: {
                code: "personal_compartment_id_conflict",
                message:
                    "Account already has a different personal compartment ID.",
            },
            current_personal_compartment_id: CURRENT,
        });
        const error = await client(fetchImpl)
            .replacePersonalCompartmentId("t", replaceInput)
            .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(HostedPersonalCompartmentIdConflictError);
        expect(error).toMatchObject({ currentPersonalCompartmentId: CURRENT });
    });

    it("maps a 409 without a current ID (account has none) to a coded request error", async () => {
        const fetchImpl = respond(409, {
            error: {
                code: "personal_compartment_id_conflict",
                message:
                    "Account already has a different personal compartment ID.",
            },
        });
        const error = await client(fetchImpl)
            .replacePersonalCompartmentId("t", replaceInput)
            .catch((caught: unknown) => caught);
        expect(error).not.toBeInstanceOf(
            HostedPersonalCompartmentIdConflictError,
        );
        expect(error).toBeInstanceOf(HostedApiClientRequestError);
        expect(error).toMatchObject({
            status: 409,
            code: "personal_compartment_id_conflict",
        });
    });

    it.each([404, 405])(
        "maps %s (HCB without replace) to unsupported",
        async (status) => {
            const fetchImpl = respond(status, "404 page not found");
            const error = await client(fetchImpl)
                .replacePersonalCompartmentId("t", replaceInput)
                .catch((caught: unknown) => caught);
            expect(error).toBeInstanceOf(
                HostedPersonalCompartmentIdReplaceUnsupportedError,
            );
            expect(error).toMatchObject({ status });
        },
    );

    it("maps 429 with retry_after_seconds (shared roll/replace limit)", async () => {
        const fetchImpl = respond(429, {
            error: {
                code: "personal_compartment_id_rate_limited",
                message: "Personal compartment ID was rolled too recently.",
            },
            retry_after_seconds: 37,
        });
        const error = await client(fetchImpl)
            .replacePersonalCompartmentId("t", replaceInput)
            .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(
            HostedPersonalCompartmentIdRateLimitedError,
        );
        expect(error).toMatchObject({ status: 429, retryAfterSeconds: 37 });
    });

    it("rejects an invalid success body without echoing identities", async () => {
        const fetchImpl = respond(200, {
            personal_compartment_id: `${DEVICE}!`,
        });
        const error = await client(fetchImpl)
            .replacePersonalCompartmentId("t", replaceInput)
            .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(HostedApiClientRequestError);
        expect(String((error as Error).message)).not.toContain(DEVICE);
    });
});

describe("rollPersonalCompartmentId", () => {
    it("posts {} with the Idempotency-Key and returns the rolled ID", async () => {
        const fetchImpl = respond(200, {
            personal_compartment_id: CURRENT,
            previous_personal_compartment_id: DEVICE,
            hosted_personal_station_restart: "queued",
            poll_after_seconds: 5,
        });
        await expect(
            client(fetchImpl).rollPersonalCompartmentId("t", "roll-key"),
        ).resolves.toEqual({
            personalCompartmentId: CURRENT,
            pollAfterSeconds: 5,
        });
        expect(fetchImpl).toHaveBeenCalledWith(
            "https://hcb.example.test/v1/account/personal-compartment-id/roll",
            expect.objectContaining({
                body: "{}",
                headers: expect.objectContaining({
                    "Idempotency-Key": "roll-key",
                }),
            }),
        );
    });
});
