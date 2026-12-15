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
import { base64urlnopad } from "@scure/base";
import { QueryClient } from "@tanstack/react-query";
import React from "react";
import { AppState, Platform } from "react-native";

import { timedLog } from "@/src/common/utils";
import { QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID } from "@/src/constants";
import {
    HostedApiClientRequestError,
    HostedPersonalCompartmentIdClient,
    HostedPersonalCompartmentIdConflictError,
    HostedPersonalCompartmentIdRateLimitedError,
    HostedPersonalCompartmentIdReplaceUnsupportedError,
    createHostedApiClient,
    createHostedPersonalCompartmentIdClient,
} from "@/src/hosted/apiClient";
import { hostedQueryKeys } from "@/src/hosted/queryKeys";
import { HostedSession } from "@/src/hosted/sessionClient";
import {
    HostedSessionDependencies,
    withHostedSessionRecovery,
} from "@/src/hosted/sessionQueries";
import { PersonalCompartmentId } from "@/src/pairing/compartmentId";
import {
    PersonalPairingIdentityChoice,
    PersonalPairingIdentityChoiceController,
    PersonalPairingIdentityChoiceError,
    PersonalPairingKeepOutcome,
    decidePersonalPairingIdentity,
} from "@/src/pairing/identitySync";
import {
    linkPersonalPairingIdentity,
    loadAndroidPersonalCompartmentId,
    loadLegacyDerivedPersonalCompartmentId,
    loadPersonalPairingIdentity,
    reconcileAndroidPersonalCompartmentId,
} from "@/src/personalCompartmentId";

/**
 * `idle`: a burst may start. `running`: one is in flight. `complete`: synced;
 * a foreground re-check starts another. `choice`: the Choice is open or was
 * deferred: no sync and no foreground re-check until the next session start.
 */
interface CompartmentSyncScope {
    accountId: string;
    status: "idle" | "running" | "complete" | "choice";
    /** Idempotency keys for the automatic signed-out reset push. */
    pushReplaceKey: string | null;
    pushRollKey: string | null;
    /**
     * The local ID an open or deferred Choice was evaluated for; any other
     * local write (for example a reset) invalidates that Choice.
     */
    choiceLocalId: PersonalCompartmentId | null;
}

/** Bounded `409` re-evaluations within one attempt (concurrent changes). */
const MAX_REEVALUATIONS = 3;
/** HCB default when a `429` omits `retry_after_seconds`. */
const DEFAULT_RETRY_AFTER_SECONDS = 60;

type HostedApiClient = Pick<
    ReturnType<typeof createHostedApiClient>,
    "setPersonalCompartmentId"
>;

export interface HostedPersonalCompartmentSync {
    /** Invalidates current work immediately (sign-out, before auth cleanup). */
    stop(): void;
    /** The device/account Choice; stable for the provider's lifetime. */
    readonly choice: PersonalPairingIdentityChoiceController;
}

function newIdempotencyKey(prefix: string): string {
    return `${prefix}-${base64urlnopad.encode(randomBytes(18))}`;
}

/** `409 personal_compartment_id_conflict` without a current ID: the account has none. */
function isConflictWithoutCurrent(error: unknown): boolean {
    return (
        error instanceof HostedApiClientRequestError &&
        !(error instanceof HostedPersonalCompartmentIdConflictError) &&
        error.status === 409 &&
        error.code === "personal_compartment_id_conflict"
    );
}

/**
 * Device/account pairing identity sync (Android only). On every account
 * session start and every app foreground the local ID is posted via reserve;
 * a `409` is resolved by the case table in `decidePersonalPairingIdentity`:
 * link, push a signed-out reset (`replace`, fallback `roll`), adopt silently,
 * or ask (Choice). Failed bursts recover on reconnect/foreground. Errors never
 * fail sign-in and never log identities or payloads.
 */
