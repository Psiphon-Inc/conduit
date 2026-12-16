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
import {
    QueryClient,
    useMutation,
    useQuery,
    useQueryClient,
} from "@tanstack/react-query";
import * as Network from "expo-network";
import React from "react";

import { loadCachedAlias } from "@/src/common/conduitAlias";
import {
    type TaggedResult,
    errResult,
    okResult,
} from "@/src/common/taggedResult";
import { timedLog } from "@/src/common/utils";
import {
    QUERYKEY_HOSTED_STATS_LIVE,
    QUERYKEY_HOSTED_STATS_RECENT,
    QUERYKEY_HOSTED_STATS_SUMMARY,
} from "@/src/constants";
import { useAppIsActive } from "@/src/hooks";
import {
    updateHostedAccountAlias,
    useHostedAccountProfileQuery,
    useHostedUpdateAccountAliasMutation,
} from "@/src/hosted/accountQueries";
import {
    type HostedAccountDeleteFailedError,
    createHostedApiClient,
} from "@/src/hosted/apiClient";
import {
    HOSTED_SIGN_IN_CANCELLED_MESSAGE,
    HOSTED_SIGN_IN_METHOD_UNAVAILABLE_MESSAGE,
} from "@/src/hosted/auth/messages";
import {
    type HostedAuthProviderHintStorage,
    secureHostedAuthProviderHintStorage,
} from "@/src/hosted/auth/persistence";
import { useOptionalHostedAuthService } from "@/src/hosted/auth/provider";
import { runHostedAuthWithSignal } from "@/src/hosted/auth/service";
import {
    HostedAuthService,
    HostedAuthServiceError,
    HostedAuthSignInProvenance,
    HostedAuthSignInResult,
    HostedSignOutOptions,
} from "@/src/hosted/auth/types";
import {
    fetchHostedConduitsSnapshot,
    useHostedConduitsQuery,
} from "@/src/hosted/conduitQueries";
import {
    AccountProfile,
    ConduitsSnapshot,
    OAuthProvider,
} from "@/src/hosted/contracts";
import { useCloudSetupPollingWindow } from "@/src/hosted/experience/cloudSetupPolling";
import {
    HostedAccountChangedError,
    type HostedAccountOperation,
} from "@/src/hosted/experience/hostedAccountOperation";
import { selectHostedExperienceState } from "@/src/hosted/experience/selectors";
import {
    isEntitlementAllowed,
    normalizeHostedEntitlementStatus,
} from "@/src/hosted/experience/stateMachine";
import {
    HostedExperienceState,
    HostedRevenueCatPhase,
} from "@/src/hosted/experience/types";
import {
    type HostedAccountActionDefectError,
    reportHostedAccountActionDefect,
} from "@/src/hosted/hostedAccountActionDefect";
import {
    type HostedSessionLookupError,
    lookupHostedSessionForOperation,
} from "@/src/hosted/hostedSessionLookup";
import { useHostedPersonalCompartmentSync } from "@/src/hosted/personalCompartmentSync";
import { hostedQueryKeys } from "@/src/hosted/queryKeys";
import { RevenueCatPublicKeys } from "@/src/hosted/revenuecatClient";
import {
    RevenueCatContextValue,
    useRevenueCatContext,
} from "@/src/hosted/revenuecatContext";
import { HostedEntitlementStatus } from "@/src/hosted/revenuecatEntitlements";
import {
    HostedCustomerInfo,
    HostedRevenueCatPackage,
} from "@/src/hosted/revenuecatTypes";
import {
    HostedSession,
    createHostedSessionClient,
} from "@/src/hosted/sessionClient";
import {
    type HostedSessionClearRetryOutcome,
    HostedSessionDependencies,
    type HostedSessionOwner,
    clearHostedSessionState,
    commitHostedSessionSignIn,
    currentHostedSessionGeneration,
    currentHostedSessionOwner,
    currentHostedSignOutCleanup,
    ensureHostedSession,
    isCurrentHostedSessionOwner,
    refreshHostedSession,
    retryHostedSignOutCleanup,
    subscribeHostedSignOutCleanup,
    useHostedSessionQuery,
} from "@/src/hosted/sessionQueries";
import type { PersonalPairingIdentityChoiceController } from "@/src/pairing/identitySync";
import { recordClientEventProblem } from "@/src/telemetry/clientEvents";

type HostedSessionClient = ReturnType<typeof createHostedSessionClient>;
type HostedApiClient = ReturnType<typeof createHostedApiClient>;

/**
 * Binds an account-scoped action to its owner (`HostedAccountOperation`:
 * screen lifecycle, scope, account and logical session generation). The
 * provider checks the owner immediately before the API/SDK effect, after
 * all of its own awaits (including a shared token refresh), and rejects
 * with `HostedAccountChangedError` instead of acting for anything else.
 */
export interface HostedAccountScopedOptions {
    readonly operation: HostedAccountOperation;
}

/**
 * Proof that an operation's own deletion completed while its owner was
 * current and signed its session out. `isFeedbackOwned()` holds while
 * both the signed-out session this deletion produced is still the latest
 * (nobody signed in since) and the operation's page and intent are still
 * live (`HostedAccountOperation.intent`); feedback about the deletion
 * (toast, desktop ending) is published only while it holds.
 */
export interface HostedAccountDeletion {
    readonly operation: HostedAccountOperation;
    isFeedbackOwned(): boolean;
}

/** `deleteAccount` options: the bound account plus the sign-out behaviour. */
export interface HostedAccountDeleteOptions
    extends HostedAccountScopedOptions,
        HostedSignOutOptions {}

/** Every expected failure of `deleteAccount`. */
export type HostedAccountDeleteError =
    | HostedSessionLookupError
    | HostedAccountDeleteFailedError
    | HostedAccountActionDefectError;

/**
 * The recovery handle of a sign-out (or a deletion's sign-out) whose
 * stored session could not be deleted: signed out here, but the saved
 * sign-in may be restored when the app opens again. It belongs to that
 * sign-out's signed-out `generation` and is offered only while it is
 * still the current one; anyone signing in retires it. The record and its
 * single running retry live in the session store
 * (`HostedSignOutCleanupRecord`), shared by every provider on the same
 * QueryClient and base URL and outliving any of them; this is a provider's
 * view of it.
 */
export interface HostedSignOutCleanup {
    readonly generation: number;
    /** A retry is running; another press (from any provider) joins it. */
    readonly pending: boolean;
    /**
     * Deletes the stored session again, for `generation` only: no auth
     * SDK call, no sign-out, never another session's storage. Never
     * rejects; `superseded` when someone signed in meanwhile.
     */
    retry(): Promise<HostedSessionClearRetryOutcome>;
}

/**
 * How an explicit sign-out ended: `superseded` when a newer session was
 * committed while the auth SDK signed out (it is never touched), else the
 * signed-out `generation` it started and whether its stored session was
 * deleted (`stored`).
 */
type HostedSessionEnding =
    | { readonly kind: "superseded" }
    | {
          readonly kind: "signed_out";
          readonly generation: number;
          readonly stored: boolean;
      };

/**
 * A sign-in this provider completed: the logical session it committed
 * (`owner`, exactly as committed, which may no longer be current) and the
 * auth provider's `provenance`. Resolved only once the session and its
 * setup (RevenueCat, conduits) loaded; a sign-in whose setup failed after
 * the commit rejects instead. Only `interactive` proves the person just
 * completed a sign-in flow, rather than a reused auth SDK session.
 */
