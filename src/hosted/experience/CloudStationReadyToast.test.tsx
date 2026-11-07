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
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { AppState } from "react-native";
import type { CustomerInfo } from "react-native-purchases";
import { ReactTestRenderer, act, create } from "react-test-renderer";

import { okResult } from "@/src/common/taggedResult";
import type { createHostedApiClient } from "@/src/hosted/apiClient";
import type { HostedAuthService } from "@/src/hosted/auth/types";
import type { ConduitStatus, ConduitsSnapshot } from "@/src/hosted/contracts";
import { CloudStationReadyToast } from "@/src/hosted/experience/CloudStationReadyToast";
import {
    HostedExperienceContextValue,
    HostedExperienceProvider,
    useHostedExperienceContext,
} from "@/src/hosted/experience/context";
import type { RevenueCatContextValue } from "@/src/hosted/revenuecatContext";
import type { HostedRevenueCatPackage } from "@/src/hosted/revenuecatTypes";
import type {
    HostedSession,
    createHostedSessionClient,
} from "@/src/hosted/sessionClient";
import { hostedAccountOperationForTests } from "@/src/hosted/testing/hostedAccountOperationForTests";
import translationEN from "@/src/i18n/locales/en/translation.json";

// The current route, as an external store so a change re-renders the owner
// (`expo-router`'s pathname, without a navigator).
const mockRoute = {
    path: "/",
    listeners: new Set<() => void>(),
    set(path: string) {
        mockRoute.path = path;
        mockRoute.listeners.forEach((listener) => listener());
    },
};
jest.mock("expo-router", () => ({
    usePathname: () =>
        jest
            .requireActual<typeof import("react")>("react")
            .useSyncExternalStore(
                (listener: () => void) => {
                    mockRoute.listeners.add(listener);
                    return () => mockRoute.listeners.delete(listener);
                },
                () => mockRoute.path,
            ),
}));
const mockShowToast = jest.fn();
jest.mock("@/src/components/ui/Toast", () => ({
    useToast: () => ({ showToast: mockShowToast, dismissToast: jest.fn() }),
}));

const CLOUD_ON = translationEN.HOSTED_CLOUD_ON_TOAST_I18N.string;

function snapshot(
    entitlement: string,
    ...statuses: ConduitStatus[]
): ConduitsSnapshot {
    return {
        entitlement: { status: entitlement, product_id: "test.product" },
        conduits: statuses.map((status, index) => ({
            conduit_id: `cond_${index}`,
            proxy_id: `proxy_${index}`,
            traffic_scope: index === 0 ? "personal" : "public",
            status,
        })),
    };
}
const NOTHING = snapshot("inactive");
const PROVISIONING = snapshot("active", "provisioning", "provisioning");
const READY = snapshot("active", "active", "active");

const session: HostedSession = {
    accountId: "acc_123",
    accessToken: "access.loaded",
    accessTokenExpiresAtMs: 1_000_000,
    refreshToken: "refresh.token",
    refreshTokenExpiresAtMs: 2_000_000,
    personalPairingWrapperBaseUrl: null,
    accountProfile: null,
};

interface Harness {
    readonly context: () => HostedExperienceContextValue;
    /** Conduits snapshot requests so far. */
    readonly fetches: () => number;
    readonly setSnapshot: (next: ConduitsSnapshot) => void;
    readonly unmount: () => Promise<void>;
    /** Remounts only the owner (the provider and its query cache stay). */
    readonly remountOwner: () => Promise<void>;
}

const mounted: { renderer: ReactTestRenderer; client: QueryClient }[] = [];

async function mountApp(
    initial: ConduitsSnapshot,
    options: { now?: () => number; client?: QueryClient } = {},
): Promise<Harness> {
    let current = initial;
    const hostedClient = makeHostedClient(() => current);
    const i18n = createInstance();
    await i18n.init({
        lng: "en",
        resources: { en: { translation: translationEN } },
    });
    const client =
        options.client ??
        new QueryClient({
            defaultOptions: {
                queries: { retry: false, retryDelay: 0, gcTime: Infinity },
                mutations: { retry: false, retryDelay: 0, gcTime: Infinity },
            },
        });
    let value: HostedExperienceContextValue | null = null;
    function Consumer() {
        value = useHostedExperienceContext();
        return null;
    }
    const tree = (ownerKey: number) => (
        <QueryClientProvider client={client}>
            <I18nextProvider i18n={i18n}>
                <HostedExperienceProvider
                    baseUrl="https://hcb.example.test"
                    now={options.now ?? (() => 10_000)}
                    delay={async () => {}}
                    authService={makeAuthService()}
                    sessionClient={makeSessionClient()}
                    apiClient={hostedClient}
                    revenueCat={makeRevenueCat()}
                >
                    <CloudStationReadyToast key={ownerKey} />
                    <Consumer />
                </HostedExperienceProvider>
            </I18nextProvider>
        </QueryClientProvider>
    );
    let ownerKey = 0;
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(tree(ownerKey));
    });
    const entry = { renderer, client };
    mounted.push(entry);
    const context = () => {
        if (!value) throw new Error("hosted experience not mounted");
        return value;
    };
    await waitFor(() => {
        expect(context().state.conduitsSnapshot).not.toBeNull();
    });
    return {
        context,
        fetches: () =>
            (hostedClient.getConduitsSnapshot as jest.Mock).mock.calls.length,
        setSnapshot: (next) => {
            current = next;
        },
        unmount: async () => {
            await act(async () => renderer.unmount());
            mounted.splice(mounted.indexOf(entry), 1);
        },
        remountOwner: async () => {
            ownerKey += 1;
            await act(async () => renderer.update(tree(ownerKey)));
        },
    };
}

