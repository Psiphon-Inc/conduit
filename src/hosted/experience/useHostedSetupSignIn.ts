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
import { useHostedExperienceActions } from "@/src/hosted/experience/hooks";

/** The setup sign-in actions a screen wires into `HostedSetupSignInStep`. */
export interface HostedSetupSignIn {
    /** Google/Apple sign-in; on web the page owns the popup until it leaves. */
    readonly signInWithProvider: (provider: OAuthProvider) => void;
    /** The E2E email-code sign-in (start, then complete). */
    readonly signInWithEmailCode: (email: string, code: string) => void;
    readonly providerSignInPending: boolean;
    readonly emailCodeSignInPending: boolean;
    /** Abandons a web sign-in popup when the screen is left (close, Go to Home). */
    readonly abandonSignIn: () => void;
}

/**
 * Owns the Cloud setup sign-in mutations shared by `/hosted-setup` and the
 * desktop sign-in page: web sign-in is owned by this screen (an abort
 * signal cancels the popup when it loses focus), auth failures render once
 * through experience state, and cancellation reports `onCancelled` with the
 * user message instead of an error.
 */
export function useHostedSetupSignIn({
    onStart,
    onCancelled,
}: {
    readonly onStart: () => void;
    readonly onCancelled: (userMessage: string) => void;
}): HostedSetupSignIn {
    const actions = useHostedExperienceActions();
    const signInOwner = React.useRef<AbortController | null>(null);
    const abandonSignIn = React.useCallback(() => {
        signInOwner.current?.abort();
        signInOwner.current = null;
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
            if (Platform.OS !== "web") return actions.signIn(provider);
            signInOwner.current?.abort();
            const owner = new AbortController();
            signInOwner.current = owner;
            try {
                await actions.signIn(provider, { signal: owner.signal });
            } finally {
                if (signInOwner.current === owner) signInOwner.current = null;
            }
        },
        onMutate: onStart,
        onError: reportCancelled,
    });
    const emailCodeMutation = useMutation({
        mutationFn: async (input: { email: string; code: string }) => {
            await actions.startEmailCodeSignIn(input.email);
            await actions.completeEmailCodeSignIn(input.code);
        },
        onMutate: onStart,
        onError: reportCancelled,
    });

    return {
        signInWithProvider: (provider) => providerMutation.mutate(provider),
        signInWithEmailCode: (email, code) =>
            emailCodeMutation.mutate({ email, code }),
        providerSignInPending: providerMutation.isPending,
        emailCodeSignInPending: emailCodeMutation.isPending,
        abandonSignIn,
    };
}