export interface HostedCommittedSignIn {
    readonly owner: HostedSessionOwner;
    readonly provenance: HostedAuthSignInProvenance;
}

/** Hosted account actions publish sign-in only while its initiating owner remains active. */
export interface HostedExperienceActions {
    signIn(
        provider: OAuthProvider,
        options?: { signal?: AbortSignal },
    ): Promise<HostedCommittedSignIn>;
    startEmailCodeSignIn(email: string): Promise<void>;
    completeEmailCodeSignIn(code: string): Promise<HostedCommittedSignIn>;
    /** E2E-only: complete sign-in with a Clerk backend-minted single-use ticket. */
    signInWithTicket(ticket: string): Promise<HostedCommittedSignIn>;
    /**
     * Signs the current logical session out (`stayOnPage`: see
     * `HostedSignOutOptions`). A session committed while the auth SDK signs
     * out is newer and is left alone. If its stored session can't be
     * deleted it still resolves (signed out here) and offers
     * `signOutCleanup` for that signed-out session.
     */
    signOut(options?: HostedSignOutOptions): Promise<void>;
    /**
     * Deletes the operation's account only, then signs that session out
     * with `options` unless a newer session already replaced it. The owner
     * is rechecked immediately before the API call (`HostedAccountChangedError`,
     * no effect) and when it completes, successfully or not: only a
     * deletion completed for a still-current owner yields
     * `HostedAccountDeletion`, the proof its page may report, and only a
     * failure of a still-current owner is returned as such (retryable);
     * otherwise `HostedAccountChangedError` with `effectStarted` (the
     * request was sent; its outcome belongs to nobody on screen now).
     */
    deleteAccount(
        options: HostedAccountDeleteOptions,
    ): Promise<TaggedResult<HostedAccountDeletion, HostedAccountDeleteError>>;
    pollConduitsOnce(): Promise<void>;
    refreshSessionIfNeeded(): Promise<HostedSession>;
    /**
     * The operation's own session (refreshed if needed), checked against
     * its owner after the lookup: use its token immediately for the
     * account-scoped API effect. Expected failures are values.
     */
    requireSessionForAccount(
        operation: HostedAccountOperation,
    ): Promise<TaggedResult<HostedSession, HostedSessionLookupError>>;
    /**
     * After an API `401`: one forced refresh of the operation's session,
     * checked against its owner. Expected failures are values.
     */
    refreshSessionForAccount(
        operation: HostedAccountOperation,
    ): Promise<TaggedResult<HostedSession, HostedSessionLookupError>>;
    refreshSession(): Promise<HostedSession>;
    /** The current logical session (no await); see `HostedSessionOwner`. */
    currentSessionOwner(): HostedSessionOwner | null;
    /** Restores purchases for the operation's account only. */
    restorePurchases(options: HostedAccountScopedOptions): Promise<void>;
    /** Buys `aPackage` for the operation's account only. */
    purchasePackage(
        aPackage: HostedRevenueCatPackage,
        options: HostedAccountScopedOptions,
    ): Promise<void>;
    updateAccountAlias(alias: string): Promise<AccountProfile>;
}

/** Shared hosted experience state includes auth SDK startup readiness for sign-in controls. */
export interface HostedExperienceContextValue extends HostedExperienceActions {
    /** Auth SDK loading is independent of configured environment keys. */
    authReadiness: NonNullable<HostedAuthService["readiness"]>;
    state: HostedExperienceState;
    initialSessionResolved: boolean;
    isOffline: boolean;
    hostedSnapshotBootstrapPending: boolean;
    revenueCatNativeActionPending: boolean;
    lastAuthProvider: OAuthProvider | null;
    /** Identity sync device/account pairing Choice (Android; inert elsewhere). */
    personalPairingIdentityChoice: PersonalPairingIdentityChoiceController;
    /**
     * Set while the current signed-out session's stored session could not
     * be deleted (see `HostedSignOutCleanup`); null otherwise.
     */
    signOutCleanup: HostedSignOutCleanup | null;
}

interface HostedExperienceProviderProps extends React.PropsWithChildren {
    baseUrl: string;
    revenueCatPublicKeys?: RevenueCatPublicKeys;
    revenueCatEntitlementIds?: string[];
    authService?: HostedAuthService;
    /** Where the sign-in provider hint is stored (secure storage by default). */
    authProviderHintStorage?: HostedAuthProviderHintStorage;
    sessionClient?: HostedSessionClient;
    apiClient?: HostedApiClient;
    revenueCat?: RevenueCatContextValue;
    now?: () => number;
    delay?: (ms: number) => Promise<void>;
}

interface HostedExperienceProviderInnerProps
    extends HostedExperienceProviderProps {
    revenueCat: RevenueCatContextValue;
}

const HostedExperienceContext =
    React.createContext<HostedExperienceContextValue | null>(null);

/** The hosted experience, or null outside its provider (e.g. the visual lab). */
export function useOptionalHostedExperienceContext(): HostedExperienceContextValue | null {
    return React.useContext(HostedExperienceContext);
}

export function useHostedExperienceContext(): HostedExperienceContextValue {
    const value = React.useContext(HostedExperienceContext);
    if (!value) {
        throw new Error(
            "useHostedExperienceContext must be wrapped in a <HostedExperienceProvider />",
        );
    }
    return value;
}

export function HostedExperienceProvider(props: HostedExperienceProviderProps) {
    if (props.revenueCat) {
        return (
            <HostedExperienceProviderInner
                {...props}
                revenueCat={props.revenueCat}
            />
        );
    }
    return <HostedExperienceProviderWithRevenueCatContext {...props} />;
}

function HostedExperienceProviderWithRevenueCatContext(
    props: HostedExperienceProviderProps,
) {
    const revenueCat = useRevenueCatContext();
    return <HostedExperienceProviderInner {...props} revenueCat={revenueCat} />;
}