async function poll(app: Harness) {
    await act(async () => {
        await app.context().pollConduitsOnce();
    });
    await flush();
}

const cloudOnToasts = () =>
    mockShowToast.mock.calls.filter(([message]) => message === CLOUD_ON).length;

beforeEach(() => {
    mockShowToast.mockClear();
    mockRoute.set("/");
});
afterEach(async () => {
    await act(async () => {
        for (const { renderer, client } of mounted.splice(0)) {
            renderer.unmount();
            client.clear();
        }
    });
});

describe("CloudStationReadyToast (Cloud setup readiness owner)", () => {
    it("ignores purchase success while the station is still provisioning, then toasts once on the observed transition", async () => {
        mockRoute.set("/hosted-setup");
        const app = await mountApp(NOTHING);
        app.setSnapshot(PROVISIONING);
        await act(async () => {
            await app.context().purchasePackage({} as HostedRevenueCatPackage, {
                operation: hostedAccountOperationForTests(
                    app.context,
                    "purchase",
                ),
            });
        });
        await flush();
        // The purchase completed and the entitlement is confirmed, but the
        // station is not ready: no toast.
        expect(app.context().state.stationPhase).toBe("provisioning");
        await poll(app);
        expect(cloudOnToasts()).toBe(0);

        app.setSnapshot(READY);
        await poll(app);
        expect(app.context().state.stationPhase).toBe("active");
        // Observed while still on setup: it waits for Home.
        expect(cloudOnToasts()).toBe(0);
        await act(async () => mockRoute.set("/"));
        expect(mockShowToast).toHaveBeenCalledWith(CLOUD_ON);
        expect(cloudOnToasts()).toBe(1);

        // Refetches, re-renders and an owner remount never repeat it.
        await poll(app);
        await poll(app);
        await act(async () => mockRoute.set("/settings"));
        await act(async () => mockRoute.set("/"));
        await app.remountOwner();
        await poll(app);
        expect(cloudOnToasts()).toBe(1);
    });

    it("never toasts for an unconfirmed activation timeout", async () => {
        let nowMs = 10_000;
        let timingOut = false;
        const app = await mountApp(NOTHING, {
            now: () => (timingOut ? (nowMs += 26_000) : nowMs),
        });
        timingOut = true;
        await act(async () => {
            await app.context().purchasePackage({} as HostedRevenueCatPackage, {
                operation: hostedAccountOperationForTests(
                    app.context,
                    "purchase",
                ),
            });
        });
        await waitFor(() => {
            expect(app.context().state.revenuecatError).not.toBeNull();
        });
        await poll(app);
        expect(app.context().state.stationPhase).toBe("none");
        expect(cloudOnToasts()).toBe(0);
    });

    it("toasts on Home when the station becomes ready after the person left setup", async () => {
        const app = await mountApp(PROVISIONING);
        // Home is showing (setup was left with Go to Home); nothing pending.
        await poll(app);
        expect(cloudOnToasts()).toBe(0);
        app.setSnapshot(READY);
        await poll(app);
        expect(cloudOnToasts()).toBe(1);
    });

    it("never toasts for a station already ready at launch, on refetch, or after a relaunch", async () => {
        const first = await mountApp(READY);
        await poll(first);
        await first.remountOwner();
        await poll(first);
        expect(cloudOnToasts()).toBe(0);
        await first.unmount();

        // Relaunch: a fresh provider and query cache see the ready station.
        const relaunched = await mountApp(READY);
        await poll(relaunched);
        expect(cloudOnToasts()).toBe(0);
    });
});

