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
import { useMutation } from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import React from "react";
import { Platform } from "react-native";

import { HostedAuthServiceError } from "@/src/hosted/auth/types";
import type { OAuthProvider } from "@/src/hosted/contracts";
import type { HostedCommittedSignIn } from "@/src/hosted/experience/context";
import { useHostedExperienceActions } from "@/src/hosted/experience/hooks";

/** The setup sign-in actions a screen wires into `HostedSetupSignInStep`. */
export interface HostedSetupSignIn {
    /** Google/Apple sign-in; on web the page owns the popup until it leaves. */
    readonly signInWithProvider: (provider: OAuthProvider) => void;
    /** The E2E email-code sign-in (start, then complete). */
    readonly signInWithEmailCode: (email: string, code: string) => void;
    /** The E2E Clerk ticket sign-in (single-use backend-minted token). */
    readonly signInWithTicket: (ticket: string) => void;
    readonly providerSignInPending: boolean;
    readonly emailCodeSignInPending: boolean;
    readonly ticketSignInPending: boolean;
    /**
     * Abandons a web sign-in popup and disowns a pending E2E
     * sign-in when the screen is left or loses focus (close, Go to Home).
     */
    readonly abandonSignIn: () => void;
}

/**
 * Owns the Cloud setup sign-in mutations shared by `/hosted-setup` and the
 * desktop sign-in page: web sign-in is owned by this screen (an abort
 * signal cancels the popup when it loses focus), auth failures render once
 * through experience state, and cancellation reports `onCancelled` with the
 * user message instead of an error. `onSignedIn` reports a sign-in started
 * here that fully completed (session committed and its setup loaded),
 * unless this screen abandoned it first (web provider and email-code
 * sign-ins; native provider sign-ins keep their SDK lifecycle); any other
 * sign-in (restored, another screen or tab) never reaches it.
 */
export function useHostedSetupSignIn({
    onStart,
    onCancelled,
    onSignedIn,
}: {
    readonly onStart: () => void;
    readonly onCancelled: (userMessage: string) => void;
    readonly onSignedIn?: (signedIn: HostedCommittedSignIn) => void;
}): HostedSetupSignIn {
    const actions = useHostedExperienceActions();
    const latestOnSignedIn = React.useRef(onSignedIn);
    latestOnSignedIn.current = onSignedIn;
    const signInOwner = React.useRef<AbortController | null>(null);
    // The pending email-code or ticket sign-in's owner: once sent it cannot
    // be recalled, so abandoning it only disowns its completion here.
    const emailCodeSignInOwner = React.useRef<AbortController | null>(null);
    const ticketSignInOwner = React.useRef<AbortController | null>(null);
    const abandonSignIn = React.useCallback(() => {
        signInOwner.current?.abort();
        signInOwner.current = null;
        emailCodeSignInOwner.current?.abort();
        emailCodeSignInOwner.current = null;
        ticketSignInOwner.current?.abort();
        ticketSignInOwner.current = null;
    }, []);
    useFocusEffect(React.useCallback(() => abandonSignIn, [abandonSignIn]));
    const reportCancelled = (error: unknown) => {
        // Auth failures render once through experience state. Cancellation
        // is a normal sign-in outcome, never visible-error telemetry.
        if (
            error instanceof HostedAuthServiceError &&
            error.code === "cancelled"
        ) {
            onCancelled(error.userMessage);
        }
    };

    const providerMutation = useMutation({
        mutationFn: async (provider: OAuthProvider) => {
            if (Platform.OS !== "web") {
                const signedIn = await actions.signIn(provider);
                latestOnSignedIn.current?.(signedIn);
                return;
            }
            signInOwner.current?.abort();
            const owner = new AbortController();
            signInOwner.current = owner;
            let signedIn: HostedCommittedSignIn;
            try {
                signedIn = await actions.signIn(provider, {
                    signal: owner.signal,
                });
            } finally {
                if (signInOwner.current === owner) signInOwner.current = null;
            }
            // Abandoned (left, closed, replaced) after the session commit:
            // it is signed in, but no longer this screen's sign-in.
            if (!owner.signal.aborted) latestOnSignedIn.current?.(signedIn);
        },
        onMutate: onStart,
        onError: reportCancelled,
    });
    const emailCodeMutation = useMutation({
        mutationFn: async (input: { email: string; code: string }) => {
            emailCodeSignInOwner.current?.abort();
            const owner = new AbortController();
            emailCodeSignInOwner.current = owner;
            let signedIn: HostedCommittedSignIn;
            try {
                await actions.startEmailCodeSignIn(input.email);
                signedIn = await actions.completeEmailCodeSignIn(input.code);
            } finally {
                if (emailCodeSignInOwner.current === owner) {
                    emailCodeSignInOwner.current = null;
                }
            }
            // Abandoned (left, lost focus, replaced) before it completed:
            // it is signed in, but no longer this screen's sign-in.
            if (!owner.signal.aborted) latestOnSignedIn.current?.(signedIn);
        },
        onMutate: onStart,
        onError: reportCancelled,
    });

    const ticketMutation = useMutation({
        mutationFn: async (ticket: string) => {
            ticketSignInOwner.current?.abort();
            const owner = new AbortController();
            ticketSignInOwner.current = owner;
            let signedIn: HostedCommittedSignIn;
            try {
                signedIn = await actions.signInWithTicket(ticket);
            } finally {
                if (ticketSignInOwner.current === owner) {
                    ticketSignInOwner.current = null;
                }
            }
            if (!owner.signal.aborted) latestOnSignedIn.current?.(signedIn);
        },
        onMutate: onStart,
        onError: reportCancelled,
    });

    return {
        signInWithProvider: (provider) => providerMutation.mutate(provider),
        signInWithEmailCode: (email, code) =>
            emailCodeMutation.mutate({ email, code }),
        signInWithTicket: (ticket) => ticketMutation.mutate(ticket),
        providerSignInPending: providerMutation.isPending,
        emailCodeSignInPending: emailCodeMutation.isPending,
        ticketSignInPending: ticketMutation.isPending,
        abandonSignIn,
    };
}
