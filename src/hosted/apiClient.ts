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
// Owns authenticated hosted resource endpoints; auth and persistence live in sessionClient.
import { z } from "zod";

import {
    type TaggedResult,
    errResult,
    okResult,
} from "@/src/common/taggedResult";
import {
    AccountProfile,
    AccountProfileSchema,
    BillingPortalResponse,
    BillingPortalResponseSchema,
    ChangePersonalCompartmentIdResponseSchema,
    ConduitsSnapshot,
    ConduitsSnapshotSchema,
    CreateDesktopSignInCodeRequest,
    CreateDesktopSignInCodeRequestSchema,
    CreateDesktopSignInCodeResponseSchema,
    DesktopSignInCodeRateLimitResponseSchema,
    HostedApiErrorSchema,
    HostedCatalogPlatform,
    HostedPlanCatalogQuery,
    HostedPlanCatalogQuerySchema,
    HostedPlanCatalogResponse,
    HostedPlanCatalogResponseSchema,
    PersonalCompartmentIdRateLimitResponseSchema,
    RecentWindow,
    ReplacePersonalCompartmentIdRequestSchema,
    SetPersonalCompartmentIdConflictResponseSchema,
    SetPersonalCompartmentIdRequestSchema,
    SetPersonalCompartmentIdResponseSchema,
    StatsLiveResponse,
    StatsLiveResponseSchema,
    StatsRecentResponse,
    StatsRecentResponseSchema,
    StatsSessionRequest,
    StatsSessionRequestSchema,
    StatsSessionResponse,
    StatsSessionResponseSchema,
    StatsSummaryResponse,
    StatsSummaryResponseSchema,
    SummaryWindow,
    UpdateAccountProfileRequest,
    UpdateAccountProfileRequestSchema,
} from "@/src/hosted/contracts";
import {
    DesktopSignInCode,
    type DesktopSignInCodeError,
    DesktopSignInCodeRateLimitedError,
    DesktopSignInCodeRejectedError,
    DesktopSignInCodeUnauthorizedError,
    DesktopSignInCodeUnavailableError,
    type IssuedDesktopSignInCode,
} from "@/src/hosted/desktop/desktopSignInCode";
import {
    createHostedResponseError,
    fetchHostedResponse,
    normalizeHostedBaseUrl,
    parseHostedResponseBody,
    requestHostedJsonWithBearer,
} from "@/src/hosted/http";
import { PersonalCompartmentId } from "@/src/pairing/compartmentId";

const ACCOUNT_PATH = "/v1/account";
const BILLING_PORTAL_PATH = "/v1/account/billing-portal";
const ACCOUNT_PROFILE_PATH = "/v1/account/profile";
const PERSONAL_COMPARTMENT_ID_PATH = "/v1/account/personal-compartment-id";
const PERSONAL_COMPARTMENT_ID_ROLL_PATH =
    "/v1/account/personal-compartment-id/roll";
const PERSONAL_COMPARTMENT_ID_REPLACE_PATH =
    "/v1/account/personal-compartment-id/replace";
const DESKTOP_SIGN_IN_CODES_PATH = "/v1/account/desktop-sign-in-codes";
const CONDUITS_PATH = "/v1/conduits";
const PLAN_CATALOG_PATH = "/v1/hosted/plan-catalog";
const STATS_SESSION_PATH = "/v1/stats/session";
const STATS_SUMMARY_PATH = "/v1/stats/summary";
const STATS_RECENT_PATH = "/v1/stats/recent";
const STATS_LIVE_PATH = "/v1/stats/live";

export class HostedApiClientRequestError extends Error {
    readonly status: number;
    readonly code?: string;

    constructor(message: string, status: number, code?: string) {
        super(message);
        this.name = "HostedApiClientRequestError";
        this.status = status;
        this.code = code;
    }
}