export function useHostedPersonalCompartmentSync(input: {
    queryClient: QueryClient;
    sessionDeps: HostedSessionDependencies;
    apiClient: HostedApiClient;
    /** Roll/replace endpoints; defaults to the session's base URL (test seam). */
    changeClient?: HostedPersonalCompartmentIdClient;
    isOffline: boolean;
    delay: (ms: number) => Promise<void>;
}): HostedPersonalCompartmentSync {
    const { queryClient, sessionDeps, apiClient, isOffline, delay } = input;
    const defaultChangeClient = React.useMemo(
        () =>
            createHostedPersonalCompartmentIdClient({
                baseUrl: sessionDeps.baseUrl,
            }),
        [sessionDeps.baseUrl],
    );
    const changeClient = input.changeClient ?? defaultChangeClient;
    const offline = React.useRef(isOffline);
    const recover = React.useRef(() => {});
    const stop = React.useRef(() => {});
    const choiceStore = React.useRef(createChoiceStore()).current;
    const choiceActions = React.useRef<ChoiceActions>(inertChoiceActions);

    React.useEffect(() => {
        const wasOffline = offline.current;
        offline.current = isOffline;
        if (wasOffline && !isOffline) recover.current();
    }, [isOffline]);

    React.useEffect(() => {
        if (Platform.OS !== "android" || !sessionDeps.baseUrl) return;
        const sessionKey = hostedQueryKeys.session(sessionDeps.baseUrl);
        const localKey = [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID];
        let accountId: string | null = null;
        let scope: CompartmentSyncScope | null = null;
        const currentSession = () =>
            queryClient.getQueryData<HostedSession | null>(sessionKey);
        const scopeIsCurrent = (attemptScope: CompartmentSyncScope) => () =>
            scope === attemptScope &&
            currentSession()?.accountId === attemptScope.accountId;

        /** Runs `request` with the scope's session; null once stale. */
        async function withScopeSession<T>(
            attemptScope: CompartmentSyncScope,
            isCurrent: () => boolean,
            request: (accessToken: string) => Promise<T>,
        ): Promise<{ value: T } | null> {
            const result = await withHostedSessionRecovery(
                queryClient,
                sessionDeps,
                async (session) => {
                    if (
                        !isCurrent() ||
                        session.accountId !== attemptScope.accountId
                    )
                        return null;
                    try {
                        return { value: await request(session.accessToken) };
                    } catch (error) {
                        // In particular, a stale 401 must not initiate token recovery.
                        if (!isCurrent()) return null;
                        throw error;
                    }
                },
            );
            return result && isCurrent() ? result : null;
        }

        /** Reserve: the account's current ID (equal to local on success). */
        async function reserve(
            attemptScope: CompartmentSyncScope,
            isCurrent: () => boolean,
            localId: PersonalCompartmentId,
        ): Promise<PersonalCompartmentId | null> {
            const result = await withScopeSession(
                attemptScope,
                isCurrent,
                async (token) => {
                    try {
                        return await apiClient.setPersonalCompartmentId(
                            token,
                            localId,
                        );
                    } catch (error) {
                        if (
                            error instanceof
                            HostedPersonalCompartmentIdConflictError
                        )
                            return error.currentPersonalCompartmentId;
                        throw error;
                    }
                },
            );
            return result?.value ?? null;
        }

        /** Adopts `id` as desired identity and links it (serialized, stale-guarded). */
        async function adopt(
            attemptScope: CompartmentSyncScope,
            isCurrent: () => boolean,
            id: PersonalCompartmentId,
            expectedLocalId: PersonalCompartmentId,
            publish: boolean,
        ): Promise<"committed" | "stale" | "unavailable"> {
            await queryClient.cancelQueries({ queryKey: localKey });
            const result = await reconcileAndroidPersonalCompartmentId(
                id,
                isCurrent,
                { kind: "link", accountId: attemptScope.accountId },
                { expectedLocalId },
            );
            if (result !== "committed" || !isCurrent())
                return result === "unavailable" ? result : "stale";
            // The inproxy owner re-hydrates and dispatches it; native readback
            // is the acknowledgement (sharing surfaces show readback only).
            if (publish) queryClient.setQueryData(localKey, id);
            return "committed";
        }

        async function link(
            attemptScope: CompartmentSyncScope,
            isCurrent: () => boolean,
            localId: PersonalCompartmentId,
        ): Promise<"committed" | "stale" | "unavailable"> {
            const result = await linkPersonalPairingIdentity(
                attemptScope.accountId,
                localId,
                isCurrent,
            );
            if (result === "committed" && isCurrent())
                queryClient.setQueryData(localKey, localId);
            return result;
        }

        /**
         * One sync attempt. `done`: linked/adopted/pushed. `choice`: the
         * Choice was published. `retry`: storage unavailable. `stop`: no local
         * ID yet, or the scope went stale.
         */
        async function syncOnce(
            attemptScope: CompartmentSyncScope,
            isCurrent: () => boolean,
        ): Promise<"done" | "choice" | "retry" | "stop"> {
            const hadCachedLocal =
                queryClient.getQueryData<PersonalCompartmentId | null>(
                    localKey,
                ) != null;
            let localId = await queryClient.fetchQuery({
                queryKey: localKey,
                staleTime: Infinity,
                queryFn: loadAndroidPersonalCompartmentId,
            });
            if (!isCurrent() || offline.current) return "stop";
            // Nothing to sync yet; localIdChanged restarts the burst once one exists.
            if (!localId) return "stop";
            let deprecatedDefaultId: PersonalCompartmentId | null | undefined;
            if (hadCachedLocal) {
                deprecatedDefaultId =
                    await loadLegacyDerivedPersonalCompartmentId();
                if (
                    deprecatedDefaultId != null &&
                    localId === deprecatedDefaultId
                ) {
                    const rotated = await loadAndroidPersonalCompartmentId();
                    if (rotated && rotated !== deprecatedDefaultId) {
                        // Publish even if the account scope ended mid-rotation so
                        // the station does not stay on the deprecated cached ID.
                        queryClient.setQueryData(localKey, rotated);
                        localId = rotated;
                    } else {
                        return "retry";
                    }
                }
                if (!isCurrent() || offline.current) return "stop";
            }
            let accountCompartmentId = await reserve(
                attemptScope,
                isCurrent,
                localId,
            );
            for (let round = 0; ; round++) {
                if (!accountCompartmentId || !isCurrent()) return "stop";
                if (round > MAX_REEVALUATIONS)
                    throw new Error("Personal compartment changed repeatedly");
                const [identity, resolvedDeprecated] = await Promise.all([
                    loadPersonalPairingIdentity(),
                    deprecatedDefaultId !== undefined
                        ? Promise.resolve(deprecatedDefaultId)
                        : loadLegacyDerivedPersonalCompartmentId(),
                ]);
                deprecatedDefaultId = resolvedDeprecated;
                if (!isCurrent()) return "stop";
                if (
                    deprecatedDefaultId != null &&
                    localId === deprecatedDefaultId
                ) {
                    const rotated = await loadAndroidPersonalCompartmentId();
                    if (rotated && rotated !== deprecatedDefaultId) {
                        queryClient.setQueryData(localKey, rotated);
                        localId = rotated;
                    } else {
                        return "retry";
                    }
                    if (!isCurrent() || offline.current) return "stop";
                }
                const decision = decidePersonalPairingIdentity({
                    accountId: attemptScope.accountId,
                    localId,
                    accountCompartmentId,
                    identity,
                    deprecatedDefaultId,
                });
                switch (decision.action) {
                    case "link":
                        return outcome(
                            await link(attemptScope, isCurrent, localId),
                        );
                    case "adopt":
                        return outcome(
                            await adopt(
                                attemptScope,
                                isCurrent,
                                accountCompartmentId,
                                localId,
                                true,
                            ),
                        );
                    case "choose":
                        // The query cache can lag a write (e.g. a reset
                        // committed but not yet published): ask only about
                        // the ID the station stores now.
                        if (
                            (await readStoredLocalId()) !== localId ||
                            !isCurrent()
                        )
                            return "stop";
                        publishChoice(attemptScope, {
                            localId,
                            accountCompartmentId,
                        });
                        return "choice";
                    case "push-reset": {
                        const pushed = await pushSignedOutReset(
                            attemptScope,
                            isCurrent,
                            localId,
                            accountCompartmentId,
                            deprecatedDefaultId,
                        );
                        if (pushed.kind === "reevaluate") {
                            accountCompartmentId = pushed.accountCompartmentId;
                            continue;
                        }
                        return outcome(pushed.result);
                    }
                }
            }
        }

        function outcome(
            result: "committed" | "stale" | "unavailable",
        ): "done" | "retry" | "stop" {
            return result === "committed"
                ? "done"
                : result === "unavailable"
                  ? "retry"
                  : "stop";
        }

        /**
         * Signed-out reset on the linked account: `replace(local,
         * expected=account)` makes the reset the account's ID; an HCB without
         * `replace` gets a `roll` instead, adopted, so the pre-reset link dies.
         */
        async function pushSignedOutReset(
            attemptScope: CompartmentSyncScope,
            isCurrent: () => boolean,
            localId: PersonalCompartmentId,
            accountCompartmentId: PersonalCompartmentId,
            deprecatedDefaultId: PersonalCompartmentId | null,
        ): Promise<
            | {
                  kind: "result";
                  result: "committed" | "stale" | "unavailable";
              }
            | {
                  kind: "reevaluate";
                  accountCompartmentId: PersonalCompartmentId | null;
              }
        > {
            attemptScope.pushReplaceKey ??=
                newIdempotencyKey("pairing-reset-push");
            const replaceKey = attemptScope.pushReplaceKey;
            try {
                const replaced = await withScopeSession(
                    attemptScope,
                    isCurrent,
                    (token) =>
                        changeClient.replacePersonalCompartmentId(token, {
                            personalCompartmentId: localId,
                            expectedPersonalCompartmentId: accountCompartmentId,
                            idempotencyKey: replaceKey,
                        }),
                );
                if (!replaced) return { kind: "result", result: "stale" };
                attemptScope.pushReplaceKey = null;
                if (replaced.value.personalCompartmentId !== localId)
                    return {
                        kind: "reevaluate",
                        accountCompartmentId:
                            replaced.value.personalCompartmentId,
                    };
                return {
                    kind: "result",
                    result: await link(attemptScope, isCurrent, localId),
                };
            } catch (error) {
                if (error instanceof HostedPersonalCompartmentIdConflictError) {
                    attemptScope.pushReplaceKey = null;
                    return {
                        kind: "reevaluate",
                        accountCompartmentId:
                            error.currentPersonalCompartmentId,
                    };
                }
                if (isConflictWithoutCurrent(error)) {
                    // The account has no ID now: reserve takes the local one.
                    attemptScope.pushReplaceKey = null;
                    return {
                        kind: "reevaluate",
                        accountCompartmentId: await reserve(
                            attemptScope,
                            isCurrent,
                            localId,
                        ),
                    };
                }
                if (
                    !(
                        error instanceof
                        HostedPersonalCompartmentIdReplaceUnsupportedError
                    )
                )
                    throw error;
            }
            attemptScope.pushRollKey ??= newIdempotencyKey(
                "pairing-reset-push-roll",
            );
            const rollKey = attemptScope.pushRollKey;
            const rolled = await withScopeSession(
                attemptScope,
                isCurrent,
                (token) =>
                    changeClient.rollPersonalCompartmentId(token, rollKey),
            );
            if (!rolled) return { kind: "result", result: "stale" };
            if (
                deprecatedDefaultId != null &&
                rolled.value.personalCompartmentId === deprecatedDefaultId
            ) {
                // Never adopt this device's deprecated default from a roll.
                throw new Error("Personal compartment roll returned legacy ID");
            }
            const result = await adopt(
                attemptScope,
                isCurrent,
                rolled.value.personalCompartmentId,
                localId,
                true,
            );
            if (result === "committed") attemptScope.pushRollKey = null;
            return { kind: "result", result };
        }

        /** The stored (desired) local ID, serialized with identity writes. */
        function readStoredLocalId(): Promise<PersonalCompartmentId | null> {
            return loadAndroidPersonalCompartmentId().catch(() => null);
        }

        /**
         * The local ID changed under an open or deferred Choice: drop it and
         * let the next foreground (or session start) re-evaluate.
         */
        function invalidateChoice(attemptScope: CompartmentSyncScope) {
            attemptScope.choiceLocalId = null;
            if (attemptScope.status === "choice") attemptScope.status = "idle";
            if (scope === attemptScope) choiceStore.close();
        }

        function publishChoice(
            attemptScope: CompartmentSyncScope,
            ids: {
                localId: PersonalCompartmentId;
                accountCompartmentId: PersonalCompartmentId;
            },
        ) {
            attemptScope.status = "choice";
            attemptScope.choiceLocalId = ids.localId;
            choiceStore.open({
                accountId: attemptScope.accountId,
                ...ids,
            });
        }

        async function runSyncBurst() {
            const attemptScope = scope;
            if (
                !attemptScope ||
                attemptScope.status !== "idle" ||
                offline.current
            )
                return;
            attemptScope.status = "running";
            const isCurrent = scopeIsCurrent(attemptScope);
            try {
                // Immediately, then 1 s and 4 s after a failed attempt; a 429
                // waits `retry_after_seconds` instead of the next step.
                const retryWaitsMs = [1000, 4000];
                let waitMs = 0;
                for (let attempt = 0; ; attempt++) {
                    if (!isCurrent() || offline.current) return;
                    if (waitMs) await delay(waitMs);
                    if (!isCurrent() || offline.current) return;
                    let rateLimitedWaitMs: number | null = null;
                    try {
                        const result = await syncOnce(attemptScope, isCurrent);
                        if (result === "done") {
                            attemptScope.status = "complete";
                            return;
                        }
                        if (result === "choice" || result === "stop") return;
                    } catch (error) {
                        // No API/error payloads: they can contain the private identity.
                        if (isCurrent())
                            timedLog(
                                "Hosted personal compartment sync deferred; retaining local identity",
                            );
                        if (
                            error instanceof
                            HostedPersonalCompartmentIdRateLimitedError
                        )
                            rateLimitedWaitMs =
                                Math.max(
                                    1,
                                    error.retryAfterSeconds ??
                                        DEFAULT_RETRY_AFTER_SECONDS,
                                ) * 1000;
                    }
                    if (attempt >= retryWaitsMs.length) return;
                    waitMs = rateLimitedWaitMs ?? retryWaitsMs[attempt];
                }
            } finally {
                if (attemptScope.status === "running")
                    attemptScope.status = "idle";
            }
        }

        // --- Choice operations ------------------------------------------

        function choiceScope(choiceId: number): {
            attemptScope: CompartmentSyncScope;
            choice: PersonalPairingIdentityChoice;
            isCurrent: () => boolean;
        } {
            const choice = choiceStore.getSnapshot();
            const attemptScope = scope;
            if (
                !choice ||
                choice.id !== choiceId ||
                !attemptScope ||
                attemptScope.status !== "choice" ||
                attemptScope.accountId !== choice.accountId
            )
                throw new PersonalPairingIdentityChoiceError("stale");
            const scopeCurrent = scopeIsCurrent(attemptScope);
            return {
                attemptScope,
                choice,
                isCurrent: () =>
                    scopeCurrent() &&
                    choiceStore.getSnapshot()?.id === choiceId,
            };
        }

        function resolveChoice(
            attemptScope: CompartmentSyncScope,
            choiceId: number,
        ) {
            if (choiceStore.getSnapshot()?.id !== choiceId) return;
            choiceStore.close();
            attemptScope.choiceLocalId = null;
            if (scope === attemptScope) attemptScope.status = "complete";
        }

        choiceActions.current = {
            async adoptAccountLink(choiceId) {
                const { attemptScope, choice, isCurrent } =
                    choiceScope(choiceId);
                const result = await adopt(
                    attemptScope,
                    isCurrent,
                    choice.accountCompartmentId,
                    choice.localId,
                    false,
                ).catch(() => "unavailable" as const);
                if (result === "stale") {
                    // A retry after an unconfirmed attempt finds it committed.
                    const stored =
                        await loadAndroidPersonalCompartmentId().catch(
                            () => null,
                        );
                    if (stored === choice.accountCompartmentId && isCurrent())
                        return choice.accountCompartmentId;
                    throw new PersonalPairingIdentityChoiceError("stale");
                }
                if (result === "unavailable")
                    throw new PersonalPairingIdentityChoiceError("storage");
                return choice.accountCompartmentId;
            },
            async keepDeviceLink(choiceId) {
                const { attemptScope, choice, isCurrent } =
                    choiceScope(choiceId);
                if (!choice.keepAvailable)
                    throw new PersonalPairingIdentityChoiceError("unsupported");
                // Never push a link the station no longer stores (for example
                // one revoked by a reset while the Choice waited).
                const stored = await readStoredLocalId();
                if (!isCurrent())
                    throw new PersonalPairingIdentityChoiceError("stale");
                if (stored !== choice.localId) {
                    invalidateChoice(attemptScope);
                    throw new PersonalPairingIdentityChoiceError("stale");
                }
                const keyed = choiceStore.keepKey(choiceId);
                let current: PersonalCompartmentId | null;
                try {
                    const replaced = await withScopeSession(
                        attemptScope,
                        isCurrent,
                        (token) =>
                            changeClient.replacePersonalCompartmentId(token, {
                                personalCompartmentId: choice.localId,
                                expectedPersonalCompartmentId:
                                    choice.accountCompartmentId,
                                idempotencyKey: keyed,
                            }),
                    );
                    if (!replaced)
                        throw new PersonalPairingIdentityChoiceError("stale");
                    current = replaced.value.personalCompartmentId;
                } catch (error) {
                    if (error instanceof PersonalPairingIdentityChoiceError)
                        throw error;
                    if (
                        error instanceof
                        HostedPersonalCompartmentIdConflictError
                    ) {
                        current = error.currentPersonalCompartmentId;
                    } else if (isConflictWithoutCurrent(error)) {
                        current = await reserve(
                            attemptScope,
                            isCurrent,
                            choice.localId,
                        ).catch(() => {
                            throw new PersonalPairingIdentityChoiceError(
                                "request-failed",
                            );
                        });
                        if (!current)
                            throw new PersonalPairingIdentityChoiceError(
                                "stale",
                            );
                    } else if (
                        error instanceof
                        HostedPersonalCompartmentIdReplaceUnsupportedError
                    ) {
                        choiceStore.markKeepUnavailable(choiceId);
                        throw new PersonalPairingIdentityChoiceError(
                            "unsupported",
                        );
                    } else if (
                        error instanceof
                        HostedPersonalCompartmentIdRateLimitedError
                    ) {
                        throw new PersonalPairingIdentityChoiceError(
                            "rate-limited",
                            error.retryAfterSeconds ??
                                DEFAULT_RETRY_AFTER_SECONDS,
                        );
                    } else {
                        throw new PersonalPairingIdentityChoiceError(
                            "request-failed",
                        );
                    }
                }
                if (!isCurrent())
                    throw new PersonalPairingIdentityChoiceError("stale");
                if (current !== choice.localId) {
                    const deprecatedDefaultId =
                        await loadLegacyDerivedPersonalCompartmentId().catch(
                            () => {
                                throw new PersonalPairingIdentityChoiceError(
                                    "storage",
                                );
                            },
                        );
                    if (!isCurrent())
                        throw new PersonalPairingIdentityChoiceError("stale");
                    if (
                        deprecatedDefaultId != null &&
                        current === deprecatedDefaultId
                    ) {
                        // Never offer this device's deprecated default in Choice;
                        // close and let the next sync replace/roll it.
                        invalidateChoice(attemptScope);
                        throw new PersonalPairingIdentityChoiceError("stale");
                    }
                    // Re-evaluate with the account's new current ID: the
                    // local ID is still the used one, so ask again.
                    choiceStore.update(choiceId, current);
                    return "choose-again" satisfies PersonalPairingKeepOutcome;
                }
                const linked = await link(
                    attemptScope,
                    isCurrent,
                    choice.localId,
                );
                if (linked === "stale")
                    throw new PersonalPairingIdentityChoiceError("stale");
                // The account holds the local ID either way; a failed record
                // write only means the next sync links it again.
                resolveChoice(attemptScope, choiceId);
                return "kept" satisfies PersonalPairingKeepOutcome;
            },
            decideLater(choiceId) {
                // Unresolved: the scope stays `choice`, so neither sync nor
                // foreground re-checks run until the next session start.
                if (choiceStore.getSnapshot()?.id === choiceId)
                    choiceStore.close();
            },
            complete(choiceId) {
                const attemptScope = scope;
                if (attemptScope) resolveChoice(attemptScope, choiceId);
            },
        };

        // Token refreshes keep the same scope; account changes invalidate old work.
        function sessionChanged() {
            const nextAccountId = currentSession()?.accountId ?? null;
            if (nextAccountId === accountId) return;
            accountId = nextAccountId;
            choiceStore.close();
            scope = accountId
                ? {
                      accountId,
                      status: "idle",
                      pushReplaceKey: null,
                      pushRollKey: null,
                      choiceLocalId: null,
                  }
                : null;
            void runSyncBurst();
        }
        // A fresh install initializes its local ID asynchronously, which
        // can complete later than session restore.
        let hadLocalId = false;
        let lastLocalId: unknown = undefined;
        function localIdChanged() {
            const localId = queryClient.getQueryData(localKey);
            const hasLocalId = localId != null;
            if (hasLocalId && !hadLocalId) void runSyncBurst();
            hadLocalId = hasLocalId;
            if (localId === lastLocalId) return;
            lastLocalId = localId;
            // Another local write (a reset) supersedes an open or deferred
            // Choice for the previous ID. Adopting the account's ID from an
            // open Choice is that Choice resolving, not superseding it.
            const choiceLocalId = scope?.choiceLocalId;
            if (!scope || !choiceLocalId || localId === choiceLocalId) return;
            const open = choiceStore.getSnapshot();
            if (open && localId === open.accountCompartmentId) return;
            invalidateChoice(scope);
        }
        const unsubscribe = queryClient.getQueryCache().subscribe(() => {
            sessionChanged();
            localIdChanged();
        });
        recover.current = () => {
            void runSyncBurst();
        };
        stop.current = () => {
            scope = null;
            choiceStore.close();
        };
        let previousAppState = AppState.currentState;
        const subscription = AppState.addEventListener("change", (state) => {
            if (state === "active" && previousAppState !== "active") {
                // Every foreground re-checks a synced account (a reset on web
                // or another phone is adopted); an open/deferred Choice skips.
                if (scope?.status === "complete") scope.status = "idle";
                void runSyncBurst();
            }
            previousAppState = state;
        });
        sessionChanged();
        localIdChanged();
        return () => {
            scope = null;
            choiceStore.close();
            choiceActions.current = inertChoiceActions;
            recover.current = () => {};
            stop.current = () => {};
            unsubscribe();
            subscription.remove();
        };
    }, [apiClient, changeClient, choiceStore, delay, queryClient, sessionDeps]);

    const stopSync = React.useCallback(() => stop.current(), []);
    const choice = React.useMemo<PersonalPairingIdentityChoiceController>(
        () => ({
            getSnapshot: choiceStore.getSnapshot,
            subscribe: choiceStore.subscribe,
            adoptAccountLink: (choiceId) =>
                choiceActions.current.adoptAccountLink(choiceId),
            keepDeviceLink: (choiceId) =>
                choiceActions.current.keepDeviceLink(choiceId),
            decideLater: (choiceId) =>
                choiceActions.current.decideLater(choiceId),
            complete: (choiceId) => choiceActions.current.complete(choiceId),
        }),
        [choiceStore],
    );
    return React.useMemo(
        () => ({ stop: stopSync, choice }),
        [choice, stopSync],
    );
}

