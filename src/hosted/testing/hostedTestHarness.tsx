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
// Test-only harness: the real HostedExperienceProvider, RevenueCatProvider,
// hosted session/API clients and React Query, with faithful in-memory
// fakes at the external edges (HCB over fetch, the RevenueCat SDK, the
// auth SDK). All values are synthetic. Imported only by tests.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { ToastProvider } from "@/src/components/ui/Toast";
import { createHostedApiClient } from "@/src/hosted/apiClient";
import {
    type HostedAuthProviderHintStorage,
    clearHostedLastAuthProvider,
    loadHostedLastAuthProvider,
    persistHostedLastAuthProvider,
} from "@/src/hosted/auth/persistence";
import type {
    HostedAuthService,
    HostedAuthSignInCompletion,
    HostedAuthSignInProvenance,
    HostedAuthSignInResult,
} from "@/src/hosted/auth/types";
import type { OAuthProvider } from "@/src/hosted/contracts";
import {
    type HostedExperienceContextValue,
    HostedExperienceProvider,
    useHostedExperienceContext,
} from "@/src/hosted/experience/context";
import type {
    HostedAccountOperation,
    HostedAccountOperationName,
} from "@/src/hosted/experience/hostedAccountOperation";
import type { RevenueCatClient } from "@/src/hosted/revenuecatClient";
import { RevenueCatProvider } from "@/src/hosted/revenuecatContext";
import type {
    HostedCustomerInfo,
    HostedRevenueCatOfferings,
    HostedRevenueCatPackage,
} from "@/src/hosted/revenuecatTypes";
import {
    type HostedSession,
    clearHostedSession,
    createHostedSessionClient,
    loadHostedSession,
    persistHostedSession,
} from "@/src/hosted/sessionClient";
import { hostedAccountOperationForTests } from "@/src/hosted/testing/hostedAccountOperationForTests";

/** The synthetic HCB origin every harness client talks to. */
export const SYNTHETIC_HCB_BASE_URL = "https://hcb.example.test";

/** A promise the test resolves (or rejects) when it chooses. */
export interface Deferred<T> {
    readonly promise: Promise<T>;
    resolve(value: T): void;
    reject(error: unknown): void;
}

/** Creates a `Deferred`. */
export function createDeferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
    });
    return { promise, resolve, reject };
}

/** One request the fake HCB received; the bearer is reduced to its account. */
export interface FakeHcbRequest {
    readonly method: string;
    readonly path: string;
    readonly accountId: string | null;
    readonly body: unknown;
}

type FakeHcbRoute = `${"GET" | "POST" | "DELETE" | "PATCH"} ${string}`;

/**
 * In-memory HCB behind a `fetch` implementation: sessions per account,
 * entitlements, profile, account deletion, billing portal and desktop
 * sign-in codes. `hold(route)` defers the next matching request until the
 * test releases it. Requests to any other origin fail the test.
 */
export class FakeHcb {
    readonly requests: FakeHcbRequest[] = [];
    readonly deletedAccounts: string[] = [];
    /** Desktop sign-in codes issued, with the account they were minted for. */
    readonly desktopCodes: { accountId: string; code: string }[] = [];
    readonly entitlements = new Map<
        string,
        { status: string; expires_at?: string }
    >();
    private readonly tokens = new Map<string, string>();
    private readonly refreshTokens = new Map<string, string>();
    private readonly holds = new Map<FakeHcbRoute, Deferred<void>>();
    private readonly networkFailures = new Map<FakeHcbRoute, string>();
    private readonly responders = new Map<
        FakeHcbRoute,
        (request: FakeHcbRequest) => { status: number; body: unknown } | null
    >();
    private issued = 0;