/**
 * Deleting the account failed: no response (`network`: offline, aborted;
 * HCB may still have deleted it) or HCB answered with an unsuccessful
 * HTTP `status`. Carries no server message or body. Retryable.
 */
export class HostedAccountDeleteFailedError extends Error {
    readonly _tag = "HostedAccountDeleteFailedError" as const;

    constructor(
        readonly reason: "network" | "http",
        readonly status: number | null,
    ) {
        super(`Hosted account deletion failed: ${reason}`);
        this.name = "HostedAccountDeleteFailedError";
    }
}

export class HostedAccountProfileConflictError extends HostedApiClientRequestError {
    readonly currentProfile: AccountProfile;

    constructor(currentProfile: AccountProfile) {
        super(
            "Hosted account profile update conflicted",
            409,
            "profile.conflict",
        );
        this.name = "HostedAccountProfileConflictError";
        this.currentProfile = currentProfile;
    }
}

export class HostedPersonalCompartmentIdConflictError extends HostedApiClientRequestError {
    readonly currentPersonalCompartmentId: PersonalCompartmentId;

    constructor(currentPersonalCompartmentId: PersonalCompartmentId) {
        super(
            "Hosted personal compartment ID conflicted",
            409,
            "personal_compartment_id_conflict",
        );
        this.name = "HostedPersonalCompartmentIdConflictError";
        this.currentPersonalCompartmentId = currentPersonalCompartmentId;
    }
}

/** `429 personal_compartment_id_rate_limited`: roll and replace share one limit. */
export class HostedPersonalCompartmentIdRateLimitedError extends HostedApiClientRequestError {
    readonly retryAfterSeconds: number | null;

    constructor(retryAfterSeconds: number | null) {
        super(
            "Hosted personal compartment ID was changed too recently",
            429,
            "personal_compartment_id_rate_limited",
        );
        this.name = "HostedPersonalCompartmentIdRateLimitedError";
        this.retryAfterSeconds = retryAfterSeconds;
    }
}

/** `404`/`405` from replace: an HCB that predates the endpoint. */
export class HostedPersonalCompartmentIdReplaceUnsupportedError extends HostedApiClientRequestError {
    constructor(status: number) {
        super(
            "Hosted personal compartment ID replace is not supported",
            status,
        );
        this.name = "HostedPersonalCompartmentIdReplaceUnsupportedError";
    }
}

/** Roll/replace success: the account's new current ID. */
export interface HostedPersonalCompartmentIdChange {
    readonly personalCompartmentId: PersonalCompartmentId;
    readonly pollAfterSeconds: number | null;
}

interface HostedApiClientConfig {
    baseUrl: string;
    fetchImpl?: typeof fetch;
}

