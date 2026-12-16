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
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import React from "react";
import { Platform } from "react-native";

import { useModal } from "@/src/components/ModalStore";
import { PersonalPairingShareModal } from "@/src/components/PersonalPairingShareModal";
import type { ModalSourceRect } from "@/src/components/home/MorphModalPanel";
import {
    IDENTITY_CHOICE_LATER_TEST_ID,
    PersonalPairingIdentityChoiceModal,
} from "@/src/components/identity/PersonalPairingIdentityChoiceModal";
import { type RyveClaimStatusStore } from "@/src/components/ryve/ryveClaimStatus";
import {
    type HostedRyveClaimsSource,
    type HostedRyveClaimsStatus,
    createHostedRyveClaimsStore,
    selectHostedRyveClaims,
    selectHostedRyveClaimsStatus,
} from "@/src/components/ryve/ryveHandoff";
import { useRyveClaimStatusOwner } from "@/src/components/ryve/useRyveClaimStatus";
import { type RyveClaimMaterial } from "@/src/components/ryveClaim";
import {
    ASYNCSTORAGE_HOSTED_PERSONAL_PAIRING_RESHARE_ACCOUNT_KEY,
    QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
    QUERYKEY_PERSONAL_PAIRING_RESHARE_NOTICE,
} from "@/src/constants";
import { readHostedRuntimeConfig } from "@/src/hosted/config";
import { type ConduitView } from "@/src/hosted/contracts";
import {
    useHostedExperienceActions,
    useHostedExperienceInitialSessionResolved,
    useHostedExperienceIsOffline,
    useHostedExperienceState,
    useHostedPersonalPairingIdentityChoice,
} from "@/src/hosted/experience/hooks";
import { isEntitlementAllowed } from "@/src/hosted/experience/stateMachine";
import {
    readHostedPairingSnapshot,
    resolveHostedPersonalPairingState,
    rollHostedPersonalCompartmentIdForReset,
} from "@/src/hosted/personalPairing";
import { useInproxyContext } from "@/src/inproxy/context";
import {
    NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
    type PairingConfiguration,
    useNativePairingConfiguration,
} from "@/src/inproxy/pairingConfiguration";
import { RuntimeSettingsContext } from "@/src/inproxy/runtimeSettingsReact";
import {
    type PersonalCompartmentId,
    generatePersonalCompartmentId,
} from "@/src/pairing/compartmentId";
import {
    type PersonalPairingIdentityChoiceController,
    PersonalPairingIdentityChoiceError,
} from "@/src/pairing/identitySync";
import {
    ANDROID_RESET_ACK_TIMEOUT_MS,
    type NativePairingObserver,
    type PersonalPairingResetAttempt,
    PersonalPairingResetError,
    type PersonalPairingResetScope,
    resetAndroidPersonalPairing,
    resetHostedPersonalPairing,
    waitForNativePairingAcknowledgement,
} from "@/src/pairing/reset";
import {
    clearPersonalPairingReshareNotice,
    loadAndroidPersonalCompartmentId,
    loadPersonalPairingIdentity,
    markPersonalPairingLinkUsed,
    reconcileAndroidPersonalCompartmentId,
    subscribePersonalPairingIdentity,
} from "@/src/personalCompartmentId";