    /**
     * A session for `accountId` whose tokens this HCB accepts;
     * `accessExpiresInMs` below 15 s makes the app refresh it first.
     */
    issueSession(
        accountId: string,
        { accessExpiresInMs = 3_600_000 }: { accessExpiresInMs?: number } = {},
    ): HostedSession {
        this.issued += 1;
        const accessToken = `synthetic-access-${this.issued}`;
        const refreshToken = `synthetic-refresh-${this.issued}`;
        this.tokens.set(accessToken, accountId);
        this.refreshTokens.set(refreshToken, accountId);
        return {
            accountId,
            accessToken,
            accessTokenExpiresAtMs: Date.now() + accessExpiresInMs,
            refreshToken,
            refreshTokenExpiresAtMs: Date.now() + 86_400_000,
            personalPairingWrapperBaseUrl: null,
            accountProfile: null,
        };
    }

    /** The next request for `route` waits until the returned deferred resolves. */
    hold(route: FakeHcbRoute): Deferred<void> {
        const held = createDeferred<void>();
        this.holds.set(route, held);
        return held;
    }

    /** The next request for `route` fails before any response (offline), with `message`. */
    failNetworkNext(
        route: FakeHcbRoute,
        message = "Synthetic network failure",
    ): void {
        this.networkFailures.set(route, message);
    }

    /** Overrides the response for `route` while `respond` returns non-null. */
    respond(
        route: FakeHcbRoute,
        respond: (
            request: FakeHcbRequest,
        ) => { status: number; body: unknown } | null,
    ): void {
        this.responders.set(route, respond);
    }

    /** Requests (method + path) for `route`. */
    requestsFor(route: FakeHcbRoute): FakeHcbRequest[] {
        return this.requests.filter(
            (request) => `${request.method} ${request.path}` === route,
        );
    }

    readonly fetch = async (
        input: string | URL | Request,
        init?: RequestInit,
    ): Promise<Response> => {
        const url = new URL(
            typeof input === "string"
                ? input
                : input instanceof URL
                  ? input.href
                  : input.url,
        );
        if (url.origin !== SYNTHETIC_HCB_BASE_URL) {
            throw new Error("Unexpected network in a synthetic hosted test");
        }
        const method = (init?.method ?? "GET").toUpperCase();
        const headers = new Headers(init?.headers);
        const bearer = headers.get("authorization")?.replace(/^Bearer /, "");
        const request: FakeHcbRequest = {
            method,
            path: url.pathname,
            accountId: bearer ? (this.tokens.get(bearer) ?? null) : null,
            body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        };
        this.requests.push(request);
        const route: FakeHcbRoute = `${method as "GET"} ${url.pathname}`;
        const held = this.holds.get(route);
        if (held) {
            this.holds.delete(route);
            await held.promise;
        }
        const networkFailure = this.networkFailures.get(route);
        if (networkFailure !== undefined) {
            this.networkFailures.delete(route);
            throw new TypeError(networkFailure);
        }
        const custom = this.responders.get(route)?.(request);
        const { status, body } = custom ?? this.handle(route, request);
        return new Response(body === null ? null : JSON.stringify(body), {
            status,
            headers: { "content-type": "application/json" },
        });
    };