export function createHostedApiClient(config: HostedApiClientConfig) {
    const fetchImpl = config.fetchImpl ?? fetch;
    const baseUrl = normalizeHostedBaseUrl(config.baseUrl);

    async function getConduitsSnapshot(
        accessToken: string,
    ): Promise<ConduitsSnapshot> {
        const body = await requestWithBearer(
            fetchImpl,
            baseUrl + CONDUITS_PATH,
            accessToken,
        );
        return ConduitsSnapshotSchema.parse(body);
    }

    async function getAccountProfile(
        accessToken: string,
    ): Promise<AccountProfile> {
        const body = await requestWithBearer(
            fetchImpl,
            baseUrl + ACCOUNT_PROFILE_PATH,
            accessToken,
        );
        return parseAccountProfile(body);
    }

    async function updateAccountProfile(
        accessToken: string,
        request: UpdateAccountProfileRequest,
    ): Promise<AccountProfile> {
        const parsed = UpdateAccountProfileRequestSchema.parse(request);
        const response = await fetchHostedResponse(
            fetchImpl,
            baseUrl + ACCOUNT_PROFILE_PATH,
            {
                method: "PATCH",
                cache: "no-store",
                headers: {
                    authorization: `Bearer ${accessToken}`,
                    "content-type": "application/json",
                },
                body: JSON.stringify(parsed),
            },
            "hosted-api",
        );

        const body = await parseHostedResponseBody(response);
        if (response.status === 409) {
            const currentProfile = parseConflictProfile(body);
            if (currentProfile) {
                throw new HostedAccountProfileConflictError(currentProfile);
            }
        }

        if (!response.ok) {
            throw createHostedResponseError(
                body,
                response.status,
                createApiClientRequestError,
            );
        }

        return parseAccountProfile(body);
    }

    /**
     * `DELETE /v1/account` with the account's own token. Expected failures
     * are values (`HostedAccountDeleteFailedError`): no response at all
     * (offline, aborted) or an unsuccessful HTTP status. Nothing of the
     * response body is kept.
     */
    async function deleteAccount(
        accessToken: string,
    ): Promise<TaggedResult<void, HostedAccountDeleteFailedError>> {
        let response: Response;
        try {
            response = await fetchHostedResponse(
                fetchImpl,
                baseUrl + ACCOUNT_PATH,
                {
                    method: "DELETE",
                    cache: "no-store",
                    headers: { authorization: `Bearer ${accessToken}` },
                },
                "hosted-api",
            );
        } catch {
            return errResult(
                new HostedAccountDeleteFailedError("network", null),
            );
        }
        if (!response.ok) {
            return errResult(
                new HostedAccountDeleteFailedError("http", response.status),
            );
        }
        return okResult(undefined);
    }

    async function createBillingPortalSession(
        accessToken: string,
    ): Promise<BillingPortalResponse> {
        const body = await requestWithBearer(
            fetchImpl,
            baseUrl + BILLING_PORTAL_PATH,
            accessToken,
            {
                method: "POST",
            },
        );
        return BillingPortalResponseSchema.parse(body);
    }

    async function setPersonalCompartmentId(
        accessToken: string,
        personalCompartmentId: PersonalCompartmentId,
    ): Promise<PersonalCompartmentId> {
        const parsedRequest = SetPersonalCompartmentIdRequestSchema.parse({
            personal_compartment_id: personalCompartmentId,
        });
        const response = await fetchHostedResponse(
            fetchImpl,
            baseUrl + PERSONAL_COMPARTMENT_ID_PATH,
            {
                method: "POST",
                cache: "no-store",
                headers: {
                    authorization: `Bearer ${accessToken}`,
                    "content-type": "application/json",
                },
                body: JSON.stringify(parsedRequest),
            },
            "hosted-api",
        );

        const body = await parseHostedResponseBody(response);
        if (response.status === 409) {
            const conflict =
                SetPersonalCompartmentIdConflictResponseSchema.safeParse(body);
            if (conflict.success) {
                throw new HostedPersonalCompartmentIdConflictError(
                    conflict.data.current_personal_compartment_id,
                );
            }
        }

        if (!response.ok) {
            throw createHostedResponseError(
                body,
                response.status,
                createApiClientRequestError,
            );
        }

        const parsedResponse =
            SetPersonalCompartmentIdResponseSchema.parse(body);
        return parsedResponse.personal_compartment_id;
    }

    async function getPlanCatalog(
        accessToken: string,
        query: HostedPlanCatalogQuery,
    ): Promise<HostedPlanCatalogResponse> {
        const parsedQuery = HostedPlanCatalogQuerySchema.parse(query);
        const body = await requestWithBearer(
            fetchImpl,
            `${baseUrl}${PLAN_CATALOG_PATH}?${buildPlanCatalogQuery(parsedQuery)}`,
            accessToken,
        );
        return HostedPlanCatalogResponseSchema.parse(body);
    }

    async function createStatsSession(
        accessToken: string,
        request?: StatsSessionRequest,
    ): Promise<StatsSessionResponse> {
        const parsed = StatsSessionRequestSchema.parse(request ?? {});
        const body = await requestWithBearer(
            fetchImpl,
            `${baseUrl}${STATS_SESSION_PATH}`,
            accessToken,
            {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                },
                body: JSON.stringify(parsed),
            },
        );
        return StatsSessionResponseSchema.parse(body);
    }

    async function getSummary(
        statsToken: string,
        window: SummaryWindow,
        proxyId: string,
    ): Promise<StatsSummaryResponse> {
        const query = `window=${window}&proxy_id=${encodeURIComponent(proxyId)}`;
        const body = await requestWithBearer(
            fetchImpl,
            `${baseUrl}${STATS_SUMMARY_PATH}?${query}`,
            statsToken,
        );
        return StatsSummaryResponseSchema.parse(body);
    }

    async function getRecent(
        statsToken: string,
        window: RecentWindow = "5m",
        proxyId: string,
    ): Promise<StatsRecentResponse> {
        const query = `window=${window}&proxy_id=${encodeURIComponent(proxyId)}`;
        const body = await requestWithBearer(
            fetchImpl,
            `${baseUrl}${STATS_RECENT_PATH}?${query}`,
            statsToken,
        );
        return StatsRecentResponseSchema.parse(body);
    }

    async function getLive(
        statsToken: string,
        proxyId: string,
    ): Promise<StatsLiveResponse> {
        const query = `proxy_id=${encodeURIComponent(proxyId)}`;
        const body = await requestWithBearer(
            fetchImpl,
            `${baseUrl}${STATS_LIVE_PATH}?${query}`,
            statsToken,
        );
        return StatsLiveResponseSchema.parse(body);
    }

    return {
        getConduitsSnapshot,
        getAccountProfile,
        updateAccountProfile,
        deleteAccount,
        createBillingPortalSession,
        setPersonalCompartmentId,
        getPlanCatalog,
        createStatsSession,
        getSummary,
        getRecent,
        getLive,
    };
}