function HostedExperienceProviderInner(
    props: HostedExperienceProviderInnerProps,
) {
    // Dependency setup. Optional injections are retained as test seams.
    const now = React.useMemo(
        () => props.now ?? (() => Date.now()),
        [props.now],
    );
    const delay = React.useMemo(
        () => props.delay ?? defaultDelay,
        [props.delay],
    );
    const baseUrl = React.useMemo(
        () => normalizeBaseUrl(props.baseUrl),
        [props.baseUrl],
    );
    const contextAuthService = useOptionalHostedAuthService();
    const authService = props.authService ?? contextAuthService;
    if (!authService) {
        throw new Error(
            "HostedExperienceProvider requires an authService or a parent <HostedAuthProvider />",
        );
    }
    const queryClient = useQueryClient();
    const [revenuecatNotice, setRevenuecatNotice] = React.useState<
        string | null
    >(null);
    // The session store's cleanup record (shared by every provider on this
    // QueryClient and base URL; it outlives any of them).
    const subscribeSignOutCleanup = React.useCallback(
        (listener: () => void) =>
            subscribeHostedSignOutCleanup(queryClient, baseUrl, listener),
        [baseUrl, queryClient],
    );
    const signOutCleanupRecord = React.useSyncExternalStore(
        subscribeSignOutCleanup,
        () => currentHostedSignOutCleanup(queryClient, baseUrl),
    );

    const sessionClient = React.useMemo(
        () =>
            props.sessionClient ??
            createHostedSessionClient({
                baseUrl,
            }),
        [baseUrl, props.sessionClient],
    );

    const apiClient = React.useMemo(
        () =>
            props.apiClient ??
            createHostedApiClient({
                baseUrl,
            }),
        [baseUrl, props.apiClient],
    );

    const sessionDeps = React.useMemo<HostedSessionDependencies>(
        () => ({
            baseUrl,
            now,
            sessionClient,
        }),
        [baseUrl, now, sessionClient],
    );

    // Queries.
    const sessionQuery = useHostedSessionQuery(sessionDeps);
    const networkState = Network.useNetworkState();
    const isOffline =
        networkState.isConnected === false ||
        networkState.isInternetReachable === false;
    const personalCompartmentSync = useHostedPersonalCompartmentSync({
        queryClient,
        sessionDeps,
        apiClient,
        isOffline,
        delay,
    });
    const hintStorage =
        props.authProviderHintStorage ?? secureHostedAuthProviderHintStorage;
    const authProviderHintQuery = useQuery({
        queryKey: hostedQueryKeys.authProviderHint(baseUrl),
        enabled: Boolean(baseUrl),
        staleTime: Infinity,
        gcTime: Infinity,
        retry: false,
        queryFn: async () => hintStorage.load(baseUrl),
    });
    const accountProfileQuery = useHostedAccountProfileQuery({
        ...sessionDeps,
        hostedClient: apiClient,
    });
    // While the entitlement is allowed but no Cloud conduit is
    // active yet (even with zero conduits, which carry no HCB poll hint),
    // the conduits query keeps polling at the provisioning interval in the
    // foreground, bounded (`useCloudSetupPollingWindow`), so the ready
    // transition is observed. Reads the same cache entry the query owns.
    const appIsActive = useAppIsActive();
    const cachedConduitsSnapshot = sessionQuery.data?.accountId
        ? (queryClient.getQueryData<ConduitsSnapshot | null>(
              hostedQueryKeys.conduits(baseUrl, sessionQuery.data.accountId),
          ) ?? null)
        : null;
    const cloudSetupPolling = useCloudSetupPollingWindow({
        snapshot: cachedConduitsSnapshot,
        appIsActive,
    });
    const conduitsQuery = useHostedConduitsQuery({
        ...sessionDeps,
        hostedClient: apiClient,
        isOnline: isOffline ? false : true,
        cloudSetupPolling,
    });
    const updateAccountAliasMutation = useHostedUpdateAccountAliasMutation({
        ...sessionDeps,
        hostedClient: apiClient,
    });
    const currentEntitlementStatus = normalizeHostedEntitlementStatus(
        conduitsQuery.data?.entitlement?.status ?? "",
    );
    const lastRevenuecatActionRef = React.useRef<"purchase" | "restore" | null>(
        null,
    );

    const revenueCatBootstrapQuery = useQuery({
        queryKey: hostedQueryKeys.revenueCat(
            baseUrl,
            sessionQuery.data?.accountId ?? null,
        ),
        enabled: Boolean(baseUrl && sessionQuery.data?.accountId),
        retry: false,
        queryFn: async () => {
            const session = await ensureHostedSession(queryClient, sessionDeps);
            // The login's own customer info: never another account's.
            return configureRevenueCatForSession({
                revenueCat: props.revenueCat,
                accountId: session.accountId,
                revenueCatPublicKeys: props.revenueCatPublicKeys,
            });
        },
    });

    // Authentication.
    // Provider hint writes: the cache changes at each decision; storage
    // writes run one at a time in decision order, so the stored hint
    // converges to the last decision. Nobody awaits them: a slow or held
    // write never delays a sign-in. A failed write is logged by code only.
    const hintWrites = React.useRef<Promise<void>>(Promise.resolve());
    const enqueueHintWrite = React.useCallback(
        (write: () => Promise<void>, failure: string): void => {
            hintWrites.current = hintWrites.current
                .then(write)
                .catch(() => timedLog(failure));
        },
        [],
    );
    const rememberAuthProvider = React.useCallback(
        (provider: OAuthProvider): void => {
            setCachedAuthProviderHint(queryClient, baseUrl, provider);
            enqueueHintWrite(
                () => hintStorage.persist(baseUrl, provider),
                "Hosted auth provider hint persistence deferred",
            );
        },
        [baseUrl, enqueueHintWrite, hintStorage, queryClient],
    );
    /**
     * Forgets the hint for the logical session `generation` (signed out):
     * the cache at once, storage in order, and not at all once a newer
     * session decision exists before the delete is sent.
     */
    const forgetAuthProvider = React.useCallback(
        (generation: number): void => {
            setCachedAuthProviderHint(queryClient, baseUrl, null);
            enqueueHintWrite(async () => {
                if (
                    currentHostedSessionGeneration(queryClient, baseUrl) !==
                    generation
                ) {
                    return;
                }
                await hintStorage.clear();
            }, "Hosted auth provider hint cleanup deferred");
        },
        [baseUrl, enqueueHintWrite, hintStorage, queryClient],
    );

    const completeHostedAuth = React.useCallback(
        async (
            authResult: HostedAuthSignInResult,
            options: {
                persistAuthProviderHint: boolean;
                assertActive?: () => void;
                signal?: AbortSignal;
            },
        ): Promise<HostedSessionOwner> => {
            assertConfiguredBaseUrl(baseUrl);
            const { session, localAlias } = await runHostedAuthWithSignal(
                options.signal,
                async () => {
                    const session = await sessionClient.login({
                        token_type: authResult.tokenType,
                        broker_token: authResult.brokerToken,
                        platform: authResult.platform,
                        client_version: authResult.clientVersion,
                    });
                    const localAlias = await loadCachedAlias();
                    return { session, localAlias };
                },
            );

            // Publishing the hosted session commits sign-in. Abandoned OAuth
            // or broker responses must not reach that commit point.
            options.assertActive?.();
            const owner = await commitHostedSessionSignIn(
                queryClient,
                sessionDeps,
                session,
            );

            queryClient.setQueryData(
                hostedQueryKeys.accountProfile(baseUrl, session.accountId),
                session.accountProfile ?? null,
            );

            if (session.accountProfile?.alias_is_default && localAlias !== "") {
                try {
                    await updateHostedAccountAlias(
                        queryClient,
                        {
                            ...sessionDeps,
                            hostedClient: apiClient,
                        },
                        localAlias,
                    );
                } catch (error) {
                    timedLog(
                        `Hosted alias seed deferred: ${toErrorMessage(error)}`,
                    );
                }
            }

            if (options.persistAuthProviderHint) {
                rememberAuthProvider(authResult.provider);
            }
            await queryClient.fetchQuery({
                queryKey: hostedQueryKeys.revenueCat(
                    baseUrl,
                    session.accountId,
                ),
                queryFn: async () =>
                    configureRevenueCatForSession({
                        revenueCat: props.revenueCat,
                        accountId: session.accountId,
                        revenueCatPublicKeys: props.revenueCatPublicKeys,
                    }),
            });
            await queryClient.fetchQuery({
                queryKey: hostedQueryKeys.conduits(baseUrl, session.accountId),
                retry: 1,
                queryFn: async () =>
                    fetchHostedConduitsSnapshot(queryClient, {
                        ...sessionDeps,
                        hostedClient: apiClient,
                    }),
            });
            return owner;
        },
        [
            baseUrl,
            apiClient,
            props.revenueCat,
            props.revenueCatPublicKeys,
            queryClient,
            rememberAuthProvider,
            sessionClient,
            sessionDeps,
        ],
    );

    // The owner signal cancels abandoned work; the generation also guards stale
    // mutation completions superseded by a newer sign-in, including callers
    // without an owner signal. Neither stale session commits nor hint rollbacks
    // may overwrite the current attempt.
    const signInGeneration = React.useRef(0);
    const signInMutation = useMutation({
        mutationFn: async ({
            provider,
            options,
            generation,
        }: {
            provider: OAuthProvider;
            options?: { signal?: AbortSignal };
            generation: number;
        }): Promise<HostedCommittedSignIn> => {
            const authResult = await authService.signIn(provider, options);
            const assertActive = () => {
                if (
                    options?.signal?.aborted ||
                    generation !== signInGeneration.current
                ) {
                    throw new HostedAuthServiceError({
                        code: "cancelled",
                        message:
                            "Hosted sign-in owner left setup before session exchange",
                        userMessage: HOSTED_SIGN_IN_CANCELLED_MESSAGE,
                    });
                }
            };
            assertActive();
            const owner = await completeHostedAuth(authResult, {
                persistAuthProviderHint: true,
                assertActive,
                signal: options?.signal,
            });
            return { owner, provenance: authResult.provenance };
        },
        onMutate: ({ provider }) => {
            const previousAuthProvider = authProviderHintQuery.data ?? null;
            setRevenuecatNotice(null);
            rememberAuthProvider(provider);
            return { previousAuthProvider };
        },
        onError: (_error, input, context) => {
            if (input.generation !== signInGeneration.current) return;
            if (context?.previousAuthProvider) {
                rememberAuthProvider(context.previousAuthProvider);
                return;
            }
            forgetAuthProvider(
                currentHostedSessionGeneration(queryClient, baseUrl),
            );
        },
    });
    const startEmailCodeSignInMutation = useMutation({
        mutationFn: async (email: string) => {
            if (!authService.startEmailCodeSignIn) {
                throw new HostedAuthServiceError({
                    code: "unavailable",
                    message: "Email-code sign-in is not available",
                    userMessage: HOSTED_SIGN_IN_METHOD_UNAVAILABLE_MESSAGE,
                });
            }
            await authService.startEmailCodeSignIn(email);
        },
        onMutate: () => {
            setRevenuecatNotice(null);
        },
    });
    const completeEmailCodeSignInMutation = useMutation({
        mutationFn: async (code: string): Promise<HostedCommittedSignIn> => {
            if (!authService.completeEmailCodeSignIn) {
                throw new HostedAuthServiceError({
                    code: "unavailable",
                    message: "Email-code sign-in is not available",
                    userMessage: HOSTED_SIGN_IN_METHOD_UNAVAILABLE_MESSAGE,
                });
            }
            const authResult = await authService.completeEmailCodeSignIn(code);
            const owner = await completeHostedAuth(authResult, {
                persistAuthProviderHint: true,
            });
            return { owner, provenance: authResult.provenance };
        },
        onMutate: () => {
            setRevenuecatNotice(null);
        },
    });
    const signInWithTicketMutation = useMutation({
        mutationFn: async (ticket: string): Promise<HostedCommittedSignIn> => {
            if (!authService.signInWithTicket) {
                throw new HostedAuthServiceError({
                    code: "unavailable",
                    message: "Ticket sign-in is not available",
                    userMessage: HOSTED_SIGN_IN_METHOD_UNAVAILABLE_MESSAGE,
                });
            }
            const authResult = await authService.signInWithTicket(ticket);
            const owner = await completeHostedAuth(authResult, {
                persistAuthProviderHint: true,
            });
            return { owner, provenance: authResult.provenance };
        },
        onMutate: () => {
            setRevenuecatNotice(null);
        },
    });
    const restoreSignInMutation = useMutation({
        mutationFn: async (provider: OAuthProvider) => {
            const authResult = await authService.restoreSignIn(provider);
            if (!authResult) {
                return null;
            }

            await completeHostedAuth(authResult, {
                persistAuthProviderHint: false,
            });
            return authResult;
        },
        onMutate: () => {
            setRevenuecatNotice(null);
        },
    });

    /** True while the operation's logical session is still the current one. */
    const ownsCurrentSession = React.useCallback(
        (operation: HostedAccountOperation): boolean =>
            isCurrentHostedSessionOwner(queryClient, baseUrl, {
                accountId: operation.accountId,
                generation: operation.sessionGeneration,
            }),
        [baseUrl, queryClient],
    );
    /** The operation's owner (screen, scope) and its logical session both still hold. */
    const isOperationCurrent = React.useCallback(
        (operation: HostedAccountOperation): boolean =>
            operation.isCurrent() && ownsCurrentSession(operation),
        [ownsCurrentSession],
    );

    // Billing activation.
    const [purchaseInflight, setPurchaseInflight] = React.useState(false);
    const [purchaseNeedsFreshEntitlement, setPurchaseNeedsFreshEntitlement] =
        React.useState(false);
    const [revenueCatNativeActionPending, setRevenueCatNativeActionPending] =
        React.useState(false);
    const purchaseMutation = useMutation({
        mutationFn: async ({
            aPackage,
            operation,
        }: {
            aPackage: HostedRevenueCatPackage;
            operation: HostedAccountOperation;
        }) => {
            const previousEntitlementStatus = currentEntitlementStatus;
            const owned = () => isOperationCurrent(operation);
            let purchase;
            setRevenueCatNativeActionPending(true);
            try {
                // The store checks its completed login and the owner at the
                // SDK call itself (RevenueCatAccountService).
                purchase = await props.revenueCat.purchasePackageForAccount(
                    aPackage,
                    { accountId: operation.accountId, isCurrent: owned },
                );
            } finally {
                setRevenueCatNativeActionPending(false);
            }
            if (purchase._tag === "err") {
                throw new HostedAccountChangedError("purchase");
            }
            if (!owned()) {
                // Bought for the operation's account; never attribute it to
                // (or poll for) a newer session or screen.
                throw new HostedAccountChangedError("purchase", true);
            }
            setCachedRevenueCatCustomerInfo(
                queryClient,
                baseUrl,
                operation.accountId,
                purchase.value.customerInfo,
            );
            // The store effect ran for the operation's account: losing the
            // owner from here on is reported as started (it can't be undone)
            // and nothing is confirmed for, or applied to, anyone else.
            const confirmed = await settleStoreEffectForOwner(
                operation,
                owned,
                async () => {
                    await queryClient.fetchQuery({
                        queryKey: hostedQueryKeys.conduits(
                            baseUrl,
                            operation.accountId,
                        ),
                        retry: 1,
                        // The operation's own session only (its account's key).
                        queryFn: async () =>
                            fetchHostedConduitsSnapshot(
                                queryClient,
                                { ...sessionDeps, hostedClient: apiClient },
                                operation.sessionGeneration,
                            ),
                    });
                    return pollConduitsDuringActivationWindow({
                        source: "purchase",
                        isOwned: owned,
                        operation,
                        previousEntitlementStatus,
                        queryClient,
                        baseUrl,
                        now,
                        delay,
                        apiClient,
                        sessionDeps,
                    });
                },
            );
            if (!confirmed) {
                setPurchaseInflight(false);
                setPurchaseNeedsFreshEntitlement(false);
                setRevenuecatNotice(
                    "Purchase complete. We are still confirming your Conduit Cloud subscription. Try again in a few moments.",
                );
            }
        },
        onMutate: () => {
            lastRevenuecatActionRef.current = "purchase";
            setPurchaseInflight(true);
            setPurchaseNeedsFreshEntitlement(
                currentEntitlementStatus === "canceled_not_expired",
            );
            setRevenuecatNotice(null);
        },
        onError: () => {
            setPurchaseInflight(false);
            setPurchaseNeedsFreshEntitlement(false);
        },
    });

    const [restoreInflight, setRestoreInflight] = React.useState(false);
    const restoreMutation = useMutation({
        mutationFn: async ({ operation }: HostedAccountScopedOptions) => {
            const owned = () => isOperationCurrent(operation);
            let restore;
            setRevenueCatNativeActionPending(true);
            try {
                restore = await props.revenueCat.restorePurchasesForAccount({
                    accountId: operation.accountId,
                    isCurrent: owned,
                });
            } finally {
                setRevenueCatNativeActionPending(false);
            }
            if (restore._tag === "err") {
                throw new HostedAccountChangedError("restore_purchases");
            }
            if (!owned()) {
                throw new HostedAccountChangedError("restore_purchases", true);
            }
            const restoreResult = restore.value;
            setCachedRevenueCatCustomerInfo(
                queryClient,
                baseUrl,
                operation.accountId,
                restoreResult.customerInfo,
            );

            // If the customer has no active entitlements after restore,
            // fail immediately instead of polling through the activation window.
            const activeEntitlements = Object.keys(
                restoreResult.customerInfo.entitlements?.active ?? {},
            );
            if (activeEntitlements.length === 0) {
                throw new Error(
                    "No active purchases found to restore. Please subscribe to a plan first.",
                );
            }

            // The store effect ran for the operation's account: losing the
            // owner from here on is reported as started (it can't be undone)
            // and nothing is confirmed for, or applied to, anyone else.
            const confirmed = await settleStoreEffectForOwner(
                operation,
                owned,
                async () => {
                    await queryClient.fetchQuery({
                        queryKey: hostedQueryKeys.conduits(
                            baseUrl,
                            operation.accountId,
                        ),
                        retry: 1,
                        // The operation's own session only (its account's key).
                        queryFn: async () =>
                            fetchHostedConduitsSnapshot(
                                queryClient,
                                { ...sessionDeps, hostedClient: apiClient },
                                operation.sessionGeneration,
                            ),
                    });
                    return pollConduitsDuringActivationWindow({
                        source: "restore",
                        isOwned: owned,
                        operation,
                        previousEntitlementStatus: currentEntitlementStatus,
                        queryClient,
                        baseUrl,
                        now,
                        delay,
                        apiClient,
                        sessionDeps,
                    });
                },
            );
            if (!confirmed) {
                setRestoreInflight(false);
                setRevenuecatNotice(
                    "Purchase restored. We are still confirming your Conduit Cloud subscription. Try again in a few moments.",
                );
            }
        },
        onMutate: () => {
            lastRevenuecatActionRef.current = "restore";
            setRestoreInflight(true);
            setRevenuecatNotice(null);
        },
        onError: () => {
            setRestoreInflight(false);
        },
    });

    // Derived state.
    const lastAuthProvider = authProviderHintQuery.data ?? null;
    const autoRestoreCandidate =
        baseUrl &&
        sessionQuery.isFetched &&
        authProviderHintQuery.isFetched &&
        !sessionQuery.data &&
        lastAuthProvider
            ? `${baseUrl}:${lastAuthProvider}:${sessionQuery.dataUpdatedAt}`
            : null;
    const lastAutoRestoreAttemptRef = React.useRef<string | null>(null);
    React.useEffect(() => {
        if (!autoRestoreCandidate || !lastAuthProvider) {
            return;
        }
        if (signInMutation.isPending || restoreSignInMutation.isPending) {
            return;
        }
        if (lastAutoRestoreAttemptRef.current === autoRestoreCandidate) {
            return;
        }

        lastAutoRestoreAttemptRef.current = autoRestoreCandidate;
        restoreSignInMutation.mutate(lastAuthProvider);
    }, [
        autoRestoreCandidate,
        lastAuthProvider,
        restoreSignInMutation,
        signInMutation.isPending,
    ]);

    const initialSessionResolved =
        !baseUrl ||
        (sessionQuery.isFetched &&
            authProviderHintQuery.isFetched &&
            !restoreSignInMutation.isPending &&
            (autoRestoreCandidate == null ||
                lastAutoRestoreAttemptRef.current === autoRestoreCandidate));
    const accountProfile =
        accountProfileQuery.data ??
        conduitsQuery.data?.account ??
        sessionQuery.data?.accountProfile ??
        null;

    // Keep revenuecatPhase as "purchase_pending" / "restore_pending"
    // until the entitlement is actually confirmed, not just while the
    // mutation is running.  This prevents the home screen from flashing
    // stale UI (e.g. "Restore your Cloud station") while the backend is still
    // processing the webhook after a successful purchase.
    const entitlementConfirmed = isEntitlementAllowed(currentEntitlementStatus);
    const purchaseFullyConfirmed =
        entitlementConfirmed &&
        (!purchaseNeedsFreshEntitlement ||
            currentEntitlementStatus !== "canceled_not_expired");
    // Clear the inflight flags once the entitlement reaches its final
    // post-purchase state.  Using manual flags instead of
    // purchaseMutation.isSuccess avoids the stale-success problem where
    // a previous purchase keeps the phase stuck on "purchase_pending"
    // long after the entitlement has cycled back to a non-active state.
    React.useEffect(() => {
        if (purchaseInflight && purchaseFullyConfirmed) {
            setPurchaseInflight(false);
            setPurchaseNeedsFreshEntitlement(false);
        }
        if (restoreInflight && entitlementConfirmed) {
            setRestoreInflight(false);
        }
    }, [
        entitlementConfirmed,
        purchaseFullyConfirmed,
        purchaseInflight,
        restoreInflight,
    ]);
    const revenuecatPhase = resolveRevenueCatPhase({
        hasSession: Boolean(sessionQuery.data),
        purchasePending: purchaseMutation.isPending || purchaseInflight,
        restorePending: restoreMutation.isPending || restoreInflight,
        bootstrapSucceeded: revenueCatBootstrapQuery.isSuccess,
        hasError:
            revenueCatBootstrapQuery.isError ||
            purchaseMutation.isError ||
            restoreMutation.isError,
    });
    const revenuecatError = resolveRevenueCatError({
        notice: revenuecatNotice,
        bootstrap: revenueCatBootstrapQuery,
        purchase: purchaseMutation,
        restore: restoreMutation,
        lastAction: lastRevenuecatActionRef.current,
    });
    const authError = resolveAuthError({
        hasSession: Boolean(sessionQuery.data),
        signIn: signInMutation,
        startEmailCodeSignIn: startEmailCodeSignInMutation,
        completeEmailCodeSignIn: completeEmailCodeSignInMutation,
        signInWithTicket: signInWithTicketMutation,
    });

    const experienceState = React.useMemo(
        () =>
            selectHostedExperienceState({
                session: sessionQuery.data ?? null,
                authPending:
                    signInMutation.isPending ||
                    startEmailCodeSignInMutation.isPending ||
                    completeEmailCodeSignInMutation.isPending ||
                    signInWithTicketMutation.isPending ||
                    restoreSignInMutation.isPending,
                authError,
                revenuecatPhase,
                revenuecatError,
                accountProfile,
                conduitsSnapshot: conduitsQuery.data ?? null,
                conduitsError: conduitsQuery.isError
                    ? toErrorMessage(conduitsQuery.error)
                    : null,
                conduitsUpdatedAtMs: conduitsQuery.dataUpdatedAt,
                lastUpdatedAtMs: [
                    sessionQuery.dataUpdatedAt,
                    accountProfileQuery.dataUpdatedAt,
                    conduitsQuery.dataUpdatedAt,
                    revenueCatBootstrapQuery.dataUpdatedAt,
                ].filter((value) => value > 0),
            }),
        [
            accountProfile,
            accountProfileQuery.dataUpdatedAt,
            authError,
            conduitsQuery.data,
            conduitsQuery.dataUpdatedAt,
            conduitsQuery.error,
            conduitsQuery.isError,
            revenueCatBootstrapQuery.dataUpdatedAt,
            revenuecatError,
            revenuecatPhase,
            sessionQuery.data,
            sessionQuery.dataUpdatedAt,
            signInMutation.isPending,
            startEmailCodeSignInMutation.isPending,
            completeEmailCodeSignInMutation.isPending,
            signInWithTicketMutation.isPending,
            restoreSignInMutation.isPending,
        ],
    );

    const hostedSnapshotBootstrapPending =
        Boolean(sessionQuery.data) &&
        !conduitsQuery.data &&
        !conduitsQuery.isError &&
        conduitsQuery.isFetching;

    // Actions.
    const pollConduitsOnce = React.useCallback(async () => {
        const session = await ensureHostedSession(queryClient, sessionDeps);
        await queryClient.fetchQuery({
            queryKey: hostedQueryKeys.conduits(baseUrl, session.accountId),
            retry: 1,
            queryFn: async () =>
                fetchHostedConduitsSnapshot(queryClient, {
                    ...sessionDeps,
                    hostedClient: apiClient,
                }),
        });
    }, [apiClient, baseUrl, queryClient, sessionDeps]);

    const refreshSessionIfNeeded = React.useCallback(async () => {
        assertConfiguredBaseUrl(baseUrl);
        return ensureHostedSession(queryClient, sessionDeps);
    }, [baseUrl, queryClient, sessionDeps]);

    const requireSessionForAccount = React.useCallback(
        async (
            operation: HostedAccountOperation,
        ): Promise<TaggedResult<HostedSession, HostedSessionLookupError>> => {
            assertConfiguredBaseUrl(baseUrl);
            const result = await lookupHostedSessionForOperation(
                operation,
                // Never refreshes or returns another logical session.
                () =>
                    ensureHostedSession(
                        queryClient,
                        sessionDeps,
                        operation.sessionGeneration,
                    ),
                () => currentHostedSessionOwner(queryClient, baseUrl) === null,
            );
            return result._tag === "ok" && !ownsCurrentSession(operation)
                ? errResult(new HostedAccountChangedError(operation.name))
                : result;
        },
        [baseUrl, ownsCurrentSession, queryClient, sessionDeps],
    );

    const refreshSessionForAccount = React.useCallback(
        async (
            operation: HostedAccountOperation,
        ): Promise<TaggedResult<HostedSession, HostedSessionLookupError>> => {
            assertConfiguredBaseUrl(baseUrl);
            // Never refresh (or wait for) another session generation.
            if (!isOperationCurrent(operation)) {
                return errResult(new HostedAccountChangedError(operation.name));
            }
            const result = await lookupHostedSessionForOperation(
                operation,
                () =>
                    refreshHostedSession(
                        queryClient,
                        sessionDeps,
                        operation.sessionGeneration,
                    ),
                () => currentHostedSessionOwner(queryClient, baseUrl) === null,
            );
            return result._tag === "ok" && !ownsCurrentSession(operation)
                ? errResult(new HostedAccountChangedError(operation.name))
                : result;
        },
        [
            baseUrl,
            isOperationCurrent,
            ownsCurrentSession,
            queryClient,
            sessionDeps,
        ],
    );

    const currentSessionOwner = React.useCallback(
        () => currentHostedSessionOwner(queryClient, baseUrl),
        [baseUrl, queryClient],
    );

    const refreshSession = React.useCallback(async () => {
        assertConfiguredBaseUrl(baseUrl);
        return refreshHostedSession(queryClient, sessionDeps);
    }, [baseUrl, queryClient, sessionDeps]);

    const signIn = React.useCallback(
        async (provider: OAuthProvider, options?: { signal?: AbortSignal }) => {
            const generation = ++signInGeneration.current;
            return signInMutation.mutateAsync({
                provider,
                options,
                generation,
            });
        },
        [signInMutation],
    );
    const startEmailCodeSignIn = React.useCallback(
        async (email: string) => {
            await startEmailCodeSignInMutation.mutateAsync(email);
        },
        [startEmailCodeSignInMutation],
    );
    const completeEmailCodeSignIn = React.useCallback(
        async (code: string) =>
            completeEmailCodeSignInMutation.mutateAsync(code),
        [completeEmailCodeSignInMutation],
    );
    const signInWithTicket = React.useCallback(
        async (ticket: string) => signInWithTicketMutation.mutateAsync(ticket),
        [signInWithTicketMutation],
    );

    const stopPersonalCompartmentSync = personalCompartmentSync.stop;
    /**
     * Ends the current logical session (see `HostedSessionEnding`). The
     * auth SDK signs out first (it can be slow; new sign-ins are not held
     * back). Then one synchronous decision, for the session it ends only:
     * memory (session, hosted caches, provider hint) is signed out and a
     * new signed-out generation starts. The storage deletes follow in
     * decision order and are not sent once a newer decision exists, so a
     * session committed after this decision keeps its memory, caches and
     * storage.
     */
    const endSession = React.useCallback(
        async (
            options?: HostedSignOutOptions,
        ): Promise<HostedSessionEnding> => {
            stopPersonalCompartmentSync();
            signInMutation.reset();
            startEmailCodeSignInMutation.reset();
            completeEmailCodeSignInMutation.reset();
            signInWithTicketMutation.reset();
            restoreSignInMutation.reset();
            purchaseMutation.reset();
            restoreMutation.reset();
            updateAccountAliasMutation.reset();
            setRevenueCatNativeActionPending(false);
            setPurchaseInflight(false);
            setPurchaseNeedsFreshEntitlement(false);
            setRestoreInflight(false);
            setRevenuecatNotice(null);

            // The logical session this sign-out ends: a sign-in that commits
            // while the auth SDK signs out is newer and is never signed out
            // by this call.
            const ending = currentHostedSessionGeneration(queryClient, baseUrl);
            try {
                await authService.signOut(options);
            } catch {}
            if (
                currentHostedSessionGeneration(queryClient, baseUrl) !==
                    ending &&
                currentHostedSessionOwner(queryClient, baseUrl) !== null
            ) {
                return { kind: "superseded" };
            }

            // The decision, with no await until every memory change is made.
            // A failed delete is recorded by the session store itself
            // (`signOutCleanup`), even if this provider is gone by then.
            const sessionDeleted = clearHostedSessionState(
                queryClient,
                sessionDeps,
                { offerCleanup: true },
            );
            const generation = currentHostedSessionGeneration(
                queryClient,
                baseUrl,
            );
            clearHostedExperienceQueryCache(queryClient, baseUrl);
            forgetAuthProvider(generation);

            try {
                await sessionDeleted;
            } catch {
                recordClientEventProblem(
                    "hosted.sign_out.storage_failed",
                    "Hosted sign-out could not delete the stored session",
                );
                return { kind: "signed_out", generation, stored: false };
            }
            return { kind: "signed_out", generation, stored: true };
        },
        [
            baseUrl,
            stopPersonalCompartmentSync,
            purchaseMutation,
            queryClient,
            restoreMutation,
            restoreSignInMutation,
            sessionDeps,
            signInMutation,
            startEmailCodeSignInMutation,
            completeEmailCodeSignInMutation,
            signInWithTicketMutation,
            updateAccountAliasMutation,
            authService,
            forgetAuthProvider,
        ],
    );

    const signOut = React.useCallback(
        async (options?: HostedSignOutOptions) => {
            // A failed stored-session delete is offered as `signOutCleanup`.
            await endSession(options);
        },
        [endSession],
    );

    /** The store's cleanup record, offered while signed out. */
    const signOutCleanup = React.useMemo<HostedSignOutCleanup | null>(() => {
        if (!signOutCleanupRecord || sessionQuery.data) return null;
        const { generation, retrying } = signOutCleanupRecord;
        return {
            generation,
            pending: retrying !== null,
            retry: () =>
                retryHostedSignOutCleanup(queryClient, sessionDeps, generation),
        };
    }, [queryClient, sessionDeps, sessionQuery.data, signOutCleanupRecord]);

    const deleteAccount = React.useCallback(
        async ({
            operation,
            stayOnPage,
        }: HostedAccountDeleteOptions): Promise<
            TaggedResult<HostedAccountDeletion, HostedAccountDeleteError>
        > => {
            const changed = (effectStarted: boolean) =>
                errResult(
                    new HostedAccountChangedError(
                        "delete_account",
                        effectStarted,
                    ),
                );
            // May wait for a (shared) token refresh. Expected lookup
            // failures are values, already checked against the owner.
            let session: Awaited<ReturnType<typeof requireSessionForAccount>>;
            try {
                session = await requireSessionForAccount(operation);
            } catch (defect) {
                const reported = reportHostedAccountActionDefect(
                    "delete_account",
                    defect,
                );
                return isOperationCurrent(operation)
                    ? errResult(reported)
                    : changed(false);
            }
            if (session._tag === "err") return session;
            // Immediately before the effect.
            if (
                !isOperationCurrent(operation) ||
                session.value.accountId !== operation.accountId
            ) {
                return changed(false);
            }
            // The deleted account's own token: a later session can't be substituted.
            let deleted: Awaited<ReturnType<HostedApiClient["deleteAccount"]>>;
            try {
                deleted = await apiClient.deleteAccount(
                    session.value.accessToken,
                );
            } catch (defect) {
                const reported = reportHostedAccountActionDefect(
                    "delete_account",
                    defect,
                );
                return isOperationCurrent(operation)
                    ? errResult(reported)
                    : changed(true);
            }
            // The request was sent: whatever its outcome, it is reported
            // only to a still-current owner (a failure as retryable, a
            // success as below); otherwise it belongs to nobody on screen.
            const reportable = isOperationCurrent(operation);
            if (deleted._tag === "err") {
                return reportable ? deleted : changed(true);
            }
            // The account is gone: sign its session out unless a newer one
            // already replaced it (the screen may have left meanwhile).
            if (!ownsCurrentSession(operation)) return changed(true);
            const ended = await endSession({ stayOnPage });
            if (!reportable || ended.kind !== "signed_out") {
                return changed(true);
            }
            // Signed out by this deletion: the proof that the owner's own
            // deletion completed, owned by the signed-out session it
            // produced and by the operation's page and intent (which
            // survive this sign-out, not a navigation or a new link).
            const signedOut = ended.generation;
            const deletion: HostedAccountDeletion = {
                operation,
                isFeedbackOwned: () =>
                    operation.intent.isLive() &&
                    currentHostedSessionGeneration(queryClient, baseUrl) ===
                        signedOut,
            };
            return deletion.isFeedbackOwned()
                ? okResult(deletion)
                : changed(true);
        },
        [
            apiClient,
            baseUrl,
            endSession,
            isOperationCurrent,
            ownsCurrentSession,
            queryClient,
            requireSessionForAccount,
        ],
    );

    // Provider value.
    const value = React.useMemo<HostedExperienceContextValue>(
        () => ({
            authReadiness: authService.readiness ?? { status: "ready" },
            state: experienceState,
            initialSessionResolved,
            isOffline,
            hostedSnapshotBootstrapPending,
            revenueCatNativeActionPending,
            lastAuthProvider,
            personalPairingIdentityChoice: personalCompartmentSync.choice,
            signOutCleanup,
            signIn,
            startEmailCodeSignIn,
            completeEmailCodeSignIn,
            signInWithTicket,
            signOut,
            deleteAccount,
            pollConduitsOnce,
            refreshSessionIfNeeded,
            requireSessionForAccount,
            refreshSessionForAccount,
            currentSessionOwner,
            refreshSession,
            restorePurchases: async (options) =>
                restoreMutation.mutateAsync(options),
            purchasePackage: async (aPackage, options) =>
                purchaseMutation.mutateAsync({
                    aPackage,
                    operation: options.operation,
                }),
            updateAccountAlias: async (alias) =>
                updateAccountAliasMutation.mutateAsync(alias),
        }),
        [
            authService.readiness,
            initialSessionResolved,
            isOffline,
            deleteAccount,
            hostedSnapshotBootstrapPending,
            lastAuthProvider,
            personalCompartmentSync.choice,
            signOutCleanup,
            pollConduitsOnce,
            purchaseMutation,
            revenueCatNativeActionPending,
            refreshSession,
            refreshSessionIfNeeded,
            requireSessionForAccount,
            refreshSessionForAccount,
            currentSessionOwner,
            restoreMutation,
            startEmailCodeSignIn,
            completeEmailCodeSignIn,
            signInWithTicket,
            signIn,
            signOut,
            experienceState,
            updateAccountAliasMutation,
        ],
    );

    return (
        <HostedExperienceContext.Provider value={value}>
            {props.children}
        </HostedExperienceContext.Provider>
    );
}