describe("polling while waiting for the Cloud station", () => {
    const WAITING_EMPTY = snapshot("active");
    const appState = AppState as unknown as { currentState: unknown };
    let originalState: unknown;
    beforeEach(() => {
        originalState = appState.currentState;
        Object.defineProperty(AppState, "currentState", {
            configurable: true,
            writable: true,
            value: "active",
        });
        jest.useFakeTimers();
    });
    afterEach(() => {
        jest.useRealTimers();
        Object.defineProperty(AppState, "currentState", {
            configurable: true,
            writable: true,
            value: originalState,
        });
    });

    it("keeps polling a snapshot with the entitlement but zero conduits every 10 s, so the ready transition toasts", async () => {
        const app = await mountApp(WAITING_EMPTY);
        // HCB sends no poll hint for zero conduits; the setup window polls.
        expect(WAITING_EMPTY.poll_after_seconds).toBeUndefined();
        const before = app.fetches();
        await advance(10_000);
        expect(app.fetches()).toBe(before + 1);
        await advance(10_000);
        expect(app.fetches()).toBe(before + 2);

        app.setSnapshot(READY);
        await advance(10_000);
        await flush();
        expect(app.context().state.stationPhase).toBe("active");
        expect(cloudOnToasts()).toBe(1);

        // Ready: the setup polling stops (READY carries no hint either).
        const settled = app.fetches();
        await advance(60_000);
        expect(app.fetches()).toBe(settled);
    });

    it("stops after 30 minutes without change", async () => {
        const app = await mountApp(PROVISIONING);
        const start = app.fetches();
        await advance(10_000);
        expect(app.fetches()).toBe(start + 1);
        await advance(30 * 60_000 - 10_000);
        const stopped = app.fetches();
        // Polled the whole window at 10 s (≈ 180 requests), then stopped.
        expect(stopped - start).toBeGreaterThanOrEqual(170);
        await advance(5 * 60_000);
        expect(app.fetches()).toBe(stopped);
    });

    it("stops polling on sign-out", async () => {
        const app = await mountApp(WAITING_EMPTY);
        const start = app.fetches();
        await advance(10_000);
        expect(app.fetches()).toBe(start + 1);
        await act(async () => {
            await app.context().signOut();
        });
        await flush();
        const signedOut = app.fetches();
        await advance(60_000);
        expect(app.fetches()).toBe(signedOut);
    });
});

type SessionClient = Pick<
    ReturnType<typeof createHostedSessionClient>,
    | "login"
    | "refresh"
    | "loadHostedSession"
    | "persistHostedSession"
    | "clearHostedSession"
>;

function makeSessionClient(): SessionClient {
    return {
        login: jest.fn(),
        refresh: jest.fn(),
        loadHostedSession: jest.fn().mockResolvedValue(session),
        persistHostedSession: jest.fn(),
        clearHostedSession: jest.fn(),
    };
}

function makeAuthService(): HostedAuthService {
    return {
        signIn: jest.fn(),
        restoreSignIn: jest.fn().mockResolvedValue(null),
        signOut: jest.fn().mockResolvedValue(undefined),
    };
}

type HostedClient = Pick<
    ReturnType<typeof createHostedApiClient>,
    | "getAccountProfile"
    | "updateAccountProfile"
    | "deleteAccount"
    | "createBillingPortalSession"
    | "setPersonalCompartmentId"
    | "getConduitsSnapshot"
    | "getPlanCatalog"
    | "createStatsSession"
    | "getSummary"
    | "getRecent"
    | "getLive"
>;

function makeHostedClient(current: () => ConduitsSnapshot): HostedClient {
    return {
        getAccountProfile: jest.fn().mockResolvedValue({
            alias: "Server Alias",
            alias_is_default: false,
            profile_version: 1,
        }),
        updateAccountProfile: jest.fn(),
        deleteAccount: jest.fn(),
        createBillingPortalSession: jest.fn(),
        setPersonalCompartmentId: jest
            .fn()
            .mockResolvedValue("jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g"),
        getConduitsSnapshot: jest.fn(async () => current()),
        getPlanCatalog: jest.fn(),
        createStatsSession: jest.fn(),
        getSummary: jest.fn(),
        getRecent: jest.fn(),
        getLive: jest.fn(),
    } as unknown as HostedClient;
}

function makeRevenueCat(): RevenueCatContextValue {
    const customerInfo = {
        entitlements: { all: {}, active: {} },
    } as unknown as CustomerInfo;
    return {
        customerInfo: null,
        configure: jest.fn(),
        initialize: jest.fn().mockResolvedValue(customerInfo),
        logIn: jest.fn().mockResolvedValue(customerInfo),
        refreshCustomerInfo: jest.fn().mockResolvedValue(customerInfo),
        getOfferings: jest.fn().mockResolvedValue({ current: null }),
        refreshCustomerInfoForAccount: jest
            .fn()
            .mockResolvedValue(okResult(customerInfo)),
        restorePurchasesForAccount: jest
            .fn()
            .mockResolvedValue(okResult({ customerInfo })),
        purchasePackageForAccount: jest.fn().mockResolvedValue(
            okResult({
                customerInfo,
                productIdentifier: "test.product",
            }),
        ),
    } as unknown as RevenueCatContextValue;
}

async function flush(): Promise<void> {
    await act(async () => {
        if (usingFakeTimers()) {
            await jest.advanceTimersByTimeAsync(10);
            return;
        }
        await Promise.resolve();
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
}

function usingFakeTimers(): boolean {
    return "clock" in setTimeout;
}

async function advance(ms: number): Promise<void> {
    await act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
    });
}

async function waitFor(assertion: () => void): Promise<void> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 20; attempt += 1) {
        try {
            assertion();
            return;
        } catch (error) {
            lastError = error;
            await flush();
        }
    }
    throw lastError;
}