async function parsePersonalCompartmentIdChange(
    response: Response,
    operation: "roll" | "replace",
): Promise<HostedPersonalCompartmentIdChange> {
    const body = await parseHostedResponseBody(response);
    if (response.status === 429) {
        const limited =
            PersonalCompartmentIdRateLimitResponseSchema.safeParse(body);
        throw new HostedPersonalCompartmentIdRateLimitedError(
            limited.success ? (limited.data.retry_after_seconds ?? null) : null,
        );
    }
    if (response.status === 409) {
        const conflict =
            SetPersonalCompartmentIdConflictResponseSchema.safeParse(body);
        if (conflict.success) {
            throw new HostedPersonalCompartmentIdConflictError(
                conflict.data.current_personal_compartment_id,
            );
        }
    }
    if (!response.ok) {
        throw createHostedResponseError(
            body,
            response.status,
            createApiClientRequestError,
        );
    }
    const parsed = ChangePersonalCompartmentIdResponseSchema.safeParse(body);
    if (!parsed.success) {
        // Zod errors could echo the identity; report shape only.
        throw new HostedApiClientRequestError(
            `Hosted personal compartment ${operation} returned an invalid response`,
            response.status,
        );
    }
    return {
        personalCompartmentId: parsed.data.personal_compartment_id,
        pollAfterSeconds: parsed.data.poll_after_seconds ?? null,
    };
}

/**
 * Personal compartment ID change endpoints (roll, replace). Separate from
 * `createHostedApiClient` so existing client fakes stay complete; both share
 * the `429` limit and the change response shape.
 */