export interface ConduitActionsContextValue {
    /** Open the centred personal pairing modal, morphing from `source` when measured. */
    openPersonalPairingModal: (source?: ModalSourceRect | null) => void;
    /**
     * The acknowledged personal compartment ID shared by every pairing entry
     * (Home modal, Personal Pairing page): Android native readback, or the
     * ID of an active hosted personal conduit. Null while applying/unavailable.
     */
    personalCompartmentId: string | null;
    /** Hosted wrapper base URL for share links (null: `psiphon://` deep link). */
    personalPairingWrapperBaseUrl: string | null;
    /**
     * True after an automatic legacy-ID migration or a manual pairing link
     * reset, until the user copies/shares/reveals the new link or dismisses
     * the Home pairing modal.
     */
    personalPairingNeedsReshare: boolean;
    /** Clears `personalPairingNeedsReshare` once the user shares the new link or dismisses the Home modal. */
    acknowledgePersonalPairingReshareNotice: () => void;
    /** True when there is an acknowledged link this platform can reset. */
    canResetPersonalPairingLink: boolean;
    /**
     * What a reset changes: this device only (Android signed out), this device
     * and the hosted account (Android signed in; Cloud personal stations
     * restart server-side), or the hosted account only (web/iOS).
     */
    personalPairingResetScope: PersonalPairingResetScope;
    /**
     * Resets the pairing link; resolves only once the new ID is acknowledged,
     * rejects with `PersonalPairingResetError`. Reuse one `attempt` per
     * confirm dialog so retries replay rather than roll twice.
     */
    resetPersonalPairingLink: (
        attempt: PersonalPairingResetAttempt,
    ) => Promise<void>;
    /** True when hosted personal pairing is still being provisioned */
    isPersonalPairingPreparing: boolean;
    /** True when personal pairing can be shown as a share action */
    isPersonalPairingShareReady: boolean;
    /**
     * Every hosted conduit's Ryve claim in this snapshot, in snapshot order
     * (`selectHostedRyveClaims`). The OAT/Rewards owner (`useRyveAction` →
     * `planRyveClaim`) decides which of them a claim carries.
     */
    hostedRyveClaims: readonly RyveClaimMaterial[];
    /**
     * Whether `hostedRyveClaims` is loaded (`selectHostedRyveClaimsStatus`):
     * an empty list is only "no hosted claim" when `ready`.
     */
    hostedRyveClaimsStatus: HostedRyveClaimsStatus;
    /**
     * `hostedRyveClaims`, its status and a refresh (the conduits snapshot
     * fetched again) as a live store: the Ryve handoff plans from it and an
     * open Ryve modal follows it, whoever opened the modal.
     */
    hostedRyveClaimsSource: HostedRyveClaimsSource;
    /**
     * Ryve's claim status report on this device (Android) and whether Ryve
     * is installed, as a live store (`useRyveClaimStatusOwner`): the Ryve
     * handoff leaves claimed stations out and an open Ryve modal follows it.
     */
    ryveClaimStatus: RyveClaimStatusStore;
}

/** No conduits yet: one array, so derived values keep their identity. */
const EMPTY_CONDUITS: ConduitView[] = [];

const HOSTED_RESHARE_NOTICE_QUERY_KEY = [
    QUERYKEY_PERSONAL_PAIRING_RESHARE_NOTICE,
    "hosted",
] as const;

let hostedReshareStorageQueue: Promise<void> = Promise.resolve();

function persistHostedReshareAccount(accountId: string | null): Promise<void> {
    const write = hostedReshareStorageQueue.then(async () => {
        if (accountId) {
            await AsyncStorage.setItem(
                ASYNCSTORAGE_HOSTED_PERSONAL_PAIRING_RESHARE_ACCOUNT_KEY,
                accountId,
            );
        } else {
            await AsyncStorage.removeItem(
                ASYNCSTORAGE_HOSTED_PERSONAL_PAIRING_RESHARE_ACCOUNT_KEY,
            );
        }
    });
    hostedReshareStorageQueue = write.catch(() => {});
    return write.catch(() => {});
}

function readHostedReshareAccount(): Promise<string | null> {
    return hostedReshareStorageQueue.then(async () => {
        try {
            return await AsyncStorage.getItem(
                ASYNCSTORAGE_HOSTED_PERSONAL_PAIRING_RESHARE_ACCOUNT_KEY,
            );
        } catch {
            return null;
        }
    });
}

const ConduitActionsContext =
    React.createContext<ConduitActionsContextValue | null>(null);

export function useConduitActions(): ConduitActionsContextValue {
    const value = React.useContext(ConduitActionsContext);
    if (!value) {
        throw new Error(
            "useConduitActions must be used within a <ConduitActionsProvider />",
        );
    }
    return value;
}

