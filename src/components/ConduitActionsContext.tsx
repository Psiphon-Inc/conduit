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
import { randomBytes } from "@noble/hashes/utils.js";
import { useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import React from "react";
import { Platform } from "react-native";

import { useModal } from "@/src/components/ModalStore";
import { PersonalPairingShareModal } from "@/src/components/PersonalPairingShareModal";
import { RyveClaimModalContent } from "@/src/components/RyveCallToAction";
import type { ModalSourceRect } from "@/src/components/home/MorphModalPanel";
import {
    RyveClaimMaterial,
    resolvePreferredRyveName,
} from "@/src/components/ryveClaim";
import { QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID } from "@/src/constants";
import { useConduitName } from "@/src/hooks";
import { readHostedRuntimeConfig } from "@/src/hosted/config";
import {
    useHostedExperienceActions,
    useHostedExperienceState,
} from "@/src/hosted/experience/hooks";
import { isEntitlementAllowed } from "@/src/hosted/experience/stateMachine";
import {
    resolveHostedPersonalPairingState,
    rollHostedPersonalCompartmentIdForReset,
} from "@/src/hosted/personalPairing";
import {
    NATIVE_PAIRING_CONFIGURATION_QUERY_KEY,
    type PairingConfiguration,
    useNativePairingConfiguration,
} from "@/src/inproxy/pairingConfiguration";
import {
    type PersonalCompartmentId,
    generatePersonalCompartmentId,
} from "@/src/pairing/compartmentId";
import {
    type NativePairingObserver,
    type PersonalPairingResetAttempt,
    PersonalPairingResetError,
    resetAndroidPersonalPairing,
    resetHostedPersonalPairing,
} from "@/src/pairing/reset";
import { reconcileAndroidPersonalCompartmentId } from "@/src/personalCompartmentId";

export interface ConduitActionsContextValue {
    /** Open the Ryve claim modal for a given claim material */
    openRyveClaimModal: (
        claim: RyveClaimMaterial,
        preferredName?: string,
    ) => void;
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
    /** True when there is an acknowledged link this platform can reset. */
    canResetPersonalPairingLink: boolean;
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
    /** The hosted Ryve claim material for the first conduit that has one */
    hostedRyveClaim: RyveClaimMaterial | undefined;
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

export function ConduitActionsProvider({ children }: React.PropsWithChildren) {
    const { openModal } = useModal();
    const queryClient = useQueryClient();
    const nativePairingConfiguration = useNativePairingConfiguration();
    const { data: conduitName } = useConduitName();
    const state = useHostedExperienceState();
    const hostedActions = useHostedExperienceActions();
    const hostedBaseUrl = React.useMemo(
        () => readHostedRuntimeConfig().baseUrl,
        [],
    );
    const conduits = state.conduitsSnapshot?.conduits ?? [];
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
    const personalCompartmentId = usesHostedPersonalPairing
        ? hostedPersonalPairing.hostedPersonalCompartmentId
        : (nativePairingConfiguration?.personalCompartmentId ?? null);
    const isPersonalPairingShareReady = usesHostedPersonalPairing
        ? hostedPersonalPairing.ready
        : personalCompartmentId != null;
    const isPersonalPairingPreparing =
        usesHostedPersonalPairing &&
        hostedPersonalPairing.preparing &&
        !isPersonalPairingShareReady;
    const personalPairingWrapperBaseUrl =
        state.session?.personalPairingWrapperBaseUrl ?? null;
    const hostedAccountId = hasHostedSession
        ? (state.session?.accountId ?? null)
        : null;
    const canResetPersonalPairingLink = usesHostedPersonalPairing
        ? Boolean(hostedBaseUrl) &&
          hostedAccountId != null &&
          personalCompartmentId != null
        : personalCompartmentId != null &&
          (hostedAccountId == null || Boolean(hostedBaseUrl));

    // Async reset steps read the latest account/snapshot after each await.
    const latest = React.useRef({ hostedAccountId, personalCompartmentId });
    latest.current = { hostedAccountId, personalCompartmentId };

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
            if (usesHostedPersonalPairing) {
                await resetHostedPersonalPairing(attempt, {
                    read: () => ({
                        accountId: latest.current.hostedAccountId,
                        acknowledgedId: latest.current.personalCompartmentId,
                    }),
                    rollHosted,
                    poll: hostedActions.pollConduitsOnce,
                    delay: (ms) =>
                        new Promise((resolve) => setTimeout(resolve, ms)),
                    now: Date.now,
                });
                return;
            }
            if (Platform.OS !== "android")
                throw new PersonalPairingResetError("unavailable");
            await resetAndroidPersonalPairing(attempt, {
                pairing: nativePairingObserver(queryClient),
                currentHostedAccountId: () => latest.current.hostedAccountId,
                rollHosted,
                commitDesired: reconcileAndroidPersonalCompartmentId,
                publishDesired: async (id: PersonalCompartmentId) => {
                    // Same desired-identity path as hosted reconciliation: the
                    // inproxy owner re-hydrates and dispatches `paramsChanged`.
                    await queryClient.cancelQueries({
                        queryKey: [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
                    });
                    queryClient.setQueryData(
                        [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
                        id,
                    );
                },
                generate: () => generatePersonalCompartmentId(randomBytes),
                afterHostedRoll: () => {
                    void hostedActions.pollConduitsOnce().catch(() => {});
                },
            });
        },
        [hostedActions, hostedBaseUrl, queryClient, usesHostedPersonalPairing],
    );

    const hostedRyveClaim = React.useMemo(
        () => conduits.find((c) => c.ryve_claim)?.ryve_claim,
        [conduits],
    );

    const openRyveClaimModal = React.useCallback(
        (claim: RyveClaimMaterial, preferredName?: string) => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            const resolved = resolvePreferredRyveName(
                preferredName,
                conduitName,
            );
            openModal(
                <RyveClaimModalContent
                    claim={claim}
                    preferredName={resolved}
                />,
            );
        },
        [conduitName, openModal],
    );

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
            openRyveClaimModal,
            openPersonalPairingModal,
            personalCompartmentId,
            personalPairingWrapperBaseUrl,
            canResetPersonalPairingLink,
            resetPersonalPairingLink,
            isPersonalPairingPreparing,
            isPersonalPairingShareReady,
            hostedRyveClaim,
        }),
        [
            openRyveClaimModal,
            openPersonalPairingModal,
            personalCompartmentId,
            personalPairingWrapperBaseUrl,
            canResetPersonalPairingLink,
            resetPersonalPairingLink,
            isPersonalPairingPreparing,
            isPersonalPairingShareReady,
            hostedRyveClaim,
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
    const { personalCompartmentId, personalPairingWrapperBaseUrl } =
        useConduitActions();
    return (
        <PersonalPairingShareModal
            source={source}
            personalCompartmentId={personalCompartmentId}
            wrapperBaseUrl={personalPairingWrapperBaseUrl}
        />
    );
}
