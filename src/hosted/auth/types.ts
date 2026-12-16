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
import { z } from "zod";

import {
    HostedBrokerTokenTypeSchema,
    OAuthPlatformSchema,
    OAuthProvider,
    OAuthProviderSchema,
} from "@/src/hosted/contracts";

export const HostedAuthAdapterResultSchema = z.object({
    tokenType: HostedBrokerTokenTypeSchema,
    brokerToken: z.string().min(1),
    platform: OAuthPlatformSchema,
    clientVersion: z.string().min(1),
});
type HostedAuthAdapterResult = z.infer<typeof HostedAuthAdapterResultSchema>;

const HostedAuthSignInResultSchema = HostedAuthAdapterResultSchema.extend({
    provider: OAuthProviderSchema,
});
export type HostedAuthSignInResult = z.infer<
    typeof HostedAuthSignInResultSchema
>;

/**
 * Whether a sign-in proves that the person just completed the auth
 * provider's own sign-in flow in this call: `interactive` only when the
 * call activated the session that flow created (an OAuth popup or SSO
 * callback, an email-code verification), even if the provider asked for
 * nothing more than an account choice. `reused_session` when it handed
 * back a session the auth SDK already held (or recovered a token without a
 * created session), and whenever interactive completion can't be proven.
 */
export type HostedAuthSignInProvenance = "interactive" | "reused_session";

/** A completed `signIn`/`completeEmailCodeSignIn`: the broker result and how it was obtained. */
export type HostedAuthSignInCompletion = HostedAuthSignInResult & {
    readonly provenance: HostedAuthSignInProvenance;
};

export interface HostedAuthAdapter {
    signIn(): Promise<HostedAuthAdapterResult>;
}

export interface HostedAuthAdapterMap {
    google: HostedAuthAdapter;
    apple: HostedAuthAdapter;
}

/** Actual SDK startup state, separate from build configuration readiness. */
export type HostedAuthReadiness =
    | { readonly status: "loading" }
    | { readonly status: "ready" }
    | {
          readonly status: "failed";
          readonly error: HostedAuthServiceError;
          readonly retry: () => void;
      };

/** Web callers own cancellation via signal; native SDKs retain their existing lifecycle. */
export interface HostedAuthService {
    readonly readiness?: HostedAuthReadiness;
    signIn(
        provider: OAuthProvider,
        options?: { signal?: AbortSignal },
    ): Promise<HostedAuthSignInCompletion>;
    startEmailCodeSignIn?(email: string): Promise<void>;
    completeEmailCodeSignIn?(code: string): Promise<HostedAuthSignInCompletion>;
    /** E2E-only: complete sign-in with a Clerk backend-minted single-use ticket. */
    signInWithTicket?(ticket: string): Promise<HostedAuthSignInCompletion>;
    restoreSignIn(
        provider: OAuthProvider,
    ): Promise<HostedAuthSignInResult | null>;
    /**
     * `stayOnPage` (web) signs out without the auth SDK's top-level
     * navigation, so a desktop handoff page keeps its validated parameters
     * for “Use a different account” / “Switch account”.
     */
    signOut(options?: HostedSignOutOptions): Promise<void>;
}

/** Sign-out options shared by the auth service and the hosted experience. */
export interface HostedSignOutOptions {
    readonly stayOnPage?: boolean;
}

const HostedAuthServiceErrorCodeSchema = z.enum([
    "cancelled",
    "unavailable",
    "invalid_response",
    "unknown",
]);
type HostedAuthServiceErrorCode = z.infer<
    typeof HostedAuthServiceErrorCodeSchema
>;

export class HostedAuthServiceError extends Error {
    readonly code: HostedAuthServiceErrorCode;
    readonly userMessage: string;
    readonly cause?: unknown;

    constructor(input: {
        code: HostedAuthServiceErrorCode;
        message: string;
        userMessage: string;
        cause?: unknown;
    }) {
        super(input.message);
        this.name = "HostedAuthServiceError";
        this.code = input.code;
        this.userMessage = input.userMessage;
        this.cause = input.cause;
    }
}