/** Null outside the provider (visual lab, isolated tests). */
export function useOptionalConduitActions(): ConduitActionsContextValue | null {
    return React.useContext(ConduitActionsContext);
}

export function ConduitActionsProvider({ children }: React.PropsWithChildren) {
    const { openModal } = useModal();
    const queryClient = useQueryClient();
    const nativePairingConfiguration = useNativePairingConfiguration();
    const state = useHostedExperienceState();
    const hostedActions = useHostedExperienceActions();
    const initialSessionResolved = useHostedExperienceInitialSessionResolved();
    const hostedOffline = useHostedExperienceIsOffline();
    const identityChoice = useHostedPersonalPairingIdentityChoice();
    const inproxy = useInproxyContext();
    // The native runtime owner (absent on web); read directly rather than via
    // `useInproxyRuntimeSettings()`, which throws where no owner is mounted.
    const runtimeSettings = React.useContext(RuntimeSettingsContext);
    const hostedBaseUrl = React.useMemo(
        () => readHostedRuntimeConfig().baseUrl,
        [],
    );
    const conduits = state.conduitsSnapshot?.conduits ?? EMPTY_CONDUITS;
    const hasHostedSession =
        state.authPhase === "authenticated" && state.session != null;

    const hostedPersonalPairing = React.useMemo(
        () =>
            resolveHostedPersonalPairingState({
                hasHostedSession,
                entitlementAllowed: isEntitlementAllowed(
                    state.entitlementSnapshot,
                ),
                stationPhase: state.stationPhase,
                conduits,
            }),
        [
            conduits,
            hasHostedSession,
            state.entitlementSnapshot,
            state.stationPhase,
        ],
    );
    const usesHostedPersonalPairing =
        Platform.OS === "ios" || Platform.OS === "web";
    const hostedAccountId = hasHostedSession
        ? (state.session?.accountId ?? null)
        : null;
    const reshareNoticeQuery = useQuery({
        queryKey: [QUERYKEY_PERSONAL_PAIRING_RESHARE_NOTICE],
        queryFn: async () =>
            Boolean((await loadPersonalPairingIdentity()).reshareNotice),
        enabled: Platform.OS === "android",
        staleTime: Infinity,
        gcTime: Infinity,
    });
    React.useEffect(() => {
        if (Platform.OS !== "android") return;
        return subscribePersonalPairingIdentity((identity) => {
            void queryClient.cancelQueries({
                queryKey: [QUERYKEY_PERSONAL_PAIRING_RESHARE_NOTICE],
            });
            queryClient.setQueryData(
                [QUERYKEY_PERSONAL_PAIRING_RESHARE_NOTICE],
                Boolean(identity.reshareNotice),
            );
        });
    }, [queryClient]);
    const hostedReshareAccountQuery = useQuery({
        queryKey: HOSTED_RESHARE_NOTICE_QUERY_KEY,
        queryFn: readHostedReshareAccount,
        enabled: usesHostedPersonalPairing,
        staleTime: Infinity,
        gcTime: Infinity,
    });
    const personalPairingNeedsReshare =
        Platform.OS === "android"
            ? Boolean(reshareNoticeQuery.data)
            : usesHostedPersonalPairing &&
              hostedAccountId != null &&
              hostedReshareAccountQuery.data === hostedAccountId;
    const acknowledgePersonalPairingReshareNotice = React.useCallback(() => {
        if (Platform.OS === "android") {
            void queryClient.cancelQueries({
                queryKey: [QUERYKEY_PERSONAL_PAIRING_RESHARE_NOTICE],
            });
            queryClient.setQueryData(
                [QUERYKEY_PERSONAL_PAIRING_RESHARE_NOTICE],
                false,
            );
            void clearPersonalPairingReshareNotice();
            return;
        }
        if (usesHostedPersonalPairing) {
            void queryClient.cancelQueries({
                queryKey: HOSTED_RESHARE_NOTICE_QUERY_KEY,
            });
            queryClient.setQueryData(HOSTED_RESHARE_NOTICE_QUERY_KEY, null);
            void persistHostedReshareAccount(null);
        }
    }, [queryClient, usesHostedPersonalPairing]);
    const androidDesiredCompartmentIdQuery = useQuery({
        queryKey: [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
        queryFn: loadAndroidPersonalCompartmentId,
        enabled: Platform.OS === "android" && personalPairingNeedsReshare,
        staleTime: Infinity,
        gcTime: Infinity,
    });
    const nativePersonalCompartmentId =
        nativePairingConfiguration?.personalCompartmentId ?? null;
    // While a re-share notice is active (legacy rotation or manual reset), keep
    // sharing and notice acknowledgement gated until native readback confirms
    // the stored replacement ID.
    const isMigratedReadbackPending =
        Platform.OS === "android" &&
        personalPairingNeedsReshare &&
        (androidDesiredCompartmentIdQuery.data == null ||
            nativePersonalCompartmentId !==
                androidDesiredCompartmentIdQuery.data);
    const personalCompartmentId = usesHostedPersonalPairing
        ? hostedPersonalPairing.hostedPersonalCompartmentId
        : isMigratedReadbackPending
          ? null
          : nativePersonalCompartmentId;
    const isPersonalPairingShareReady = usesHostedPersonalPairing
        ? hostedPersonalPairing.ready
        : personalCompartmentId != null;
    const isPersonalPairingPreparing =
        usesHostedPersonalPairing &&
        hostedPersonalPairing.preparing &&
        !isPersonalPairingShareReady;
    const personalPairingWrapperBaseUrl =
        state.session?.personalPairingWrapperBaseUrl ?? null;
    // Before the stored session resolves, Android looks signed out: a local
    // reset then would be reverted by the account sync that follows.
    const canResetPersonalPairingLink = usesHostedPersonalPairing
        ? Boolean(hostedBaseUrl) &&
          hostedAccountId != null &&
          personalCompartmentId != null
        : initialSessionResolved &&
          personalCompartmentId != null &&
          (hostedAccountId == null || Boolean(hostedBaseUrl));
    const personalPairingResetScope: PersonalPairingResetScope =
        usesHostedPersonalPairing
            ? "account"
            : hostedAccountId != null
              ? "device-and-account"
              : "device";

    // Async reset steps read current values after each await; render-phase
    // writes are avoided, so the ref is updated after commit.
    const latest = React.useRef({
        hostedAccountId,
        initialSessionResolved,
        inproxyParameters: inproxy.inproxyParameters,
        selectInproxyParameters: inproxy.selectInproxyParameters,
        runtimeSettings,
    });
    React.useLayoutEffect(() => {
        latest.current = {
            hostedAccountId,
            initialSessionResolved,
            inproxyParameters: inproxy.inproxyParameters,
            selectInproxyParameters: inproxy.selectInproxyParameters,
            runtimeSettings,
        };
    });

    /**
     * Publishes desired Android identity to the inproxy owner, which
     * re-hydrates and dispatches it (the hosted-reconciliation path). Shared
     * by the reset and the identity-sync Choice.
     */
    const publishDesired = React.useCallback(
        async (id: PersonalCompartmentId) => {
            const desiredKey = [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID];
            await queryClient.cancelQueries({ queryKey: desiredKey });
            if (queryClient.getQueryData(desiredKey) !== id) {
                // Same desired-identity path as hosted reconciliation:
                // the inproxy owner re-hydrates and dispatches it.
                queryClient.setQueryData(desiredKey, id);
                return;
            }
            // Unchanged (a retry replaying the server's ID): the identity
            // effect will not run again. Consult the runtime owner's
            // current snapshot before anything is written.
            const {
                inproxyParameters,
                selectInproxyParameters,
                runtimeSettings: owner,
            } = latest.current;
            const runtime = owner?.getSnapshot();
            if (!owner || !runtime) return;
            if (runtime.error === "load-failed") {
                // The loaded parameters are validated defaults; selecting
                // them would overwrite stored settings. Re-read
                // storage instead; success dispatches the stored values
                // with the desired ID.
                owner.reload();
                return;
            }
            // Hydration in progress dispatches the loaded identity itself.
            if (!runtime.ready) return;
            // Re-select the loaded configuration through the provider's
            // identity API; native publishes readback even for
            // unchanged parameters. Other errors leave it to the
            // acknowledgement deadline rather than re-writing.
            if (
                runtime.error == null &&
                inproxyParameters.personalCompartmentId === id
            )
                await selectInproxyParameters(inproxyParameters);
        },
        [queryClient],
    );

    const resetPersonalPairingLink = React.useCallback(
        async (attempt: PersonalPairingResetAttempt) => {
            const rollHosted = (
                rollAttempt: PersonalPairingResetAttempt,
                accountId: string,
            ) =>
                rollHostedPersonalCompartmentIdForReset({
                    baseUrl: hostedBaseUrl,
                    attempt: rollAttempt,
                    accountId,
                    ensureSession: hostedActions.refreshSessionIfNeeded,
                    refreshSession: hostedActions.refreshSession,
                });
            // The query cache, not the last render, is read after each poll,
            // so an acknowledgement on the final poll is not missed.
            const readHosted = () =>
                hostedBaseUrl
                    ? readHostedPairingSnapshot(queryClient, hostedBaseUrl)
                    : { accountId: null, acknowledgedId: null };
            if (usesHostedPersonalPairing) {
                const accountId = readHosted().accountId;
                await resetHostedPersonalPairing(attempt, {
                    read: readHosted,
                    rollHosted,
                    poll: hostedActions.pollConduitsOnce,
                    delay: (ms) =>
                        new Promise((resolve) => setTimeout(resolve, ms)),
                    now: Date.now,
                });
                if (accountId && readHosted().accountId === accountId) {
                    await queryClient.cancelQueries({
                        queryKey: HOSTED_RESHARE_NOTICE_QUERY_KEY,
                    });
                    queryClient.setQueryData(
                        HOSTED_RESHARE_NOTICE_QUERY_KEY,
                        accountId,
                    );
                    await persistHostedReshareAccount(accountId);
                }
                return;
            }
            if (
                Platform.OS !== "android" ||
                !latest.current.initialSessionResolved
            )
                throw new PersonalPairingResetError("unavailable");
            await resetAndroidPersonalPairing(attempt, {
                pairing: nativePairingObserver(queryClient),
                currentHostedAccountId: () =>
                    hostedBaseUrl
                        ? readHosted().accountId
                        : latest.current.hostedAccountId,
                rollHosted,
                // A signed-in reset links the rolled ID; a signed-out one
                // is remembered and pushed on the next sign-in. Both arm the
                // re-share notice until the new link is shared or dismissed.
                commitDesired: (id, isCurrent, accountId) =>
                    reconcileAndroidPersonalCompartmentId(
                        id,
                        isCurrent,
                        accountId
                            ? { kind: "link", accountId }
                            : { kind: "signed-out-reset" },
                        { reshareNotice: true },
                    ),
                publishDesired,
                generate: () => generatePersonalCompartmentId(),
                afterHostedRoll: () => {
                    void hostedActions.pollConduitsOnce().catch(() => {});
                },
            });
        },
        [
            hostedActions,
            hostedBaseUrl,
            publishDesired,
            queryClient,
            usesHostedPersonalPairing,
        ],
    );

    // Identity sync “used”: the station ran with this ID (native readback `applied`).
    const appliedId =
        Platform.OS === "android" &&
        nativePairingConfiguration?.status === "applied"
            ? nativePairingConfiguration.personalCompartmentId
            : null;
    React.useEffect(() => {
        if (appliedId) void markPersonalPairingLinkUsed(appliedId);
    }, [appliedId]);

    usePersonalPairingIdentityChoicePrompt({
        controller: identityChoice,
        publishDesired,
        queryClient,
        pollConduitsOnce: hostedActions.pollConduitsOnce,
    });

    const hostedRyveClaims = React.useMemo(
        () => selectHostedRyveClaims(conduits),
        [conduits],
    );
    const hostedRyveClaimsStatus = selectHostedRyveClaimsStatus({
        initialSessionResolved,
        signedIn: hasHostedSession,
        snapshotLoaded: state.conduitsSnapshot != null,
        loadFailed: state.stationError != null,
        offline: hostedOffline,
    });
    const refreshHostedRyveClaims = hostedActions.pollConduitsOnce;
    const [hostedRyveClaimsStore] = React.useState(() =>
        createHostedRyveClaimsStore({
            claims: hostedRyveClaims,
            status: hostedRyveClaimsStatus,
            refresh: refreshHostedRyveClaims,
        }),
    );
    React.useLayoutEffect(() => {
        hostedRyveClaimsStore.publish({
            claims: hostedRyveClaims,
            status: hostedRyveClaimsStatus,
            refresh: refreshHostedRyveClaims,
        });
    }, [
        hostedRyveClaims,
        hostedRyveClaimsStatus,
        hostedRyveClaimsStore,
        refreshHostedRyveClaims,
    ]);

    const ryveClaimStatus = useRyveClaimStatusOwner({
        hosted: {
            initialSessionResolved,
            accountId: hostedAccountId,
            snapshotLoaded: state.conduitsSnapshot != null,
            conduits,
        },
    });

    const openPersonalPairingModal = React.useCallback(
        (source?: ModalSourceRect | null) => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            openModal(
                <LivePersonalPairingShareModal source={source ?? null} />,
            );
        },
        [openModal],
    );

    const value = React.useMemo<ConduitActionsContextValue>(
        () => ({
            openPersonalPairingModal,
            personalCompartmentId,
            personalPairingWrapperBaseUrl,
            personalPairingNeedsReshare,
            acknowledgePersonalPairingReshareNotice,
            canResetPersonalPairingLink,
            personalPairingResetScope,
            resetPersonalPairingLink,
            isPersonalPairingPreparing,
            isPersonalPairingShareReady,
            hostedRyveClaims,
            hostedRyveClaimsStatus,
            hostedRyveClaimsSource: hostedRyveClaimsStore,
            ryveClaimStatus,
        }),
        [
            openPersonalPairingModal,
            personalCompartmentId,
            personalPairingWrapperBaseUrl,
            personalPairingNeedsReshare,
            acknowledgePersonalPairingReshareNotice,
            canResetPersonalPairingLink,
            personalPairingResetScope,
            resetPersonalPairingLink,
            isPersonalPairingPreparing,
            isPersonalPairingShareReady,
            hostedRyveClaims,
            hostedRyveClaimsStatus,
            hostedRyveClaimsStore,
            ryveClaimStatus,
        ],
    );

    return (
        <ConduitActionsContext.Provider value={value}>
            {children}
        </ConduitActionsContext.Provider>
    );
}