interface ErrorState {
    isError: boolean;
    error: unknown;
}

function resolveRevenueCatPhase(input: {
    hasSession: boolean;
    purchasePending: boolean;
    restorePending: boolean;
    bootstrapSucceeded: boolean;
    hasError: boolean;
}): HostedRevenueCatPhase {
    if (!input.hasSession) {
        return "uninitialized";
    }
    if (input.purchasePending) {
        return "purchase_pending";
    }
    if (input.restorePending) {
        return "restore_pending";
    }
    if (input.bootstrapSucceeded) {
        return "ready";
    }
    if (input.hasError) {
        return "error";
    }
    return "uninitialized";
}

function resolveRevenueCatError(input: {
    notice: string | null;
    bootstrap: ErrorState;
    purchase: ErrorState;
    restore: ErrorState;
    lastAction: "purchase" | "restore" | null;
}): string | null {
    if (input.notice) {
        return input.notice;
    }
    if (input.bootstrap.isError) {
        return toErrorMessage(input.bootstrap.error);
    }
    if (input.purchase.isError && input.lastAction === "purchase") {
        return toErrorMessage(input.purchase.error);
    }
    if (input.restore.isError && input.lastAction === "restore") {
        return toErrorMessage(input.restore.error);
    }
    return null;
}

function resolveAuthError(input: {
    hasSession: boolean;
    signIn: ErrorState;
    startEmailCodeSignIn: ErrorState;
    completeEmailCodeSignIn: ErrorState;
    signInWithTicket: ErrorState;
}): string | null {
    if (input.hasSession) {
        return null;
    }
    if (input.signIn.isError) {
        return toHostedAuthUserMessage(input.signIn.error);
    }
    if (input.startEmailCodeSignIn.isError) {
        return toHostedAuthUserMessage(input.startEmailCodeSignIn.error);
    }
    if (input.completeEmailCodeSignIn.isError) {
        return toHostedAuthUserMessage(input.completeEmailCodeSignIn.error);
    }
    if (input.signInWithTicket.isError) {
        return toHostedAuthUserMessage(input.signInWithTicket.error);
    }
    return null;
}