    private handle(
        route: FakeHcbRoute,
        request: FakeHcbRequest,
    ): { status: number; body: unknown } {
        if (route === "POST /auth/oauth/login") {
            const accountId = String(
                (request.body as { broker_token?: string }).broker_token,
            ).replace(/^broker:/, "");
            const session = this.issueSession(accountId);
            return {
                status: 200,
                body: {
                    account_id: accountId,
                    access_token: session.accessToken,
                    access_token_expires_in_seconds: 3600,
                    refresh_token: session.refreshToken,
                    refresh_token_expires_in_seconds: 86400,
                },
            };
        }
        if (route === "POST /auth/refresh") {
            const accountId = this.refreshTokens.get(
                String(
                    (request.body as { refresh_token?: string }).refresh_token,
                ),
            );
            if (!accountId) {
                return {
                    status: 401,
                    body: {
                        error: { code: "auth.unauthorized", message: "no" },
                    },
                };
            }
            const rotated = this.issueSession(accountId);
            return {
                status: 200,
                body: {
                    access_token: rotated.accessToken,
                    access_token_expires_in_seconds: 3600,
                    refresh_token: rotated.refreshToken,
                    refresh_token_expires_in_seconds: 86400,
                },
            };
        }
        if (!request.accountId) {
            return {
                status: 401,
                body: { error: { code: "auth.unauthorized", message: "no" } },
            };
        }
        switch (route) {
            case "GET /v1/conduits":
                return {
                    status: 200,
                    body: {
                        entitlement: this.entitlements.get(
                            request.accountId,
                        ) ?? { status: "inactive" },
                        conduits: [],
                    },
                };
            case "GET /v1/hosted/plan-catalog":
                return { status: 200, body: SYNTHETIC_PLAN_CATALOG };
            case "GET /v1/account/profile":
                return {
                    status: 200,
                    body: {
                        alias: "Synthetic station",
                        alias_is_default: false,
                        profile_version: 1,
                    },
                };
            case "DELETE /v1/account":
                this.deletedAccounts.push(request.accountId);
                return { status: 204, body: null };
            case "POST /v1/account/billing-portal":
                return {
                    status: 200,
                    body: {
                        url: `https://billing.example.test/portal/${encodeURIComponent(
                            request.accountId,
                        )}`,
                    },
                };
            case "POST /v1/account/desktop-sign-in-codes": {
                const code = `SyntheticDesktopCode_${this.requests.length}_abcdefghijklmnopqrstuv`;
                this.desktopCodes.push({ accountId: request.accountId, code });
                return {
                    status: 201,
                    body: { code, expires_in_seconds: 60 },
                };
            }
            default:
                return {
                    status: 404,
                    body: { error: { code: "not_found", message: "none" } },
                };
        }
    }
}

/** One synthetic monthly plan, mapped to `SYNTHETIC_PLAN_PACKAGE`. */
const SYNTHETIC_PLAN_CATALOG = {
    catalogVersion: "synthetic-catalog-1",
    generatedAt: "2026-01-01T00:00:00.000Z",
    currencyDisplayMode: "revenuecat_price_string",
    fallbackPolicy: { unmappedRevenueCatPackage: "error" },
    plans: [
        {
            id: "synthetic-monthly",
            status: "active",
            sortOrder: 1,
            mapping: {
                revenueCat: { packageIds: ["synthetic-monthly-package"] },
            },
            display: {
                title: "Synthetic monthly",
                subtitle: null,
                badge: null,
                featureBullets: ["Synthetic Cloud station"],
                marketingCopy: null,
            },
            billing: { cadence: "monthly" },
        },
    ],
};

/** Customer info with an active, renewing synthetic entitlement. */
export const SYNTHETIC_ACTIVE_CUSTOMER_INFO: HostedCustomerInfo = {
    entitlements: {
        all: {},
        active: {
            synthetic_cloud: {
                identifier: "synthetic_cloud",
                isActive: true,
                willRenew: true,
                productIdentifier: "synthetic.monthly.product",
                expirationDate: null,
                expirationDateMillis: null,
                billingIssueDetectedAtMillis: null,
            },
        },
    },
    subscriptionsByProductIdentifier: {},
    managementUrl: null,
};

/** The RevenueCat package of the synthetic plan. */
export const SYNTHETIC_PLAN_PACKAGE: HostedRevenueCatPackage = {
    identifier: "synthetic-monthly-package",
    product: {
        identifier: "synthetic.monthly.product",
        title: "Synthetic monthly",
        priceString: "$1.00",
    },
    target: {},
};

const EMPTY_CUSTOMER_INFO: HostedCustomerInfo = {
    entitlements: { all: {}, active: {} },
    subscriptionsByProductIdentifier: {},
    managementUrl: null,
};

/**
 * In-memory RevenueCat SDK: the logged-in app user, offerings, and recorded
 * purchases/restores attributed to the user logged in at the time.
 * `holdNext(...)` defers the next call of that method.
 */