/** Native readback cache as the reset's acknowledgement source. */
function nativePairingObserver(
    queryClient: ReturnType<typeof useQueryClient>,
): NativePairingObserver {
    return {
        read: () =>
            queryClient.getQueryData<PairingConfiguration | null>(
                NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
            ) ?? null,
        subscribe: (listener) =>
            queryClient.getQueryCache().subscribe((event) => {
                if (
                    event.query.queryKey[0] ===
                    NATIVE_PAIRING_CONFIGURATION_QUERY_KEY[0]
                )
                    listener();
            }),
    };
}

// ModalStore retains this element; subscribing here keeps its contents current.
function LivePersonalPairingShareModal({
    source,
}: {
    source: ModalSourceRect | null;
}) {
    const {
        personalCompartmentId,
        personalPairingWrapperBaseUrl,
        personalPairingNeedsReshare,
        acknowledgePersonalPairingReshareNotice,
    } = useConduitActions();
    return (
        <PersonalPairingShareModal
            source={source}
            personalCompartmentId={personalCompartmentId}
            wrapperBaseUrl={personalPairingWrapperBaseUrl}
            linkChanged={personalPairingNeedsReshare}
            onAcknowledgeLinkChanged={acknowledgePersonalPairingReshareNotice}
        />
    );
}

