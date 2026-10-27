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
import { useConduitName } from "@/src/hooks";
import { useHostedExperienceState } from "@/src/hosted/experience/hooks";
import { isEntitlementAllowed } from "@/src/hosted/experience/stateMachine";
import { resolveHostedPersonalPairingState } from "@/src/hosted/personalPairing";
import { useNativePairingConfiguration } from "@/src/inproxy/pairingConfiguration";

export interface ConduitActionsContextValue {
    /** Open the Ryve claim modal for a given claim material */
    openRyveClaimModal: (
        claim: RyveClaimMaterial,
        preferredName?: string,
    ) => void;
    /** Open the centred personal pairing modal, morphing from `source` when measured. */
    openPersonalPairingModal: (source?: ModalSourceRect | null) => void;
    /** The personal compartment ID (null if not yet available) */
    personalCompartmentId: string | null;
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
    const nativePairingConfiguration = useNativePairingConfiguration();
    const { data: conduitName } = useConduitName();
    const state = useHostedExperienceState();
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
            isPersonalPairingPreparing,
            isPersonalPairingShareReady,
            hostedRyveClaim,
        }),
        [
            openRyveClaimModal,
            openPersonalPairingModal,
            personalCompartmentId,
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

// ModalStore retains this element; subscribing here keeps its contents current.
function LivePersonalPairingShareModal({
    source,
}: {
    source: ModalSourceRect | null;
}) {
    const { personalCompartmentId } = useConduitActions();
    const state = useHostedExperienceState();
    return (
        <PersonalPairingShareModal
            source={source}
            personalCompartmentId={personalCompartmentId}
            wrapperBaseUrl={
                state.session?.personalPairingWrapperBaseUrl ?? null
            }
        />
    );
}