type ChoiceActions = Pick<
    PersonalPairingIdentityChoiceController,
    "adoptAccountLink" | "keepDeviceLink" | "decideLater" | "complete"
>;

const inertChoiceActions: ChoiceActions = {
    adoptAccountLink: async () => {
        throw new PersonalPairingIdentityChoiceError("stale");
    },
    keepDeviceLink: async () => {
        throw new PersonalPairingIdentityChoiceError("stale");
    },
    decideLater: () => {},
    complete: () => {},
};

/** In-memory Choice state (never persisted, never logged). */
function createChoiceStore() {
    let snapshot: PersonalPairingIdentityChoice | null = null;
    let sequence = 0;
    let keepKey: { choiceId: number; revision: number; key: string } | null =
        null;
    const listeners = new Set<() => void>();
    const emit = () => listeners.forEach((listener) => listener());
    return {
        getSnapshot: () => snapshot,
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        open(input: {
            accountId: string;
            localId: PersonalCompartmentId;
            accountCompartmentId: PersonalCompartmentId;
        }) {
            snapshot = {
                id: ++sequence,
                revision: 0,
                keepAvailable: true,
                accountLinkChanged: false,
                ...input,
            };
            emit();
        },
        update(choiceId: number, accountCompartmentId: PersonalCompartmentId) {
            if (snapshot?.id !== choiceId) return;
            snapshot = {
                ...snapshot,
                revision: snapshot.revision + 1,
                accountCompartmentId,
                accountLinkChanged: true,
            };
            emit();
        },
        markKeepUnavailable(choiceId: number) {
            if (snapshot?.id !== choiceId || !snapshot.keepAvailable) return;
            snapshot = { ...snapshot, keepAvailable: false };
            emit();
        },
        /** One replace key per prompt revision: retries replay, a new expected ID is a new request. */
        keepKey(choiceId: number): string {
            const revision = snapshot?.revision ?? 0;
            if (keepKey?.choiceId !== choiceId || keepKey.revision !== revision)
                keepKey = {
                    choiceId,
                    revision,
                    key: newIdempotencyKey("pairing-keep"),
                };
            return keepKey.key;
        },
        close() {
            if (!snapshot) return;
            snapshot = null;
            emit();
        },
    };
}