export class InMemoryRevenueCatClient implements RevenueCatClient {
    appUserId: string | null = null;
    readonly purchases: { appUserId: string | null; packageId: string }[] = [];
    readonly restores: (string | null)[] = [];
    readonly logIns: string[] = [];
    /** What a restore finds (none by default). */
    restoredCustomerInfo: HostedCustomerInfo = EMPTY_CUSTOMER_INFO;
    offerings: HostedRevenueCatOfferings = {
        current: {
            identifier: "synthetic-offering",
            availablePackages: [SYNTHETIC_PLAN_PACKAGE],
        },
    };
    private readonly holds = new Map<string, Deferred<void>>();
    private readonly listeners = new Set<(info: HostedCustomerInfo) => void>();

    /** The next call of `method` waits until the returned deferred resolves. */
    holdNext(
        method:
            | "getCustomerInfo"
            | "logIn"
            | "purchasePackage"
            | "restorePurchases",
    ): Deferred<void> {
        const held = createDeferred<void>();
        this.holds.set(method, held);
        return held;
    }

    private readonly failures = new Map<string, Error>();

    /** The next call of `method` rejects with `error` (after any hold). */
    failNext(
        method: "getCustomerInfo" | "purchasePackage" | "restorePurchases",
        error: Error,
    ): void {
        this.failures.set(method, error);
    }

    private async waitFor(method: string): Promise<void> {
        const held = this.holds.get(method);
        if (held) {
            this.holds.delete(method);
            await held.promise;
        }
        const failure = this.failures.get(method);
        if (failure) {
            this.failures.delete(method);
            throw failure;
        }
    }

    configure(): void {}

    /** Like the SDK: the app user switches when the login completes. */
    async logIn(accountId: string): Promise<HostedCustomerInfo> {
        this.logIns.push(accountId);
        await this.waitFor("logIn");
        this.appUserId = accountId;
        return EMPTY_CUSTOMER_INFO;
    }

    async getCustomerInfo(): Promise<HostedCustomerInfo> {
        await this.waitFor("getCustomerInfo");
        return EMPTY_CUSTOMER_INFO;
    }

    async getOfferings(): Promise<HostedRevenueCatOfferings> {
        return this.offerings;
    }

    addCustomerInfoListener(
        listener: (info: HostedCustomerInfo) => void,
    ): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    async restorePurchases() {
        this.restores.push(this.appUserId);
        await this.waitFor("restorePurchases");
        return { customerInfo: this.restoredCustomerInfo };
    }

    async purchasePackage(aPackage: HostedRevenueCatPackage) {
        const buyer = this.appUserId;
        await this.waitFor("purchasePackage");
        this.purchases.push({
            appUserId: buyer,
            packageId: aPackage.identifier,
        });
        return {
            customerInfo: EMPTY_CUSTOMER_INFO,
            productIdentifier: aPackage.product.identifier,
        };
    }
}

/** Auth SDK stand-in: each sign-in returns a broker token for `nextAccountId`. */
export class ScriptedHostedAuthService implements HostedAuthService {
    nextAccountId = "acct_synthetic_unset";
    /**
     * How the next provider sign-ins complete: `interactive` (the
     * provider's own flow ran and created the session) by default;
     * `reused_session` scripts the web SDK handing back a session it
     * already held (for example after its sign-out failed).
     */
    nextSignInProvenance: HostedAuthSignInProvenance = "interactive";
    readonly signOuts: { stayOnPage: boolean }[] = [];
    readonly readiness = { status: "ready" as const };

    async signIn(): Promise<HostedAuthSignInCompletion> {
        return {
            ...this.brokerResult(),
            provenance: this.nextSignInProvenance,
        };
    }

    /** E2E email code: the start step sends nothing anywhere. */
    async startEmailCodeSignIn(): Promise<void> {}

    /** The code verification creates and activates a new session. */
    async completeEmailCodeSignIn(): Promise<HostedAuthSignInCompletion> {
        return { ...this.brokerResult(), provenance: "interactive" };
    }