function toHostedAuthUserMessage(error: unknown): string | null {
    if (error instanceof HostedAuthServiceError) {
        return error.code === "cancelled" ? null : error.userMessage;
    }
    return toErrorMessage(error);
}

function setCachedRevenueCatCustomerInfo(
    queryClient: QueryClient,
    baseUrl: string,
    accountId: string,
    customerInfo: HostedCustomerInfo,
): void {
    queryClient.setQueryData(
        hostedQueryKeys.revenueCat(baseUrl, accountId),
        customerInfo,
    );
}

function setCachedAuthProviderHint(
    queryClient: QueryClient,
    baseUrl: string,
    provider: OAuthProvider | null,
): void {
    queryClient.setQueryData(
        hostedQueryKeys.authProviderHint(baseUrl),
        provider,
    );
}

function clearHostedExperienceQueryCache(
    queryClient: QueryClient,
    baseUrl: string,
): void {
    queryClient.removeQueries({ queryKey: hostedQueryKeys.root(baseUrl) });
    queryClient.removeQueries({ queryKey: [QUERYKEY_HOSTED_STATS_SUMMARY] });
    queryClient.removeQueries({ queryKey: [QUERYKEY_HOSTED_STATS_RECENT] });
    queryClient.removeQueries({ queryKey: [QUERYKEY_HOSTED_STATS_LIVE] });
    queryClient.setQueryData(hostedQueryKeys.session(baseUrl), null);
    // Keep a failed hint deletion from immediately triggering auth restoration.
    setCachedAuthProviderHint(queryClient, baseUrl, null);
}