/**
 * Opens the identity-sync device/account Choice when the sync publishes one and no
 * other modal is open (one app modal at a time). “Use your account's link”
 * commits and publishes the account's ID, then waits for native readback of
 * it (the reset acknowledgement rule) before it succeeds; “Keep this phone's link”
 * succeeds on the hosted replace and refreshes the Cloud snapshot.
 */
function usePersonalPairingIdentityChoicePrompt({
    controller,
    publishDesired,
    queryClient,
    pollConduitsOnce,
}: {
    readonly controller: PersonalPairingIdentityChoiceController;
    readonly publishDesired: (id: PersonalCompartmentId) => Promise<void>;
    readonly queryClient: ReturnType<typeof useQueryClient>;
    readonly pollConduitsOnce: () => Promise<void>;
}) {
    const { openModal, isOpen } = useModal();
    const choice = React.useSyncExternalStore(
        controller.subscribe,
        controller.getSnapshot,
        controller.getSnapshot,
    );
    const openedChoiceId = React.useRef<number | null>(null);
    const latest = React.useRef({ publishDesired, pollConduitsOnce });
    React.useLayoutEffect(() => {
        latest.current = { publishDesired, pollConduitsOnce };
    });

    React.useEffect(() => {
        if (!choice || isOpen || openedChoiceId.current === choice.id) return;
        openedChoiceId.current = choice.id;
        const choiceId = choice.id;
        // Native readback revision before the first try: retries keep it.
        let baselineRevision: number | null = null;
        const observer = nativePairingObserver(queryClient);
        openModal(
            <LivePersonalPairingIdentityChoiceModal
                controller={controller}
                choiceId={choiceId}
                onUseAccountLink={async () => {
                    baselineRevision ??= observer.read()?.revision ?? -1;
                    const id = await controller.adoptAccountLink(choiceId);
                    await latest.current.publishDesired(id);
                    try {
                        await waitForNativePairingAcknowledgement(
                            observer,
                            id,
                            baselineRevision,
                            ANDROID_RESET_ACK_TIMEOUT_MS,
                        );
                    } catch {
                        throw new PersonalPairingIdentityChoiceError(
                            "not-acknowledged",
                        );
                    }
                    if (controller.getSnapshot()?.id !== choiceId)
                        throw new PersonalPairingIdentityChoiceError("stale");
                    controller.complete(choiceId);
                }}
                onKeepDeviceLink={async () => {
                    const outcome = await controller.keepDeviceLink(choiceId);
                    if (outcome === "kept")
                        void latest.current.pollConduitsOnce().catch(() => {});
                    return outcome;
                }}
                onDecideLater={() => controller.decideLater(choiceId)}
            />,
            {
                dismissible: false,
                initialFocusTestID: IDENTITY_CHOICE_LATER_TEST_ID,
            },
        );
    }, [choice, controller, isOpen, openModal, queryClient]);
}

// ModalStore retains this element; subscribing keeps the Choice current.
function LivePersonalPairingIdentityChoiceModal({
    controller,
    choiceId,
    ...actions
}: {
    readonly controller: PersonalPairingIdentityChoiceController;
    readonly choiceId: number;
} & Pick<
    React.ComponentProps<typeof PersonalPairingIdentityChoiceModal>,
    "onUseAccountLink" | "onKeepDeviceLink" | "onDecideLater"
>) {
    const snapshot = React.useSyncExternalStore(
        controller.subscribe,
        controller.getSnapshot,
        controller.getSnapshot,
    );
    const choice = snapshot?.id === choiceId ? snapshot : null;
    return <PersonalPairingIdentityChoiceModal choice={choice} {...actions} />;
}