export function createHostedPersonalCompartmentIdClient(
    config: HostedApiClientConfig,
) {
    const fetchImpl = config.fetchImpl ?? fetch;
    const baseUrl = normalizeHostedBaseUrl(config.baseUrl);

    /**
     * Rolls the account's ID server-side (no expected ID: whatever the
     * account held stops working). The same `Idempotency-Key` replays the
     * same result. Bodies are never logged (they carry private identity).
     */
    async function rollPersonalCompartmentId(
        accessToken: string,
        idempotencyKey: string,
    ): Promise<HostedPersonalCompartmentIdChange> {
        const response = await fetchHostedResponse(
            fetchImpl,
            baseUrl + PERSONAL_COMPARTMENT_ID_ROLL_PATH,
            {
                method: "POST",
                cache: "no-store",
                headers: {
                    authorization: `Bearer ${accessToken}`,
                    "content-type": "application/json",
                    "Idempotency-Key": idempotencyKey,
                },
                body: "{}",
            },
            "hosted-api",
        );
        return parsePersonalCompartmentIdChange(response, "roll");
    }

    /**
     * Makes `personalCompartmentId` the account's ID while the account still
     * holds `expectedPersonalCompartmentId` (compare-and-swap). `409` with the
     * current ID → `HostedPersonalCompartmentIdConflictError`; `409` without
     * one (the account has none) → `HostedApiClientRequestError` with code
     * `personal_compartment_id_conflict`; `404`/`405` →
     * `HostedPersonalCompartmentIdReplaceUnsupportedError`; `429` →
     * `HostedPersonalCompartmentIdRateLimitedError`.
     */
    async function replacePersonalCompartmentId(
        accessToken: string,
        input: {
            personalCompartmentId: PersonalCompartmentId;
            expectedPersonalCompartmentId: PersonalCompartmentId;
            idempotencyKey: string;
        },
    ): Promise<HostedPersonalCompartmentIdChange> {
        const parsedRequest = ReplacePersonalCompartmentIdRequestSchema.parse({
            personal_compartment_id: input.personalCompartmentId,
            expected_personal_compartment_id:
                input.expectedPersonalCompartmentId,
        });
        const response = await fetchHostedResponse(
            fetchImpl,
            baseUrl + PERSONAL_COMPARTMENT_ID_REPLACE_PATH,
            {
                method: "POST",
                cache: "no-store",
                headers: {
                    authorization: `Bearer ${accessToken}`,
                    "content-type": "application/json",
                    "Idempotency-Key": input.idempotencyKey,
                },
                body: JSON.stringify(parsedRequest),
            },
            "hosted-api",
        );
        if (response.status === 404 || response.status === 405) {
            throw new HostedPersonalCompartmentIdReplaceUnsupportedError(
                response.status,
            );
        }
        return parsePersonalCompartmentIdChange(response, "replace");
    }

    return { rollPersonalCompartmentId, replacePersonalCompartmentId };
}

export type HostedPersonalCompartmentIdClient = ReturnType<
    typeof createHostedPersonalCompartmentIdClient
>;

/**
 * Desktop sign-in code endpoint (W1). Separate from
 * `createHostedApiClient` so existing client fakes stay complete. Expected
 * failures are values; request/response bodies are never logged or echoed.
 */
