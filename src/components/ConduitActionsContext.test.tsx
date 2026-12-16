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
import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Platform } from "react-native";
import { ReactTestRenderer, act, create } from "react-test-renderer";

import {
    ConduitActionsContextValue,
    ConduitActionsProvider,
    useConduitActions,
} from "@/src/components/ConduitActionsContext";
import {
    ASYNCSTORAGE_HOSTED_PERSONAL_PAIRING_RESHARE_ACCOUNT_KEY,
    QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
} from "@/src/constants";
import { useHostedExperienceState } from "@/src/hosted/experience/hooks";
import { hostedQueryKeys } from "@/src/hosted/queryKeys";
import {
    NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
    PairingConfigurationSchema,
} from "@/src/inproxy/pairingConfiguration";
import { RuntimeSettingsContext } from "@/src/inproxy/runtimeSettingsReact";
import { createPersonalPairingResetAttempt } from "@/src/pairing/reset";
import { reconcileAndroidPersonalCompartmentId } from "@/src/personalCompartmentId";

jest.mock("expo-haptics", () => ({
    ImpactFeedbackStyle: { Medium: "medium" },
    impactAsync: jest.fn(),
}));

const mockModal = { openModal: jest.fn(), isOpen: false };
jest.mock("@/src/components/ModalStore", () => ({
    useModal: () => mockModal,
}));

jest.mock("@/src/components/PersonalPairingShareModal", () => ({
    PersonalPairingShareModal: () => null,
}));

const mockHostedActions = {
    pollConduitsOnce: jest.fn(async () => {}),
    refreshSessionIfNeeded: jest.fn(),
    refreshSession: jest.fn(),
};
const mockEnv = {
    baseUrl: "",
    initialSessionResolved: true,
    offline: false,
};
const mockChoiceState: {
    snapshot: unknown;
    listeners: Set<() => void>;
} = { snapshot: null, listeners: new Set() };
const mockIdentityChoice = {
    getSnapshot: () => mockChoiceState.snapshot,
    subscribe: (listener: () => void) => {
        mockChoiceState.listeners.add(listener);
        return () => mockChoiceState.listeners.delete(listener);
    },
    adoptAccountLink: jest.fn(),
    keepDeviceLink: jest.fn(),
    decideLater: jest.fn(),
    complete: jest.fn(),
};
jest.mock("@/src/hosted/experience/hooks", () => ({
    useHostedExperienceState: jest.fn(),
    useHostedExperienceActions: () => mockHostedActions,
    useHostedExperienceInitialSessionResolved: () =>
        mockEnv.initialSessionResolved,
    useHostedExperienceIsOffline: () => mockEnv.offline,
    useHostedPersonalPairingIdentityChoice: () => mockIdentityChoice,
}));
jest.mock("@/src/hosted/config", () => ({
    readHostedRuntimeConfig: () => ({ baseUrl: mockEnv.baseUrl }),
}));

const mockInproxy = {
    inproxyParameters: { personalCompartmentId: undefined } as {
        personalCompartmentId?: string;
    },
    selectInproxyParameters: jest.fn(async (_params: unknown) => {}),
};
jest.mock("@/src/inproxy/context", () => ({
    useInproxyContext: () => mockInproxy,
}));

const mockIdentityListeners = new Set<
    (identity: { reshareNotice?: boolean }) => void
>();
jest.mock("@/src/personalCompartmentId", () => ({
    reconcileAndroidPersonalCompartmentId: jest.fn(async () => "committed"),
    markPersonalPairingLinkUsed: jest.fn(async () => {}),
    loadAndroidPersonalCompartmentId: jest.fn(async () => null),
    loadPersonalPairingIdentity: jest.fn(async () => ({
        link: null,
        usedId: null,
        pendingResetId: null,
    })),
    subscribePersonalPairingIdentity: jest.fn(
        (listener: (identity: { reshareNotice?: boolean }) => void) => {
            mockIdentityListeners.add(listener);
            return () => {
                mockIdentityListeners.delete(listener);
            };
        },
    ),
    clearPersonalPairingReshareNotice: jest.fn(async () => {}),
}));
const {
    markPersonalPairingLinkUsed,
    loadAndroidPersonalCompartmentId,
    loadPersonalPairingIdentity,
    clearPersonalPairingReshareNotice,
} = jest.requireMock("@/src/personalCompartmentId") as {
    markPersonalPairingLinkUsed: jest.Mock;
    loadAndroidPersonalCompartmentId: jest.Mock;
    loadPersonalPairingIdentity: jest.Mock;
    clearPersonalPairingReshareNotice: jest.Mock;
};

const mockedUseHostedExperienceState =
    useHostedExperienceState as jest.MockedFunction<
        typeof useHostedExperienceState
    >;

