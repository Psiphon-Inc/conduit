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
import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { HostedApiClientRequestError } from "@/src/hosted/apiClient";
import {
    ConduitView,
    ConduitsSnapshot,
    HostedApiErrorSchema,
} from "@/src/hosted/contracts";
import {
    deriveHostedStationPhaseFromConduits,
    isEntitlementAllowed,
    normalizeHostedEntitlementStatus,
} from "@/src/hosted/experience/stateMachine";
import { HostedStationPhase } from "@/src/hosted/experience/types";
import {
    createHostedResponseError,
    fetchHostedResponse,
    normalizeHostedBaseUrl,
    parseHostedResponseBody,
} from "@/src/hosted/http";
import { hostedQueryKeys } from "@/src/hosted/queryKeys";
import type { HostedSession } from "@/src/hosted/sessionClient";
import {
    PersonalCompartmentId,
    PersonalCompartmentIdSchema,
} from "@/src/pairing/compartmentId";
import {
    type HostedPairingSnapshot,
    type HostedRollResult,
    type PersonalPairingResetAttempt,
    PersonalPairingResetError,
} from "@/src/pairing/reset";

interface HostedPersonalPairingState {
    /**
     * The acknowledged hosted pairing ID: reported by an `active` personal
     * conduit, valid, and only while pairing is ready. A `provisioning`
     * conduit's ID (for example right after a roll) is desired, not shareable.
     */
    hostedPersonalCompartmentId: PersonalCompartmentId | null;
    ready: boolean;
    preparing: boolean;
}

export function resolveHostedPersonalPairingState(input: {
    hasHostedSession: boolean;
    entitlementAllowed: boolean;
    stationPhase: HostedStationPhase;
    conduits: ConduitView[];
}): HostedPersonalPairingState {
    const activeShareableConduit =
        input.conduits.find(
            (conduit) =>
                conduit.traffic_scope === "personal" &&
                conduit.status === "active" &&
                conduit.personal_compartment_id,
        ) ??
        input.conduits.find(
            (conduit) =>
                conduit.status === "active" && conduit.personal_compartment_id,
        );

    const parsedId = PersonalCompartmentIdSchema.safeParse(
        activeShareableConduit?.personal_compartment_id?.trim(),
    );
    // A malformed ID is not shareable, so pairing is not ready (still preparing).
    const ready =
        input.hasHostedSession &&
        input.entitlementAllowed &&
        input.stationPhase === "active" &&
        parsedId.success;
    const preparing =
        input.hasHostedSession &&
        input.entitlementAllowed &&
        !ready &&
        (input.stationPhase === "none" ||
            input.stationPhase === "provisioning" ||
            input.stationPhase === "active");

    return {
        hostedPersonalCompartmentId: ready ? parsedId.data : null,
        ready,
        preparing,
    };
}

/**
 * Current hosted account and acknowledged pairing ID straight from the query
 * cache (session and conduits snapshot), with the same rules as the hosted
 * experience state. Reset polling reads this after each fetch instead of the
 * last render, which lags the cache by at least one notification tick.
 */
export function readHostedPairingSnapshot(
    queryClient: QueryClient,
    baseUrl: string,
): HostedPairingSnapshot {
    const normalizedBaseUrl = normalizeHostedBaseUrl(baseUrl, {
        trimWhitespace: true,
    });
    const session = queryClient.getQueryData<HostedSession | null>(
        hostedQueryKeys.session(normalizedBaseUrl),
    );
    if (!session) return { accountId: null, acknowledgedId: null };
    const snapshot = queryClient.getQueryData<ConduitsSnapshot | null>(
        hostedQueryKeys.conduits(normalizedBaseUrl, session.accountId),
    );
    const conduits = snapshot?.conduits ?? [];
    const { hostedPersonalCompartmentId } = resolveHostedPersonalPairingState({
        hasHostedSession: true,
        entitlementAllowed: isEntitlementAllowed(
            normalizeHostedEntitlementStatus(
                snapshot?.entitlement.status ?? "inactive",
            ),
        ),
        stationPhase: deriveHostedStationPhaseFromConduits(
            conduits.map((conduit) => conduit.status),
        ),
        conduits,
    });
    return {
        accountId: session.accountId,
        acknowledgedId: hostedPersonalCompartmentId,
    };
}

const PERSONAL_COMPARTMENT_ID_ROLL_PATH =
    "/v1/account/personal-compartment-id/roll";