async function configureRevenueCatForSession(input: {
    revenueCat: RevenueCatContextValue;
    accountId: string;
    revenueCatPublicKeys?: RevenueCatPublicKeys;
}): Promise<HostedCustomerInfo | null> {
    if (!input.revenueCatPublicKeys) {
        return null;
    }

    // Resolves with the customer info of `accountId`'s completed login.
    return input.revenueCat.initialize({
        publicKeys: input.revenueCatPublicKeys,
        accountId: input.accountId,
    });
}

function normalizeBaseUrl(baseUrl: string): string {
    return baseUrl.trim().replace(/\/$/, "");
}

function assertConfiguredBaseUrl(baseUrl: string): void {
    if (!baseUrl) {
        throw new Error("Hosted experience base URL is not configured");
    }
}

function toErrorMessage(error: unknown): string {
    if (error instanceof Error) {
        return error.message;
    }

    return "Unexpected error";
}

/**
 * Runs the follow-up of a store effect that already ran for `operation`:
 * once its owner is gone (during or after `work`) the result is
 * `HostedAccountChangedError` with `effectStarted`, never a failure or a
 * confirmation for whoever owns the page now.
 */
async function settleStoreEffectForOwner<T>(
    operation: HostedAccountOperation,
    owned: () => boolean,
    work: () => Promise<T>,
): Promise<T> {
    let value: T;
    try {
        value = await work();
    } catch (error) {
        if (owned() || error instanceof HostedAccountChangedError) throw error;
        throw new HostedAccountChangedError(operation.name, true);
    }
    if (!owned()) throw new HostedAccountChangedError(operation.name, true);
    return value;
}