describe("ConduitActionsProvider", () => {
    afterEach(async () => {
        await AsyncStorage.clear();
        mockIdentityListeners.clear();
        (reconcileAndroidPersonalCompartmentId as jest.Mock).mockResolvedValue(
            "committed",
        );
        loadAndroidPersonalCompartmentId.mockResolvedValue(null);
        loadPersonalPairingIdentity.mockResolvedValue({
            link: null,
            usedId: null,
            pendingResetId: null,
        });
        mockChoiceState.snapshot = null;
        mockChoiceState.listeners.clear();
        mockModal.isOpen = false;
        mockEnv.baseUrl = "";
        mockEnv.initialSessionResolved = true;
        mockEnv.offline = false;
        mockInproxy.inproxyParameters = { personalCompartmentId: undefined };
        mockInproxy.selectInproxyParameters.mockImplementation(async () => {});
        mockHostedActions.pollConduitsOnce.mockImplementation(async () => {});
        jest.restoreAllMocks();
        jest.clearAllMocks();
        mountedRenderers.splice(0).forEach((renderer) => {
            act(() => {
                renderer.unmount();
            });
        });
    });

    it("does not use the local Android personal compartment ID on iOS", () => {
        mockedUseHostedExperienceState.mockReturnValue({
            authPhase: "authenticated",
            session: { personalPairingWrapperBaseUrl: null },
            stationPhase: "active",
            entitlementSnapshot: "active",
            conduitsSnapshot: {
                entitlement: { status: "active" },
                conduits: [
                    {
                        conduit_id: "cond_1",
                        proxy_id: "st_1",
                        status: "active",
                    },
                ],
            },
        } as never);

        const queryClient = createTestQueryClient();
        queryClient.setQueryData(
            NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
            PairingConfigurationSchema.parse({
                revision: 1,
                status: "applied",
                personalCompartmentId:
                    "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g",
            }),
        );

        const contextValue = renderProvider(queryClient);

        expect(contextValue.personalCompartmentId).toBeNull();
        expect(contextValue.isPersonalPairingPreparing).toBe(true);
        expect(contextValue.isPersonalPairingShareReady).toBe(false);
        // Identity sync is Android only: no local link to mark used.
        expect(markPersonalPairingLinkUsed).not.toHaveBeenCalled();
    });

    it("uses the hosted snapshot personal compartment ID on iOS once it is ready", () => {
        mockedUseHostedExperienceState.mockReturnValue({
            authPhase: "authenticated",
            session: { personalPairingWrapperBaseUrl: null },
            stationPhase: "active",
            entitlementSnapshot: "active",
            conduitsSnapshot: {
                entitlement: { status: "active" },
                conduits: [
                    {
                        conduit_id: "cond_1",
                        proxy_id: "st_1",
                        status: "active",
                        traffic_scope: "personal",
                        personal_compartment_id:
                            "N8nN1DTLcuNj3DG39uUyIqBP+xKujq6IAklKO1f1Ftk",
                    },
                ],
            },
        } as never);

        const queryClient = createTestQueryClient();
        queryClient.setQueryData(
            NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
            PairingConfigurationSchema.parse({
                revision: 1,
                status: "applied",
                personalCompartmentId:
                    "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g",
            }),
        );

        const contextValue = renderProvider(queryClient);

        expect(contextValue.personalCompartmentId).toBe(
            "N8nN1DTLcuNj3DG39uUyIqBP+xKujq6IAklKO1f1Ftk",
        );
        expect(contextValue.isPersonalPairingPreparing).toBe(false);
        expect(contextValue.isPersonalPairingShareReady).toBe(true);
    });

    it("exposes every hosted conduit's Ryve claim of the snapshot, in order", () => {
        // Redacted fixture claims, not real keys.
        const first = { version: 1, key: "b".repeat(86) };
        const second = { version: 1, key: "c".repeat(86) };
        mockedUseHostedExperienceState.mockReturnValue({
            authPhase: "authenticated",
            session: { personalPairingWrapperBaseUrl: null },
            stationPhase: "active",
            entitlementSnapshot: "active",
            conduitsSnapshot: {
                entitlement: { status: "active" },
                conduits: [
                    { conduit_id: "p", proxy_id: "p", status: "active" },
                    {
                        conduit_id: "c1",
                        proxy_id: "c1",
                        status: "active",
                        ryve_claim: first,
                    },
                    {
                        conduit_id: "c2",
                        proxy_id: "c2",
                        status: "active",
                        ryve_claim: second,
                    },
                ],
            },
        } as never);

        const contextValue = renderProvider(createTestQueryClient());

        expect(contextValue.hostedRyveClaims).toEqual([first, second]);
        expect(contextValue.hostedRyveClaimsStatus).toBe("ready");
        // The OAT/Rewards owner is the only claim launcher.
        expect("openRyveClaimModal" in contextValue).toBe(false);
    });

    describe("hosted Ryve claims status: an empty list is only “no claim” once loaded", () => {
        const signedIn = (overrides: object = {}) =>
            ({
                authPhase: "authenticated",
                session: { personalPairingWrapperBaseUrl: null },
                stationPhase: "none",
                stationError: null,
                entitlementSnapshot: "inactive",
                conduitsSnapshot: null,
                ...overrides,
            }) as never;

        it("signed in, snapshot not loaded yet: loading", () => {
            mockedUseHostedExperienceState.mockReturnValue(signedIn());
            const value = renderProvider(createTestQueryClient());
            expect(value.hostedRyveClaims).toEqual([]);
            expect(value.hostedRyveClaimsStatus).toBe("loading");
        });

        it("signed in, the load failed with nothing loaded: error, and Try again refetches", async () => {
            mockedUseHostedExperienceState.mockReturnValue(
                signedIn({ stationError: "Network request failed" }),
            );
            const value = renderProvider(createTestQueryClient());
            expect(value.hostedRyveClaimsStatus).toBe("error");
            const published = value.hostedRyveClaimsSource.getSnapshot();
            expect(published.status).toBe("error");
            await published.refresh?.();
            expect(mockHostedActions.pollConduitsOnce).toHaveBeenCalledTimes(1);
        });

        it("an unrelated provider re-render keeps the claims and their store unchanged", () => {
            mockedUseHostedExperienceState.mockReturnValue(signedIn());
            const queryClient = createTestQueryClient();
            const first = renderProvider(queryClient);
            const source = first.hostedRyveClaimsSource;
            const published = source.getSnapshot();
            const listener = jest.fn();
            source.subscribe(listener);
            // A new state object with the same (still empty) conduits.
            mockedUseHostedExperienceState.mockReturnValue(signedIn());
            act(() => {
                latestRenderer().update(providerTree(queryClient));
            });
            expect(latestContext?.hostedRyveClaims).toBe(
                first.hostedRyveClaims,
            );
            expect(latestContext?.hostedRyveClaimsSource).toBe(source);
            expect(source.getSnapshot()).toBe(published);
            expect(listener).not.toHaveBeenCalled();
        });

        it("signed in and offline with nothing loaded: error", () => {
            mockEnv.offline = true;
            mockedUseHostedExperienceState.mockReturnValue(signedIn());
            expect(
                renderProvider(createTestQueryClient()).hostedRyveClaimsStatus,
            ).toBe("error");
        });

        it("a loaded snapshot is ready even when a later refresh failed", () => {
            mockedUseHostedExperienceState.mockReturnValue(
                signedIn({
                    stationError: "Network request failed",
                    conduitsSnapshot: {
                        entitlement: { status: "inactive" },
                        conduits: [],
                    },
                }),
            );
            expect(
                renderProvider(createTestQueryClient()).hostedRyveClaimsStatus,
            ).toBe("ready");
        });

        it("the stored session still resolving: loading", () => {
            mockEnv.initialSessionResolved = false;
            mockedUseHostedExperienceState.mockReturnValue({
                authPhase: "signed_out",
                session: null,
                stationPhase: "none",
                stationError: null,
                entitlementSnapshot: "inactive",
                conduitsSnapshot: null,
            } as never);
            expect(
                renderProvider(createTestQueryClient()).hostedRyveClaimsStatus,
            ).toBe("loading");
        });

        it("signed out: ready (nothing to load)", () => {
            mockedUseHostedExperienceState.mockReturnValue({
                authPhase: "signed_out",
                session: null,
                stationPhase: "none",
                stationError: null,
                entitlementSnapshot: "inactive",
                conduitsSnapshot: null,
            } as never);
            expect(
                renderProvider(createTestQueryClient()).hostedRyveClaimsStatus,
            ).toBe("ready");
        });
    });

    it("marks iOS personal pairing not ready when the hosted ID exists before the station is active", () => {
        mockedUseHostedExperienceState.mockReturnValue({
            authPhase: "authenticated",
            session: { personalPairingWrapperBaseUrl: null },
            stationPhase: "provisioning",
            entitlementSnapshot: "active",
            conduitsSnapshot: {
                entitlement: { status: "active" },
                conduits: [
                    {
                        conduit_id: "cond_1",
                        proxy_id: "st_1",
                        status: "provisioning",
                        traffic_scope: "personal",
                        personal_compartment_id:
                            "N8nN1DTLcuNj3DG39uUyIqBP+xKujq6IAklKO1f1Ftk",
                    },
                ],
            },
        } as never);

        const contextValue = renderProvider(createTestQueryClient());

        // A provisioning conduit's ID is desired, not acknowledged: not shareable.
        expect(contextValue.personalCompartmentId).toBeNull();
        expect(contextValue.canResetPersonalPairingLink).toBe(false);
        expect(contextValue.isPersonalPairingPreparing).toBe(true);
        expect(contextValue.isPersonalPairingShareReady).toBe(false);
    });

    describe("on Android", () => {
        // Redacted fixtures, not real identities.
        const OLD = "A".repeat(43);
        beforeEach(() => {
            jest.replaceProperty(Platform, "OS", "android");
            mockedUseHostedExperienceState.mockReturnValue({
                authPhase: "signedOut",
                session: null,
                stationPhase: "none",
                entitlementSnapshot: null,
                conduitsSnapshot: null,
            } as never);
        });
        afterEach(() => jest.restoreAllMocks());

        it("shares and resets only acknowledged native readback", async () => {
            const queryClient = createTestQueryClient();
            queryClient.setQueryData(NATIVE_PAIRING_CONFIGURATION_QUERY_KEY, {
                revision: 4,
                status: "applying",
                personalCompartmentId: null,
            });
            let contextValue = renderProvider(queryClient);
            expect(contextValue.personalCompartmentId).toBeNull();
            expect(contextValue.canResetPersonalPairingLink).toBe(false);

            await act(async () => {
                queryClient.setQueryData(
                    NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
                    {
                        revision: 5,
                        status: "applied",
                        personalCompartmentId: OLD,
                    },
                );
                await flushNotifications();
            });
            contextValue = latestContext!;
            expect(contextValue.personalCompartmentId).toBe(OLD);
            expect(contextValue.canResetPersonalPairingLink).toBe(true);
        });

        it("identity sync: native readback `applied` marks the link used; persisted/applying do not", async () => {
            const queryClient = createTestQueryClient();
            queryClient.setQueryData(NATIVE_PAIRING_CONFIGURATION_QUERY_KEY, {
                revision: 4,
                status: "persisted",
                personalCompartmentId: OLD,
            });
            renderProvider(queryClient);
            await act(flushNotifications);
            expect(markPersonalPairingLinkUsed).not.toHaveBeenCalled();
            await act(async () => {
                queryClient.setQueryData(
                    NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
                    {
                        revision: 5,
                        status: "applied",
                        personalCompartmentId: OLD,
                    },
                );
                await flushNotifications();
            });
            expect(markPersonalPairingLinkUsed).toHaveBeenCalledWith(OLD);
        });

        it("identity sync: opens the identity Choice once; using the account's link succeeds only on native readback of it", async () => {
            const ACCOUNT = `${"C".repeat(42)}A`;
            const queryClient = createTestQueryClient();
            queryClient.setQueryData(NATIVE_PAIRING_CONFIGURATION_QUERY_KEY, {
                revision: 7,
                status: "applied",
                personalCompartmentId: OLD,
            });
            queryClient.setQueryData(
                [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
                OLD,
            );
            mockChoiceState.snapshot = {
                id: 1,
                revision: 0,
                accountId: "acct_1",
                localId: OLD,
                accountCompartmentId: ACCOUNT,
                keepAvailable: true,
                accountLinkChanged: false,
            };
            mockIdentityChoice.adoptAccountLink.mockResolvedValue(ACCOUNT);
            renderProvider(queryClient);
            await act(flushNotifications);
            expect(mockModal.openModal).toHaveBeenCalledTimes(1);
            const [element, options] = mockModal.openModal.mock.calls[0];
            expect(options).toEqual({
                dismissible: false,
                initialFocusTestID: "identity-choice-later",
            });
            // The same prompt is not opened twice.
            await act(async () => {
                mockChoiceState.listeners.forEach((listener) => listener());
                await flushNotifications();
            });
            expect(mockModal.openModal).toHaveBeenCalledTimes(1);

            let settled = false;
            const using = element.props.onUseAccountLink().then(() => {
                settled = true;
            });
            await act(flushNotifications);
            expect(mockIdentityChoice.adoptAccountLink).toHaveBeenCalledWith(1);
            expect(
                queryClient.getQueryData([
                    QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
                ]),
            ).toBe(ACCOUNT);
            expect(settled).toBe(false);
            expect(mockIdentityChoice.complete).not.toHaveBeenCalled();
            await act(async () => {
                queryClient.setQueryData(
                    NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
                    {
                        revision: 8,
                        status: "applied",
                        personalCompartmentId: ACCOUNT,
                    },
                );
                await using;
            });
            expect(settled).toBe(true);
            expect(mockIdentityChoice.complete).toHaveBeenCalledWith(1);

            mockIdentityChoice.keepDeviceLink.mockResolvedValue("kept");
            await expect(element.props.onKeepDeviceLink()).resolves.toBe(
                "kept",
            );
            expect(mockIdentityChoice.keepDeviceLink).toHaveBeenCalledWith(1);
            expect(mockHostedActions.pollConduitsOnce).toHaveBeenCalled();
            element.props.onDecideLater();
            expect(mockIdentityChoice.decideLater).toHaveBeenCalledWith(1);
        });

        it("identity sync: a Choice deferred behind another modal opens once that modal closes", async () => {
            mockModal.isOpen = true;
            mockChoiceState.snapshot = {
                id: 2,
                revision: 0,
                accountId: "acct_1",
                localId: OLD,
                accountCompartmentId: `${"C".repeat(42)}A`,
                keepAvailable: true,
                accountLinkChanged: false,
            };
            const queryClient = createTestQueryClient();
            renderProvider(queryClient);
            await act(flushNotifications);
            expect(mockModal.openModal).not.toHaveBeenCalled();
            // The other modal closes (ModalStore re-renders its consumers).
            mockModal.isOpen = false;
            await act(async () => {
                queryClient.setQueryData(
                    NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
                    {
                        revision: 1,
                        status: "persisted",
                        personalCompartmentId: OLD,
                    },
                );
                await flushNotifications();
            });
            expect(mockModal.openModal).toHaveBeenCalledTimes(1);
            expect(mockModal.openModal.mock.calls[0][0].props.choiceId).toBe(2);
        });

        it("signed-out reset publishes a new desired ID and waits for its readback", async () => {
            const queryClient = createTestQueryClient();
            queryClient.setQueryData(NATIVE_PAIRING_CONFIGURATION_QUERY_KEY, {
                revision: 5,
                status: "persisted",
                personalCompartmentId: OLD,
            });
            queryClient.setQueryData(
                [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
                OLD,
            );
            // Fake native service: the desired ID change persists for next start.
            const unsubscribe = queryClient
                .getQueryCache()
                .subscribe((event) => {
                    if (
                        event.type !== "updated" ||
                        event.query.queryKey[0] !==
                            QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID
                    )
                        return;
                    const desired = event.query.state.data as string;
                    if (desired === OLD) return;
                    queueMicrotask(() =>
                        queryClient.setQueryData(
                            NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
                            {
                                revision: 6,
                                status: "persisted",
                                personalCompartmentId: desired,
                            },
                        ),
                    );
                });
            (
                reconcileAndroidPersonalCompartmentId as jest.Mock
            ).mockImplementationOnce(
                async (
                    _id: string,
                    _isCurrent: () => boolean,
                    _effect?: unknown,
                    options?: { reshareNotice?: boolean },
                ) => {
                    if (options?.reshareNotice !== undefined) {
                        for (const listener of mockIdentityListeners) {
                            listener({ reshareNotice: options.reshareNotice });
                        }
                    }
                    return "committed";
                },
            );
            const contextValue = renderProvider(queryClient);
            let settled = false;
            await act(async () => {
                await contextValue
                    .resetPersonalPairingLink(
                        createPersonalPairingResetAttempt(
                            (n) => new Uint8Array(n),
                        ),
                    )
                    .then(() => {
                        settled = true;
                    });
            });
            await act(flushNotifications);
            unsubscribe();
            expect(settled).toBe(true);
            const desired = queryClient.getQueryData<string>([
                QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
            ]);
            expect(desired).not.toBe(OLD);
            // A signed-out reset is remembered to push on next sign-in and
            // arms the re-share notice until the new link is shared.
            expect(reconcileAndroidPersonalCompartmentId).toHaveBeenCalledWith(
                desired,
                expect.any(Function),
                { kind: "signed-out-reset" },
                { reshareNotice: true },
            );
            expect(clearPersonalPairingReshareNotice).not.toHaveBeenCalled();
            expect(latestContext!.personalPairingNeedsReshare).toBe(true);
            expect(latestContext!.personalCompartmentId).toBe(desired);
            // No hosted session: nothing is rolled server-side.
            expect(
                mockHostedActions.refreshSessionIfNeeded,
            ).not.toHaveBeenCalled();
        });

        it("does not offer reset before the stored hosted session resolves", async () => {
            mockEnv.initialSessionResolved = false;
            const queryClient = createTestQueryClient();
            queryClient.setQueryData(NATIVE_PAIRING_CONFIGURATION_QUERY_KEY, {
                revision: 5,
                status: "persisted",
                personalCompartmentId: OLD,
            });
            const contextValue = renderProvider(queryClient);
            // Looks signed out until resolved; a local ID would later 409 back.
            expect(contextValue.personalCompartmentId).toBe(OLD);
            expect(contextValue.canResetPersonalPairingLink).toBe(false);
            await expect(
                contextValue.resetPersonalPairingLink(
                    createPersonalPairingResetAttempt((n) => new Uint8Array(n)),
                ),
            ).rejects.toMatchObject({ reason: "unavailable" });
            expect(
                reconcileAndroidPersonalCompartmentId,
            ).not.toHaveBeenCalled();
        });

        it("signed in without a hosted base URL refuses to reset", async () => {
            mockedUseHostedExperienceState.mockReturnValue({
                authPhase: "authenticated",
                session: { accountId: "acct_1" },
                stationPhase: "none",
                entitlementSnapshot: null,
                conduitsSnapshot: null,
            } as never);
            const queryClient = createTestQueryClient();
            queryClient.setQueryData(NATIVE_PAIRING_CONFIGURATION_QUERY_KEY, {
                revision: 5,
                status: "persisted",
                personalCompartmentId: OLD,
            });
            const contextValue = renderProvider(queryClient);
            expect(contextValue.canResetPersonalPairingLink).toBe(false);
            expect(contextValue.personalPairingResetScope).toBe(
                "device-and-account",
            );
            await expect(
                contextValue.resetPersonalPairingLink(
                    createPersonalPairingResetAttempt((n) => new Uint8Array(n)),
                ),
            ).rejects.toMatchObject({ reason: "unavailable" });
            expect(
                reconcileAndroidPersonalCompartmentId,
            ).not.toHaveBeenCalled();
            expect(
                mockHostedActions.refreshSessionIfNeeded,
            ).not.toHaveBeenCalled();
        });

        it.each([
            // Validated defaults carrying the new ID: never written over storage.
            ["load-failed", "reload", { ready: true, error: "load-failed" }],
            // Pending hydration dispatches the loaded identity itself.
            ["hydrating", "nothing", { ready: false, error: null }],
            ["ready", "re-select", { ready: true, error: null }],
        ] as const)(
            "a signed-in retry replaying the unchanged server ID while %s: %s",
            async (_label, expected, runtime) => {
                const BASE = "https://hosted.example.test";
                const NEW = `${"B".repeat(42)}A`;
                mockEnv.baseUrl = BASE;
                const session = { accountId: "acct_1", accessToken: "token" };
                mockedUseHostedExperienceState.mockReturnValue({
                    authPhase: "authenticated",
                    session,
                    stationPhase: "none",
                    entitlementSnapshot: null,
                    conduitsSnapshot: null,
                } as never);
                mockHostedActions.refreshSessionIfNeeded.mockResolvedValue(
                    session,
                );
                const fetchMock = jest
                    .spyOn(globalThis, "fetch")
                    .mockImplementation(
                        async () =>
                            new Response(
                                JSON.stringify({
                                    personal_compartment_id: NEW,
                                }),
                                { status: 200 },
                            ),
                    );
                const queryClient = createTestQueryClient();
                queryClient.setQueryData(
                    hostedQueryKeys.session(BASE),
                    session,
                );
                queryClient.setQueryData(
                    NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
                    {
                        revision: 5,
                        status: "applied",
                        personalCompartmentId: OLD,
                    },
                );
                // A first try already committed the server's ID, unacknowledged.
                queryClient.setQueryData(
                    [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
                    NEW,
                );
                const acknowledge = () =>
                    queryClient.setQueryData(
                        NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
                        {
                            revision: 6,
                            status: "applied",
                            personalCompartmentId: NEW,
                        },
                    );
                // The provider holds parameters with the new ID in every case.
                mockInproxy.inproxyParameters = { personalCompartmentId: NEW };
                mockInproxy.selectInproxyParameters.mockImplementation(
                    async () => {
                        acknowledge();
                    },
                );
                const owner = {
                    getSnapshot: () => runtime,
                    reload: jest.fn(() => acknowledge()),
                };
                if (expected === "nothing") setTimeout(acknowledge, 10);
                const contextValue = renderProvider(queryClient, owner);
                expect(contextValue.canResetPersonalPairingLink).toBe(true);
                await act(async () => {
                    await contextValue.resetPersonalPairingLink(
                        createPersonalPairingResetAttempt(
                            (n) => new Uint8Array(n),
                        ),
                    );
                });
                expect(fetchMock).toHaveBeenCalledTimes(1);
                expect(
                    reconcileAndroidPersonalCompartmentId,
                ).toHaveBeenCalledWith(
                    NEW,
                    expect.any(Function),
                    {
                        // A signed-in reset links the rolled ID.
                        kind: "link",
                        accountId: "acct_1",
                    },
                    { reshareNotice: true },
                );
                expect(
                    clearPersonalPairingReshareNotice,
                ).not.toHaveBeenCalled();
                expect(owner.reload).toHaveBeenCalledTimes(
                    expected === "reload" ? 1 : 0,
                );
                if (expected === "re-select")
                    expect(
                        mockInproxy.selectInproxyParameters,
                    ).toHaveBeenCalledWith({ personalCompartmentId: NEW });
                else
                    expect(
                        mockInproxy.selectInproxyParameters,
                    ).not.toHaveBeenCalled();
            },
        );
    });

    it("hosted reset discards a poll that switched the cached session to another account", async () => {
        const BASE = "https://hosted.example.test";
        const OLD = "A".repeat(43);
        const NEW = `${"B".repeat(42)}A`;
        mockEnv.baseUrl = BASE;
        const session = { accountId: "acct_1", accessToken: "token" };
        const snapshot = (id: string, status: string) => ({
            entitlement: { status: "active" },
            conduits: [
                {
                    conduit_id: "cond_1",
                    proxy_id: "st_1",
                    status,
                    traffic_scope: "personal",
                    personal_compartment_id: id,
                },
            ],
        });
        mockedUseHostedExperienceState.mockReturnValue({
            authPhase: "authenticated",
            session,
            stationPhase: "active",
            entitlementSnapshot: "active",
            conduitsSnapshot: snapshot(OLD, "active"),
        } as never);
        const queryClient = createTestQueryClient();
        queryClient.setQueryData(hostedQueryKeys.session(BASE), session);
        queryClient.setQueryData(
            hostedQueryKeys.conduits(BASE, "acct_1"),
            snapshot(OLD, "active"),
        );
        mockHostedActions.refreshSessionIfNeeded.mockResolvedValue(session);
        jest.spyOn(globalThis, "fetch").mockImplementation(
            async () =>
                new Response(JSON.stringify({ personal_compartment_id: NEW }), {
                    status: 200,
                }),
        );
        mockHostedActions.pollConduitsOnce.mockImplementation(async () => {
            // Another account signed in; its snapshot even reports the new ID.
            queryClient.setQueryData(hostedQueryKeys.session(BASE), {
                accountId: "acct_2",
                accessToken: "other",
            });
            queryClient.setQueryData(
                hostedQueryKeys.conduits(BASE, "acct_2"),
                snapshot(NEW, "active"),
            );
        });
        const contextValue = renderProvider(queryClient);
        await expect(
            contextValue.resetPersonalPairingLink(
                createPersonalPairingResetAttempt((n) => new Uint8Array(n)),
            ),
        ).rejects.toMatchObject({ reason: "stale" });
    });

    it("hosted reset reads the polled snapshot from the cache, not the last render", async () => {
        const BASE = "https://hosted.example.test";
        const OLD = "A".repeat(43);
        const NEW = `${"B".repeat(42)}A`;
        mockEnv.baseUrl = BASE;
        const session = { accountId: "acct_1", accessToken: "token" };
        const snapshot = (id: string, status: string) => ({
            entitlement: { status: "active" },
            conduits: [
                {
                    conduit_id: "cond_1",
                    proxy_id: "st_1",
                    status,
                    traffic_scope: "personal",
                    personal_compartment_id: id,
                },
            ],
        });
        // Render state stays on the pre-reset snapshot throughout.
        mockedUseHostedExperienceState.mockReturnValue({
            authPhase: "authenticated",
            session,
            stationPhase: "active",
            entitlementSnapshot: "active",
            conduitsSnapshot: snapshot(OLD, "active"),
        } as never);
        const queryClient = createTestQueryClient();
        const conduitsKey = hostedQueryKeys.conduits(BASE, "acct_1");
        queryClient.setQueryData(hostedQueryKeys.session(BASE), session);
        queryClient.setQueryData(conduitsKey, snapshot(OLD, "active"));
        mockHostedActions.refreshSessionIfNeeded.mockResolvedValue(session);
        jest.spyOn(globalThis, "fetch").mockImplementation(async () => {
            queryClient.setQueryData(
                conduitsKey,
                snapshot(NEW, "provisioning"),
            );
            return new Response(
                JSON.stringify({
                    personal_compartment_id: NEW,
                    poll_after_seconds: 5,
                }),
                { status: 200 },
            );
        });
        mockHostedActions.pollConduitsOnce.mockImplementation(async () => {
            queryClient.setQueryData(conduitsKey, snapshot(NEW, "active"));
        });
        const contextValue = renderProvider(queryClient);
        expect(contextValue.personalPairingResetScope).toBe("account");
        expect(contextValue.canResetPersonalPairingLink).toBe(true);
        await expect(
            contextValue.resetPersonalPairingLink(
                createPersonalPairingResetAttempt((n) => new Uint8Array(n)),
            ),
        ).resolves.toBeUndefined();
        expect(mockHostedActions.pollConduitsOnce).toHaveBeenCalledTimes(1);
    });

    it("surfaces and clears personalPairingNeedsReshare reactively on Android", async () => {
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "android",
        });
        mockedUseHostedExperienceState.mockReturnValue({
            authPhase: "signed_out",
            session: null,
            stationPhase: "none",
            entitlementSnapshot: "inactive",
            conduitsSnapshot: null,
        } as never);
        loadPersonalPairingIdentity.mockResolvedValueOnce({
            link: null,
            usedId: null,
            pendingResetId: null,
            reshareNotice: true,
        });
        const queryClient = createTestQueryClient();
        renderProvider(queryClient);
        for (
            let i = 0;
            !latestContext?.personalPairingNeedsReshare && i < 10;
            i++
        ) {
            await act(async () => {
                await flushNotifications();
            });
        }
        expect(latestContext?.personalPairingNeedsReshare).toBe(true);
        await act(async () => {
            latestContext?.acknowledgePersonalPairingReshareNotice();
            await flushNotifications();
        });
        expect(latestContext?.personalPairingNeedsReshare).toBe(false);
        expect(clearPersonalPairingReshareNotice).toHaveBeenCalledTimes(1);

        // Live updates from an identity write flip the indicator back on.
        await act(async () => {
            for (const listener of mockIdentityListeners) {
                listener({ reshareNotice: true });
            }
            await flushNotifications();
        });
        expect(latestContext?.personalPairingNeedsReshare).toBe(true);
    });

    it("hides stale native readback while reshareNotice is active until readback matches the migrated desired ID", async () => {
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "android",
        });
        const LEGACY = "A".repeat(43);
        const MIGRATED = `${"B".repeat(42)}A`;
        mockedUseHostedExperienceState.mockReturnValue({
            authPhase: "signed_out",
            session: null,
            stationPhase: "none",
            entitlementSnapshot: "inactive",
            conduitsSnapshot: null,
        } as never);
        loadPersonalPairingIdentity.mockResolvedValue({
            link: null,
            usedId: LEGACY,
            pendingResetId: null,
            reshareNotice: true,
        });
        loadAndroidPersonalCompartmentId.mockResolvedValue(MIGRATED);
        const queryClient = createTestQueryClient();
        queryClient.setQueryData(NATIVE_PAIRING_CONFIGURATION_QUERY_KEY, {
            revision: 1,
            status: "persisted",
            personalCompartmentId: LEGACY,
        });
        queryClient.setQueryData(
            [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
            MIGRATED,
        );
        renderProvider(queryClient);
        for (
            let i = 0;
            !latestContext?.personalPairingNeedsReshare && i < 10;
            i++
        ) {
            await act(async () => {
                await flushNotifications();
            });
        }
        // Native readback still reports LEGACY -> withheld so modal/page cannot share or dismiss on LEGACY.
        expect(latestContext?.personalPairingNeedsReshare).toBe(true);
        expect(latestContext?.personalCompartmentId).toBeNull();
        expect(latestContext?.isPersonalPairingShareReady).toBe(false);

        // Once native confirms MIGRATED, sharing becomes ready.
        await act(async () => {
            queryClient.setQueryData(NATIVE_PAIRING_CONFIGURATION_QUERY_KEY, {
                revision: 2,
                status: "persisted",
                personalCompartmentId: MIGRATED,
            });
            await flushNotifications();
        });
        expect(latestContext?.personalCompartmentId).toBe(MIGRATED);
        expect(latestContext?.isPersonalPairingShareReady).toBe(true);
    });

    it("arms personalPairingNeedsReshare after a hosted reset, scopes it to the account, and clears it on acknowledgement", async () => {
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "ios",
        });
        const BASE = "https://hosted.example.test";
        const OLD = "A".repeat(43);
        const NEW = `${"B".repeat(42)}A`;
        mockEnv.baseUrl = BASE;
        const session = { accountId: "acct_1", accessToken: "token" };
        const snapshot = (id: string, status: string) => ({
            entitlement: { status: "active" },
            conduits: [
                {
                    conduit_id: "cond_1",
                    proxy_id: "st_1",
                    status,
                    traffic_scope: "personal",
                    personal_compartment_id: id,
                },
            ],
        });
        mockedUseHostedExperienceState.mockReturnValue({
            authPhase: "authenticated",
            session,
            stationPhase: "active",
            entitlementSnapshot: "active",
            conduitsSnapshot: snapshot(OLD, "active"),
        } as never);
        const queryClient = createTestQueryClient();
        const conduitsKey = hostedQueryKeys.conduits(BASE, "acct_1");
        queryClient.setQueryData(hostedQueryKeys.session(BASE), session);
        queryClient.setQueryData(conduitsKey, snapshot(OLD, "active"));
        mockHostedActions.refreshSessionIfNeeded.mockResolvedValue(session);
        jest.spyOn(globalThis, "fetch").mockImplementation(
            async () =>
                new Response(
                    JSON.stringify({
                        personal_compartment_id: NEW,
                        poll_after_seconds: 5,
                    }),
                    { status: 200 },
                ),
        );
        mockHostedActions.pollConduitsOnce.mockImplementation(async () => {
            queryClient.setQueryData(conduitsKey, snapshot(NEW, "active"));
        });
        const contextValue = renderProvider(queryClient);
        expect(contextValue.personalPairingNeedsReshare).toBe(false);

        await act(async () => {
            await contextValue.resetPersonalPairingLink(
                createPersonalPairingResetAttempt((n) => new Uint8Array(n)),
            );
            await flushNotifications();
        });
        expect(latestContext?.personalPairingNeedsReshare).toBe(true);
        await expect(
            AsyncStorage.getItem(
                ASYNCSTORAGE_HOSTED_PERSONAL_PAIRING_RESHARE_ACCOUNT_KEY,
            ),
        ).resolves.toBe("acct_1");

        // Another account does not inherit acct_1's re-share dot.
        mockedUseHostedExperienceState.mockReturnValue({
            authPhase: "authenticated",
            session: { accountId: "acct_2", accessToken: "other" },
            stationPhase: "active",
            entitlementSnapshot: "active",
            conduitsSnapshot: snapshot(NEW, "active"),
        } as never);
        const otherClient = createTestQueryClient();
        renderProvider(otherClient);
        await act(async () => {
            await flushNotifications();
        });
        expect(latestContext?.personalPairingNeedsReshare).toBe(false);

        // Remounting as acct_1 restores the persisted re-share dot until acknowledged.
        mockedUseHostedExperienceState.mockReturnValue({
            authPhase: "authenticated",
            session,
            stationPhase: "active",
            entitlementSnapshot: "active",
            conduitsSnapshot: snapshot(NEW, "active"),
        } as never);
        const restoredClient = createTestQueryClient();
        renderProvider(restoredClient);
        for (
            let i = 0;
            !latestContext?.personalPairingNeedsReshare && i < 10;
            i++
        ) {
            await act(async () => {
                await flushNotifications();
            });
        }
        expect(latestContext?.personalPairingNeedsReshare).toBe(true);

        await act(async () => {
            latestContext?.acknowledgePersonalPairingReshareNotice();
            await flushNotifications();
        });
        expect(latestContext?.personalPairingNeedsReshare).toBe(false);
        await expect(
            AsyncStorage.getItem(
                ASYNCSTORAGE_HOSTED_PERSONAL_PAIRING_RESHARE_ACCOUNT_KEY,
            ),
        ).resolves.toBeNull();
    });
});