    /** E2E ticket sign-in creates and activates a new session. */
    async signInWithTicket(): Promise<HostedAuthSignInCompletion> {
        return { ...this.brokerResult(), provenance: "interactive" };
    }

    async restoreSignIn(): Promise<HostedAuthSignInResult | null> {
        return null;
    }

    async signOut(options?: { stayOnPage?: boolean }): Promise<void> {
        this.signOuts.push({ stayOnPage: options?.stayOnPage ?? false });
    }

    private brokerResult(): HostedAuthSignInResult {
        return {
            provider: "google",
            tokenType: "clerk_broker_jwt",
            brokerToken: `broker:${this.nextAccountId}`,
            platform: "web",
            clientVersion: "synthetic",
        };
    }
}

/** A storage write the hosted experience makes (session or provider hint). */
export type HostedStorageWrite =
    | "session.persist"
    | "session.clear"
    | "hint.persist"
    | "hint.clear";

/**
 * The app's real storage (the session client's and the provider hint's,
 * over the test secure store) with barriers: `holdNext(write)` lets the
 * next such write start (it is sent) but not finish until released;
 * `failNext(write)` makes it fail instead of writing. `sent` lists every
 * write in the order it was sent, so a refused (never sent) write shows.
 */
export class HeldHostedStorage {
    readonly sent: HostedStorageWrite[] = [];
    private readonly holds = new Map<HostedStorageWrite, Deferred<void>>();
    private readonly failures = new Map<HostedStorageWrite, Error>();

    /** The next `write` is sent, then waits until the deferred resolves. */
    holdNext(write: HostedStorageWrite): Deferred<void> {
        const held = createDeferred<void>();
        this.holds.set(write, held);
        return held;
    }

    /** The next `write` is sent and fails with `error`, writing nothing. */
    failNext(write: HostedStorageWrite, error: Error): void {
        this.failures.set(write, error);
    }

    async run(write: HostedStorageWrite, work: () => Promise<void>) {
        this.sent.push(write);
        const held = this.holds.get(write);
        if (held) {
            this.holds.delete(write);
            await held.promise;
        }
        const failure = this.failures.get(write);
        if (failure) {
            this.failures.delete(write);
            throw failure;
        }
        await work();
    }

    /** The provider hint storage over this storage. */
    hintStorage(): HostedAuthProviderHintStorage {
        return {
            load: loadHostedLastAuthProvider,
            persist: (baseUrl, provider) =>
                this.run("hint.persist", () =>
                    persistHostedLastAuthProvider(baseUrl, provider),
                ),
            clear: () => this.run("hint.clear", clearHostedLastAuthProvider),
        };
    }
}

/** Everything a harness test drives or inspects. */
export interface HostedTestHarness {
    readonly hcb: FakeHcb;
    readonly revenueCat: InMemoryRevenueCatClient;
    readonly auth: ScriptedHostedAuthService;
    readonly queryClient: QueryClient;
    readonly storage: HeldHostedStorage;
    /** The session as stored now (what a reload would restore). */
    storedSession(): Promise<HostedSession | null>;
    /** The provider hint as stored now. */
    storedAuthProviderHint(): Promise<OAuthProvider | null>;
    /** The live hosted experience (actions and state) of the mounted tree. */
    hosted(): HostedExperienceContextValue;
    /**
     * An operation for the current logical session, as a screen captures
     * it; current while `ownerAlive()` holds and the session is unchanged.
     */
    operation(
        name: HostedAccountOperationName,
        ownerAlive?: () => boolean,
    ): HostedAccountOperation;
}

/**
 * Creates a harness and points the app's runtime config and global `fetch`
 * at the fake HCB (pages create their own API clients from config). Call
 * `restore()` after the test.
 */