export function createHostedDesktopSignInCodeClient(
    config: HostedApiClientConfig,
) {
    const fetchImpl = config.fetchImpl ?? fetch;
    const baseUrl = normalizeHostedBaseUrl(config.baseUrl);

    /**
     * Creates a one-time desktop sign-in code with the web app's own bearer
     * (`201`). `401` → `DesktopSignInCodeUnauthorizedError` (refresh once,
     * retry once), `429` → `DesktopSignInCodeRateLimitedError`.
     */
    async function createDesktopSignInCode(
        accessToken: string,
        request: CreateDesktopSignInCodeRequest,
    ): Promise<TaggedResult<IssuedDesktopSignInCode, DesktopSignInCodeError>> {
        const parsedRequest =
            CreateDesktopSignInCodeRequestSchema.parse(request);
        let response: Response;
        let body: unknown;
        try {
            response = await fetchHostedResponse(
                fetchImpl,
                baseUrl + DESKTOP_SIGN_IN_CODES_PATH,
                {
                    method: "POST",
                    cache: "no-store",
                    headers: {
                        authorization: `Bearer ${accessToken}`,
                        "content-type": "application/json",
                    },
                    body: JSON.stringify(parsedRequest),
                },
                "hosted-api",
            );
            body = await parseHostedResponseBody(response);
        } catch (cause) {
            return errResult(
                new DesktopSignInCodeUnavailableError("network", null, cause),
            );
        }
        if (response.status === 429) {
            const limited =
                DesktopSignInCodeRateLimitResponseSchema.safeParse(body);
            return errResult(
                new DesktopSignInCodeRateLimitedError(
                    limited.success
                        ? (limited.data.retry_after_seconds ?? null)
                        : null,
                ),
            );
        }
        if (response.status === 401) {
            return errResult(new DesktopSignInCodeUnauthorizedError());
        }
        if (response.status >= 500) {
            return errResult(
                new DesktopSignInCodeUnavailableError(
                    "server",
                    response.status,
                ),
            );
        }
        if (!response.ok) {
            const apiError = HostedApiErrorSchema.safeParse(body);
            return errResult(
                new DesktopSignInCodeRejectedError(
                    response.status,
                    apiError.success ? apiError.data.error.code : null,
                ),
            );
        }
        const parsed = CreateDesktopSignInCodeResponseSchema.safeParse(body);
        const code = parsed.success
            ? DesktopSignInCode.parseDesktopSignInCode(parsed.data.code)
            : null;
        if (!parsed.success || !code) {
            // Shape only: a Zod error could echo the code.
            return errResult(
                new DesktopSignInCodeUnavailableError(
                    "invalid_response",
                    response.status,
                ),
            );
        }
        return okResult({
            code,
            expiresInSeconds: parsed.data.expires_in_seconds,
        });
    }

    return { createDesktopSignInCode };
}

export type HostedDesktopSignInCodeClient = ReturnType<
    typeof createHostedDesktopSignInCodeClient
>;

function parseConflictProfile(body: unknown): AccountProfile | null {
    const direct = AccountProfileSchema.safeParse(body);
    if (direct.success) {
        return direct.data;
    }

    const wrapped = z
        .object({
            account: AccountProfileSchema.optional(),
            current_profile: AccountProfileSchema.optional(),
        })
        .safeParse(body);
    if (!wrapped.success) {
        return null;
    }

    return wrapped.data.current_profile ?? wrapped.data.account ?? null;
}

function parseAccountProfile(body: unknown): AccountProfile {
    const direct = AccountProfileSchema.safeParse(body);
    if (direct.success) {
        return direct.data;
    }

    const wrapped = z
        .object({
            account: AccountProfileSchema,
        })
        .safeParse(body);
    if (wrapped.success) {
        return wrapped.data.account;
    }

    return AccountProfileSchema.parse(body);
}

async function requestWithBearer(
    fetchImpl: typeof fetch,
    url: string,
    bearerToken: string,
    init?: RequestInit,
): Promise<unknown> {
    return requestHostedJsonWithBearer(fetchImpl, url, bearerToken, {
        init,
        telemetryClient: "hosted-api",
        createRequestError: createApiClientRequestError,
    });
}

function createApiClientRequestError(
    message: string,
    status: number,
    code?: string,
): HostedApiClientRequestError {
    return new HostedApiClientRequestError(message, status, code);
}

function buildPlanCatalogQuery(query: HostedPlanCatalogQuery): string {
    const params = new URLSearchParams();
    params.set("platform", toCatalogPlatformQueryValue(query.platform));
    params.set("locale", query.locale);
    params.set("appVersion", query.appVersion);
    if (query.buildNumber) {
        params.set("buildNumber", query.buildNumber);
    }
    if (query.country) {
        params.set("country", query.country);
    }
    return params.toString();
}

function toCatalogPlatformQueryValue(platform: HostedCatalogPlatform): string {
    return platform;
}