let latestContext: ConduitActionsContextValue | null = null;

/** TanStack Query notifies observers on a zero-delay timer. */
const flushNotifications = () =>
    new Promise<void>((resolve) => setTimeout(resolve, 0));

function Consumer() {
    latestContext = useConduitActions();
    return null;
}

function providerTree(
    queryClient: QueryClient,
    runtimeOwner: object | null = null,
) {
    return (
        <QueryClientProvider client={queryClient}>
            <RuntimeSettingsContext.Provider value={runtimeOwner as never}>
                <ConduitActionsProvider>
                    <Consumer />
                </ConduitActionsProvider>
            </RuntimeSettingsContext.Provider>
        </QueryClientProvider>
    );
}

function renderProvider(
    queryClient: QueryClient,
    runtimeOwner: object | null = null,
): ConduitActionsContextValue {
    latestContext = null;
    let renderer!: ReactTestRenderer;
    act(() => {
        renderer = create(providerTree(queryClient, runtimeOwner));
    });
    mountedRenderers.push(renderer);

    const contextValue = latestContext as ConduitActionsContextValue | null;
    if (!contextValue) {
        throw new Error("context unavailable");
    }

    return contextValue;
}

/** The renderer of the provider rendered last. */
function latestRenderer(): ReactTestRenderer {
    const renderer = mountedRenderers.at(-1);
    if (!renderer) throw new Error("no provider rendered");
    return renderer;
}

const mountedRenderers: ReactTestRenderer[] = [];

function createTestQueryClient(): QueryClient {
    return new QueryClient({
        defaultOptions: {
            queries: { gcTime: Infinity },
            mutations: { gcTime: Infinity },
        },
    });
}
