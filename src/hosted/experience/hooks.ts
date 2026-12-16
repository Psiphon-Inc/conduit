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
import React from "react";

import { OAuthProvider } from "@/src/hosted/contracts";
import {
    HostedExperienceActions,
    useHostedExperienceContext,
    useOptionalHostedExperienceContext,
} from "@/src/hosted/experience/context";
import { HostedExperienceState } from "@/src/hosted/experience/types";
import type { PersonalPairingIdentityChoiceController } from "@/src/pairing/identitySync";

export function useHostedExperienceState(): HostedExperienceState {
    return useHostedExperienceContext().state;
}

export function useHostedExperienceActions(): HostedExperienceActions {
    const {
        signIn,
        startEmailCodeSignIn,
        completeEmailCodeSignIn,
        signInWithTicket,
        signOut,
        deleteAccount,
        pollConduitsOnce,
        restorePurchases,
        purchasePackage,
        refreshSessionIfNeeded,
        requireSessionForAccount,
        refreshSessionForAccount,
        currentSessionOwner,
        refreshSession,
        updateAccountAlias,
    } = useHostedExperienceContext();

    return React.useMemo(
        () => ({
            signIn,
            startEmailCodeSignIn,
            completeEmailCodeSignIn,
            signInWithTicket,
            signOut,
            deleteAccount,
            pollConduitsOnce,
            restorePurchases,
            purchasePackage,
            refreshSessionIfNeeded,
            requireSessionForAccount,
            refreshSessionForAccount,
            currentSessionOwner,
            refreshSession,
            updateAccountAlias,
        }),
        [
            deleteAccount,
            pollConduitsOnce,
            purchasePackage,
            refreshSession,
            refreshSessionIfNeeded,
            requireSessionForAccount,
            refreshSessionForAccount,
            currentSessionOwner,
            restorePurchases,
            startEmailCodeSignIn,
            completeEmailCodeSignIn,
            signInWithTicket,
            signIn,
            signOut,
            updateAccountAlias,
        ],
    );
}

export function useHostedExperienceInitialSessionResolved(): boolean {
    return useHostedExperienceContext().initialSessionResolved;
}

export function useHostedExperienceIsOffline(): boolean {
    return useHostedExperienceContext().isOffline;
}

export function useHostedExperienceSnapshotBootstrapPending(): boolean {
    return useHostedExperienceContext().hostedSnapshotBootstrapPending;
}

export function useHostedExperienceRevenueCatNativeActionPending(): boolean {
    return useHostedExperienceContext().revenueCatNativeActionPending;
}

export function useHostedExperienceLastAuthProvider(): OAuthProvider | null {
    return useHostedExperienceContext().lastAuthProvider;
}

/** Identity sync device/account pairing Choice controller (stable; inert off Android). */
export function useHostedPersonalPairingIdentityChoice(): PersonalPairingIdentityChoiceController {
    return useHostedExperienceContext().personalPairingIdentityChoice;
}

/**
 * Who owns the station name for an alias write: the signed-in hosted account
 * (`updateAccountAlias`) or, signed out or outside the hosted provider (the
 * visual lab), the device (null).
 */
export function useHostedAliasOwner(): {
    readonly authenticated: boolean;
    readonly updateAccountAlias:
        | ((alias: string) => Promise<{ alias: string }>)
        | null;
} {
    const hosted = useOptionalHostedExperienceContext();
    const authenticated = hosted?.state.authPhase === "authenticated";
    return {
        authenticated,
        updateAccountAlias: authenticated
            ? (hosted?.updateAccountAlias ?? null)
            : null,
    };
}
