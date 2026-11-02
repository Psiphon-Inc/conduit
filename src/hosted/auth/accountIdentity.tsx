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

import type { OAuthProvider } from "@/src/hosted/contracts";

/** How the signed-in identity authenticated: an OAuth provider or an email code. */
export type HostedAccountSignInMethod = OAuthProvider | "email";

/**
 * Signed-in identity as reported by the auth SDK (Clerk), never fabricated:
 * the primary email (null when not reported) and linked OAuth providers.
 */
export interface HostedAccountIdentity {
    readonly email: string | null;
    readonly linkedProviders: readonly OAuthProvider[];
}

/** Minimal Clerk `UserResource` shape read for the Account page. */
export interface HostedAuthUserLike {
    readonly primaryEmailAddress?: {
        readonly emailAddress?: string | null;
    } | null;
    readonly externalAccounts?: readonly {
        readonly provider?: string | null;
        readonly emailAddress?: string | null;
    }[];
}

const HostedAccountIdentityContext =
    React.createContext<HostedAccountIdentity | null>(null);

/** Provided by the Clerk auth provider; fixtures (lab/tests) may provide it directly. */
export const HostedAccountIdentityProvider =
    HostedAccountIdentityContext.Provider;

/** The auth SDK's current user identity, or null without a loaded SDK user. */
export function useHostedAccountIdentity(): HostedAccountIdentity | null {
    return React.useContext(HostedAccountIdentityContext);
}

function toOAuthProvider(
    value: string | null | undefined,
): OAuthProvider | null {
    const normalized = value?.replace(/^oauth_/, "");
    return normalized === "google" || normalized === "apple"
        ? normalized
        : null;
}

/** Email and linked Google/Apple providers of the SDK user, if any. */
export function readHostedAccountIdentity(
    user: HostedAuthUserLike | null | undefined,
): HostedAccountIdentity | null {
    if (!user) return null;
    const linked = (user.externalAccounts ?? []).flatMap((account) => {
        const provider = toOAuthProvider(account.provider);
        return provider
            ? [{ provider, email: account.emailAddress?.trim() || null }]
            : [];
    });
    return {
        email:
            user.primaryEmailAddress?.emailAddress?.trim() ||
            linked.find((account) => account.email)?.email ||
            null,
        linkedProviders: [...new Set(linked.map((entry) => entry.provider))],
    };
}

/**
 * The method shown as “Signed in with …”. From the SDK identity first: the
 * linked provider used for this sign-in (`lastProvider`) when linked,
 * otherwise the first linked provider; an email without any linked OAuth
 * account means an email code.
 *
 * When the SDK reports nothing usable (no user, e.g. the backend session
 * outlived the SDK session, or a user without email or linked provider), the
 * remembered provider is used only with `trustLastProvider`. Release builds
 * pass `true`: sign-in there is only Google or Apple, so the remembered
 * provider is the one used. E2E builds pass `false`, because their
 * email-code flow also records `google`; the method is then unknown (`null`).
 */
export function resolveHostedAccountSignInMethod(
    identity: HostedAccountIdentity | null,
    lastProvider: OAuthProvider | null,
    { trustLastProvider = false }: { trustLastProvider?: boolean } = {},
): HostedAccountSignInMethod | null {
    const reported = identity
        ? lastProvider && identity.linkedProviders.includes(lastProvider)
            ? lastProvider
            : (identity.linkedProviders[0] ?? (identity.email ? "email" : null))
        : null;
    return reported ?? (trustLastProvider ? lastProvider : null);
}