export function createHostedTestHarness(): HostedTestHarness & {
    readonly Providers: (props: React.PropsWithChildren) => React.JSX.Element;
    seedSignedIn(
        accountId: string,
        options?: { accessExpiresInMs?: number },
    ): Promise<HostedSession>;
    /** Restores fetch/env and clears the stored synthetic session. */
    restore(): Promise<void>;
} {
    const hcb = new FakeHcb();
    const revenueCat = new InMemoryRevenueCatClient();
    const auth = new ScriptedHostedAuthService();
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, gcTime: Infinity },
            mutations: { retry: false, gcTime: Infinity },
        },
    });
    const previousFetch = globalThis.fetch;
    const previousBaseUrl = process.env.EXPO_PUBLIC_HOSTED_BASE_URL;
    const previousRevenueCatKey =
        process.env.EXPO_PUBLIC_REVENUECAT_WEB_PUBLIC_KEY;
    globalThis.fetch = hcb.fetch;
    process.env.EXPO_PUBLIC_HOSTED_BASE_URL = SYNTHETIC_HCB_BASE_URL;
    process.env.EXPO_PUBLIC_REVENUECAT_WEB_PUBLIC_KEY = "rcb_synthetic_key";
    const storage = new HeldHostedStorage();
    const realSessionClient = createHostedSessionClient({
        baseUrl: SYNTHETIC_HCB_BASE_URL,
        fetchImpl: hcb.fetch,
    });
    const sessionClient: typeof realSessionClient = {
        ...realSessionClient,
        persistHostedSession: (session) =>
            storage.run("session.persist", () =>
                realSessionClient.persistHostedSession(session),
            ),
        clearHostedSession: () =>
            storage.run("session.clear", () =>
                realSessionClient.clearHostedSession(),
            ),
    };
    const hintStorage = storage.hintStorage();
    const apiClient = createHostedApiClient({
        baseUrl: SYNTHETIC_HCB_BASE_URL,
        fetchImpl: hcb.fetch,
    });
    let current: HostedExperienceContextValue | null = null;
    function Capture() {
        current = useHostedExperienceContext();
        return null;
    }
    function Providers(props: React.PropsWithChildren) {
        return (
            <QueryClientProvider client={queryClient}>
                <RevenueCatProvider client={revenueCat}>
                    <HostedExperienceProvider
                        baseUrl={SYNTHETIC_HCB_BASE_URL}
                        revenueCatPublicKeys={{ web: "rcb_synthetic_key" }}
                        authService={auth}
                        authProviderHintStorage={hintStorage}
                        sessionClient={sessionClient}
                        apiClient={apiClient}
                    >
                        <Capture />
                        <ToastProvider>
                            <ModalProvider>
                                {props.children}
                                <ModalHost />
                            </ModalProvider>
                        </ToastProvider>
                    </HostedExperienceProvider>
                </RevenueCatProvider>
            </QueryClientProvider>
        );
    }
    return {
        hcb,
        revenueCat,
        auth,
        queryClient,
        storage,
        storedSession: () => loadHostedSession(SYNTHETIC_HCB_BASE_URL),
        storedAuthProviderHint: () =>
            loadHostedLastAuthProvider(SYNTHETIC_HCB_BASE_URL),
        Providers,
        hosted() {
            if (!current) throw new Error("Hosted test harness not mounted");
            return current;
        },
        operation(name, ownerAlive) {
            return hostedAccountOperationForTests(
                () => {
                    if (!current) {
                        throw new Error("Hosted test harness not mounted");
                    }
                    return current;
                },
                name,
                ownerAlive,
            );
        },
        async seedSignedIn(accountId, options) {
            const session = hcb.issueSession(accountId, options);
            await persistHostedSession(SYNTHETIC_HCB_BASE_URL, session);
            return session;
        },
        async restore() {
            await clearHostedSession(SYNTHETIC_HCB_BASE_URL);
            await clearHostedLastAuthProvider();
            globalThis.fetch = previousFetch;
            restoreEnv("EXPO_PUBLIC_HOSTED_BASE_URL", previousBaseUrl);
            restoreEnv(
                "EXPO_PUBLIC_REVENUECAT_WEB_PUBLIC_KEY",
                previousRevenueCatKey,
            );
            queryClient.clear();
        },
    };
}

function restoreEnv(name: string, value: string | undefined): void {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
}