async function pollConduitsDuringActivationWindow(input: {
    source: "purchase" | "restore";
    /** Polling stops (unconfirmed) once the action's owner is gone. */
    isOwned: () => boolean;
    /** Polls only the operation's own account and logical session. */
    operation: HostedAccountOperation;
    previousEntitlementStatus: HostedEntitlementStatus;
    queryClient: ReturnType<typeof useQueryClient>;
    baseUrl: string;
    now: () => number;
    delay: (ms: number) => Promise<void>;
    apiClient: HostedApiClient;
    sessionDeps: HostedSessionDependencies;
}): Promise<boolean> {
    const startedAtMs = input.now();
    const maxDurationMs = 25_000;
    const intervalMs = 1_000;

    while (input.now() - startedAtMs < maxDurationMs) {
        if (!input.isOwned()) return false;
        // Mark stale before fetching so we never return the pre-poll snapshot,
        // but do not refetch active observers here; fetchQuery below performs
        // the single activation poll request.
        const queryKey = hostedQueryKeys.conduits(
            input.baseUrl,
            input.operation.accountId,
        );
        await input.queryClient.invalidateQueries({
            queryKey,
            refetchType: "none",
        });
        const snapshot = await input.queryClient.fetchQuery({
            queryKey,
            staleTime: 0,
            retry: 1,
            queryFn: async () =>
                fetchHostedConduitsSnapshot(
                    input.queryClient,
                    { ...input.sessionDeps, hostedClient: input.apiClient },
                    input.operation.sessionGeneration,
                ),
        });
        if (!input.isOwned()) return false;
        if (isActivationSnapshotConfirmed(input, snapshot)) {
            return true;
        }
        await input.delay(intervalMs);
    }

    return false;
}

function isActivationSnapshotConfirmed(
    input: {
        source: "purchase" | "restore";
        previousEntitlementStatus: HostedEntitlementStatus;
    },
    snapshot: ConduitsSnapshot,
): boolean {
    const entitlementStatus = normalizeHostedEntitlementStatus(
        snapshot.entitlement.status,
    );
    if (!isEntitlementAllowed(entitlementStatus)) {
        return false;
    }

    return !(
        input.source === "purchase" &&
        input.previousEntitlementStatus === "canceled_not_expired" &&
        entitlementStatus === "canceled_not_expired"
    );
}

function defaultDelay(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}