/** `POST /v1/account/personal-compartment-id/roll` success (hosted-conduit `spec/protocol.md`). */
const RollPersonalCompartmentIdResponseSchema = z.object({
    personal_compartment_id: PersonalCompartmentIdSchema,
    // `not_applicable|queued|restarting|completed`; unknown values are tolerated.
    hosted_personal_station_restart: z.string().optional(),
    poll_after_seconds: z.number().int().nonnegative().optional(),
});

const RollPersonalCompartmentIdRateLimitSchema = HostedApiErrorSchema.extend({
    retry_after_seconds: z.number().int().nonnegative().optional(),
});

export class HostedPersonalCompartmentRollRateLimitedError extends HostedApiClientRequestError {
    readonly retryAfterSeconds: number | null;

    constructor(retryAfterSeconds: number | null) {
        super(
            "Hosted personal compartment ID was rolled too recently",
            429,
            "personal_compartment_id_rate_limited",
        );
        this.name = "HostedPersonalCompartmentRollRateLimitedError";
        this.retryAfterSeconds = retryAfterSeconds;
    }
}

/**
 * Rolls the account's personal compartment ID: the server generates the new
 * ID, updates every personal conduit (which goes `provisioning` until its
 * service restarts with it) and returns it. No `expected_personal_compartment_id`
 * is sent: whatever ID the account had stops working, and the device adopts
 * the returned one. The same `Idempotency-Key` replays the same result.
 * Request/response bodies are never logged (they carry private identity).
 */
export async function rollHostedPersonalCompartmentId(input: {
    baseUrl: string;
    accessToken: string;
    idempotencyKey: string;
    fetchImpl?: typeof fetch;
}): Promise<HostedRollResult> {
    const response = await fetchHostedResponse(
        input.fetchImpl ?? fetch,
        normalizeHostedBaseUrl(input.baseUrl) +
            PERSONAL_COMPARTMENT_ID_ROLL_PATH,
        {
            method: "POST",
            cache: "no-store",
            headers: {
                authorization: `Bearer ${input.accessToken}`,
                "content-type": "application/json",
                "Idempotency-Key": input.idempotencyKey,
            },
            body: "{}",
        },
        "hosted-api",
    );
    const body = await parseHostedResponseBody(response);
    if (response.status === 429) {
        const limited =
            RollPersonalCompartmentIdRateLimitSchema.safeParse(body);
        throw new HostedPersonalCompartmentRollRateLimitedError(
            limited.success ? (limited.data.retry_after_seconds ?? null) : null,
        );
    }
    if (!response.ok) {
        throw createHostedResponseError(
            body,
            response.status,
            (message, status, code) =>
                new HostedApiClientRequestError(message, status, code),
        );
    }
    const parsed = RollPersonalCompartmentIdResponseSchema.safeParse(body);
    if (!parsed.success) {
        // Zod errors could echo the identity; report shape only.
        throw new HostedApiClientRequestError(
            "Hosted personal compartment roll returned an invalid response",
            response.status,
        );
    }
    return {
        personalCompartmentId: parsed.data.personal_compartment_id,
        pollAfterSeconds: parsed.data.poll_after_seconds ?? null,
    };
}

/**
 * Pairing reset adapter: rolls with the current session, refreshing once on
 * a 401 (same recovery as `withHostedSessionRecovery`), and refuses to roll
 * for any account other than the one the reset started with. Failures map to
 * `PersonalPairingResetError` reasons for the confirm dialog.
 */
export async function rollHostedPersonalCompartmentIdForReset(input: {
    baseUrl: string;
    attempt: PersonalPairingResetAttempt;
    accountId: string;
    ensureSession: () => Promise<HostedSession>;
    refreshSession: () => Promise<HostedSession>;
    fetchImpl?: typeof fetch;
}): Promise<HostedRollResult> {
    if (!input.baseUrl) throw new PersonalPairingResetError("unavailable");
    const roll = async (session: HostedSession) => {
        if (session.accountId !== input.accountId)
            throw new PersonalPairingResetError("stale");
        return rollHostedPersonalCompartmentId({
            baseUrl: input.baseUrl,
            accessToken: session.accessToken,
            idempotencyKey: input.attempt.idempotencyKey,
            fetchImpl: input.fetchImpl,
        });
    };
    try {
        const session = await input.ensureSession();
        try {
            return await roll(session);
        } catch (error) {
            if (
                !(error instanceof HostedApiClientRequestError) ||
                error.status !== 401
            )
                throw error;
            return await roll(await input.refreshSession());
        }
    } catch (error) {
        if (error instanceof PersonalPairingResetError) throw error;
        if (error instanceof HostedPersonalCompartmentRollRateLimitedError)
            throw new PersonalPairingResetError(
                "rate-limited",
                error.retryAfterSeconds,
            );
        throw new PersonalPairingResetError("request-failed");
    }
}
