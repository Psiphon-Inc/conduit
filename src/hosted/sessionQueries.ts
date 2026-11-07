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
import { QueryClient, UseQueryResult, useQuery } from "@tanstack/react-query";

import { cacheHostedAlias } from "@/src/hosted/aliasCache";
import { HostedApiClientRequestError } from "@/src/hosted/apiClient";
import { hostedQueryKeys } from "@/src/hosted/queryKeys";
import {
    HostedApiRequestError,
    HostedSession,
    createHostedSessionClient,
} from "@/src/hosted/sessionClient";
import {
    isHostedRefreshTokenExpired,
    shouldRefreshHostedSession,
} from "@/src/hosted/sessionState";
import { recordClientEventProblem } from "@/src/telemetry/clientEvents";

// The authoritative hosted session store (per QueryClient and base URL).
//
// - Logical session generation: one sign-in, a restored stored session, or
//   the signed-out state. Every sign-in commit (also of the same account)
//   and every clear starts a new generation. Work started for one
//   generation (a refresh, an account action) never commits into another.
// - Credential revision: a same-account token refresh inside a generation;
//   it does not start a new generation.
// - Memory (the React Query session entry) changes synchronously at each
//   commit decision; storage writes run one at a time in decision order
//   (`storage` chain), so the stored session always converges to the last
//   decision and an obsolete writer can never overwrite a newer one. No
//   lock is held during network requests.

type HostedSessionClient = ReturnType<typeof createHostedSessionClient>;

export interface HostedSessionDependencies {
    baseUrl: string;
    now: () => number;
    sessionClient: HostedSessionClient;
}

/** The signed-in logical session: its account and generation. */
export interface HostedSessionOwner {
    readonly accountId: string;
    readonly generation: number;
}

interface HostedSessionStore {
    generation: number;
    storage: Promise<void>;
    readonly refreshes: Map<number, Promise<HostedSession>>;
    /** See `HostedSignOutCleanupRecord`; owned here, not by any screen. */
    cleanup: HostedSignOutCleanupRecord | null;
    readonly cleanupListeners: Set<() => void>;
}

/**
 * A sign-out whose stored-session delete failed: its signed-out
 * `generation` and the single running retry (`retrying`), if any. It
 * belongs to the session store (one QueryClient and base URL), so every
 * provider mounted on it, now or later, sees and joins the same record. It
 * holds only while `generation` is the current one: any newer decision
 * (a sign-in, another sign-out) retires it.
 */
export interface HostedSignOutCleanupRecord {
    readonly generation: number;
    readonly retrying: Promise<HostedSessionClearRetryOutcome> | null;
}

const sessionStores = new WeakMap<
    QueryClient,
    Map<string, HostedSessionStore>
>();

function hostedSessionStore(
    queryClient: QueryClient,
    baseUrl: string,
): HostedSessionStore {
    let byBaseUrl = sessionStores.get(queryClient);
    if (!byBaseUrl) {
        byBaseUrl = new Map();
        sessionStores.set(queryClient, byBaseUrl);
    }
    let store = byBaseUrl.get(baseUrl);
    if (!store) {
        store = {
            generation: 0,
            storage: Promise.resolve(),
            refreshes: new Map(),
            cleanup: null,
            cleanupListeners: new Set(),
        };
        byBaseUrl.set(baseUrl, store);
    }
    return store;
}

/** Replaces the cleanup record and tells every subscribed provider. */
function setSignOutCleanup(
    store: HostedSessionStore,
    cleanup: HostedSignOutCleanupRecord | null,
): void {
    if (store.cleanup === cleanup) return;
    store.cleanup = cleanup;
    for (const listener of store.cleanupListeners) listener();
}

/** Runs storage work after every earlier decision's storage work. */
function enqueueSessionStorage<T>(
    store: HostedSessionStore,
    work: () => Promise<T>,
): Promise<T> {
    const result = store.storage.then(work, work);
    store.storage = result.then(
        () => undefined,
        () => undefined,
    );
    return result;
}

/** The current session's owner (no await), or null when signed out/unknown. */
export function currentHostedSessionOwner(
    queryClient: QueryClient,
    baseUrl: string,
): HostedSessionOwner | null {
    const session = queryClient.getQueryData<HostedSession | null>(
        hostedQueryKeys.session(baseUrl),
    );
    return session
        ? {
              accountId: session.accountId,
              generation: hostedSessionStore(queryClient, baseUrl).generation,
          }
        : null;
}

/** The current logical session generation (signed out included), no await. */
export function currentHostedSessionGeneration(
    queryClient: QueryClient,
    baseUrl: string,
): number {
    return hostedSessionStore(queryClient, baseUrl).generation;
}

/** True while `owner` is still the current logical session. */
export function isCurrentHostedSessionOwner(
    queryClient: QueryClient,
    baseUrl: string,
    owner: HostedSessionOwner,
): boolean {
    const current = currentHostedSessionOwner(queryClient, baseUrl);
    return (
        current !== null &&
        current.generation === owner.generation &&
        current.accountId === owner.accountId
    );
}

/** No stored or signed-in session. */
export class HostedSessionMissingError extends Error {
    readonly _tag = "HostedSessionMissingError" as const;

    constructor() {
        super("Hosted session not found");
        this.name = "HostedSessionMissingError";
    }
}

/** The session ended (refresh token expired or refused): sign in again. */
export class HostedSessionExpiredError extends Error {
    readonly _tag = "HostedSessionExpiredError" as const;

    constructor(message: string) {
        super(message);
        this.name = "HostedSessionExpiredError";
    }
}

/**
 * A session refresh finished after its logical session ended (sign-out or
 * another sign-in, even of the same account); its result was discarded.
 */
export class HostedSessionSupersededError extends Error {
    readonly _tag = "HostedSessionSupersededError" as const;

    constructor() {
        super("Hosted session refresh superseded by an account change");
        this.name = "HostedSessionSupersededError";
    }
}

export function useHostedSessionQuery(
    input: HostedSessionDependencies,
): UseQueryResult<HostedSession | null> {
    return useQuery({
        queryKey: hostedQueryKeys.session(input.baseUrl),
        enabled: Boolean(input.baseUrl),
        staleTime: Infinity,
        gcTime: Infinity,
        retry: false,
        queryFn: async ({ client }) => loadStoredHostedSession(client, input),
    });
}

/** A session read together with its generation (no await in between). */
interface HostedSessionSnapshot {
    readonly session: HostedSession;
    readonly generation: number;
}

/**
 * The session in memory with its generation, loading the stored session
 * first if it was never loaded; null when signed out. Always read
 * synchronously after the last await.
 */
async function readHostedSessionSnapshot(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
): Promise<HostedSessionSnapshot | null> {
    const queryKey = hostedQueryKeys.session(input.baseUrl);
    if (queryClient.getQueryData(queryKey) === undefined) {
        await queryClient.fetchQuery({
            queryKey,
            staleTime: Infinity,
            gcTime: Infinity,
            queryFn: async () => loadStoredHostedSession(queryClient, input),
        });
    }
    const session = queryClient.getQueryData<HostedSession | null>(queryKey);
    return session
        ? {
              session,
              generation: hostedSessionStore(queryClient, input.baseUrl)
                  .generation,
          }
        : null;
}

/**
 * The current session, refreshed first when its access token is (nearly)
 * expired. With `generation`, only that logical session: another one is
 * never refreshed or returned (`HostedSessionSupersededError`).
 */
export async function ensureHostedSession(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    generation?: number,
): Promise<HostedSession> {
    return (await ensureHostedSessionSnapshot(queryClient, input, generation))
        .session;
}

async function ensureHostedSessionSnapshot(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    generation?: number,
): Promise<HostedSessionSnapshot> {
    const snapshot = await readHostedSessionSnapshot(queryClient, input);
    if (generation !== undefined && snapshot?.generation !== generation) {
        throw new HostedSessionSupersededError();
    }
    if (!snapshot) {
        throw new HostedSessionMissingError();
    }

    const nowMs = input.now();
    if (isHostedRefreshTokenExpired(snapshot.session, nowMs)) {
        await endHostedSessionGeneration(
            queryClient,
            input,
            snapshot.generation,
        );
        throw new HostedSessionExpiredError(
            "Hosted session has expired; please sign in again",
        );
    }

    if (!shouldRefreshHostedSession(snapshot.session, nowMs)) {
        return snapshot;
    }

    return {
        session: await refreshHostedSessionSnapshot(
            queryClient,
            input,
            snapshot,
        ),
        generation: snapshot.generation,
    };
}

/**
 * Refreshes the current session's tokens, single-flight per generation.
 * The result commits only into the generation it started in
 * (`HostedSessionSupersededError` otherwise); a `401` ends only that
 * generation. With `generation`, only that logical session is refreshed.
 */
export async function refreshHostedSession(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    generation?: number,
): Promise<HostedSession> {
    const snapshot = await readHostedSessionSnapshot(queryClient, input);
    if (generation !== undefined && snapshot?.generation !== generation) {
        throw new HostedSessionSupersededError();
    }
    if (!snapshot) {
        throw new HostedSessionMissingError();
    }
    return refreshHostedSessionSnapshot(queryClient, input, snapshot);
}

async function refreshHostedSessionSnapshot(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    { session, generation }: HostedSessionSnapshot,
): Promise<HostedSession> {
    const store = hostedSessionStore(queryClient, input.baseUrl);
    const inFlight = store.refreshes.get(generation);
    if (inFlight) {
        return inFlight;
    }

    const refreshPromise = refreshHostedSessionOnce(
        queryClient,
        input,
        store,
        generation,
        session,
    );
    store.refreshes.set(generation, refreshPromise);
    try {
        return await refreshPromise;
    } finally {
        if (store.refreshes.get(generation) === refreshPromise) {
            store.refreshes.delete(generation);
        }
    }
}

/**
 * Ends `generation` (signed out) if it is still the current one; a newer
 * session is never touched. Memory changes now; storage in order.
 */
function endHostedSessionGeneration(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    generation: number,
): Promise<void> | null {
    if (
        hostedSessionStore(queryClient, input.baseUrl).generation !== generation
    ) {
        return null;
    }
    return clearHostedSessionState(queryClient, input);
}

async function refreshHostedSessionOnce(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    store: HostedSessionStore,
    generation: number,
    session: HostedSession,
): Promise<HostedSession> {
    let refreshed: HostedSession;
    try {
        refreshed = await input.sessionClient.refresh(session);
    } catch (error) {
        if (error instanceof HostedApiRequestError && error.status === 401) {
            const ended = endHostedSessionGeneration(
                queryClient,
                input,
                generation,
            );
            if (!ended) throw new HostedSessionSupersededError();
            await ended;
            throw new HostedSessionExpiredError(
                "Hosted session expired; please sign in again",
            );
        }
        throw error;
    }
    if (
        store.generation !== generation ||
        refreshed.accountId !== session.accountId
    ) {
        throw new HostedSessionSupersededError();
    }
    await commitHostedSessionRevision(queryClient, input, store, refreshed);
    return refreshed;
}

/**
 * Runs `request` with the current session and, after a `401`, once more
 * with the same logical session refreshed. With `pinnedGeneration`, only
 * that logical session is used (`HostedSessionSupersededError` otherwise).
 */
export async function withHostedSessionRecovery<T>(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    request: (session: HostedSession) => Promise<T>,
    pinnedGeneration?: number,
): Promise<T> {
    const { session, generation } = await ensureHostedSessionSnapshot(
        queryClient,
        input,
        pinnedGeneration,
    );
    try {
        return await request(session);
    } catch (error) {
        if (!isHostedUnauthorizedError(error)) {
            throw error;
        }
        // Only the same logical session: never retry with another account's.
        const refreshed = await refreshHostedSession(
            queryClient,
            input,
            generation,
        );
        return request(refreshed);
    }
}

/**
 * Commits a sign-in: a new logical session generation, even for the same
 * account, so work started for the previous one cannot touch it.
 */
export async function commitHostedSessionSignIn(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    session: HostedSession,
): Promise<HostedSessionOwner> {
    const store = hostedSessionStore(queryClient, input.baseUrl);
    store.generation += 1;
    setSignOutCleanup(store, null);
    const owner = {
        accountId: session.accountId,
        generation: store.generation,
    };
    queryClient.setQueryData(hostedQueryKeys.session(input.baseUrl), session);
    await enqueueSessionStorage(store, () =>
        input.sessionClient.persistHostedSession(session),
    );
    await syncSessionProfileCaches(queryClient, input, session);
    return owner;
}

/**
 * A same-account revision of the current session (profile, pairing URL):
 * merged into the current generation, keeping the newest token (profile
 * writes can race with token refreshes). Ignored (false) when signed out
 * or another account is signed in: only `commitHostedSessionSignIn`
 * starts a session, so a late write can never resurrect or replace one.
 */
export async function reviseCurrentHostedSession(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    session: HostedSession,
): Promise<boolean> {
    const current = queryClient.getQueryData<HostedSession | null>(
        hostedQueryKeys.session(input.baseUrl),
    );
    if (!current || current.accountId !== session.accountId) return false;
    await commitHostedSessionRevision(
        queryClient,
        input,
        hostedSessionStore(queryClient, input.baseUrl),
        session,
    );
    return true;
}

/** Same-generation credential/profile revision: memory now, storage in order. */
async function commitHostedSessionRevision(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    store: HostedSessionStore,
    session: HostedSession,
): Promise<void> {
    const queryKey = hostedQueryKeys.session(input.baseUrl);
    let nextSession = session;
    queryClient.setQueryData<HostedSession | null>(queryKey, (current) => {
        nextSession = mergeHostedSessionState(current, session);
        return nextSession;
    });
    await enqueueSessionStorage(store, () =>
        input.sessionClient.persistHostedSession(nextSession),
    );
    await syncSessionProfileCaches(queryClient, input, nextSession);
}

async function syncSessionProfileCaches(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    session: HostedSession,
): Promise<void> {
    if (!session.accountProfile) return;
    await cacheHostedAlias(queryClient, session.accountProfile);
    queryClient.setQueryData(
        hostedQueryKeys.accountProfile(input.baseUrl, session.accountId),
        session.accountProfile,
    );
}

function isHostedUnauthorizedError(error: unknown): boolean {
    return error instanceof HostedApiClientRequestError && error.status === 401;
}

function mergeHostedSessionState(
    current: HostedSession | null | undefined,
    next: HostedSession,
): HostedSession {
    if (
        !current ||
        current.accountId !== next.accountId ||
        current.accessTokenExpiresAtMs <= next.accessTokenExpiresAtMs
    ) {
        return next;
    }

    return {
        ...current,
        accountProfile: next.accountProfile ?? current.accountProfile,
        personalPairingWrapperBaseUrl:
            next.personalPairingWrapperBaseUrl ??
            current.personalPairingWrapperBaseUrl,
    };
}

/**
 * Signs the stored session out: a new (signed-out) generation. Memory
 * changes before this returns (no await); the returned promise is the
 * storage delete, queued in decision order. A newer decision made before
 * the delete's turn (a sign-in) owns storage: the delete is not sent, and
 * its writes follow in the queue. With `offerCleanup` (an explicit
 * sign-out), a failed delete for a still-current generation is recorded
 * in the store (`HostedSignOutCleanupRecord`) whoever awaits it, even a
 * screen that is gone.
 */
export function clearHostedSessionState(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    options: { readonly offerCleanup?: boolean } = {},
): Promise<void> {
    const store = hostedSessionStore(queryClient, input.baseUrl);
    store.generation += 1;
    const generation = store.generation;
    setSignOutCleanup(store, null);
    queryClient.setQueryData(hostedQueryKeys.session(input.baseUrl), null);
    return enqueueSessionStorage(store, async () => {
        if (store.generation !== generation) return;
        try {
            await input.sessionClient.clearHostedSession();
        } catch (error) {
            if (options.offerCleanup && store.generation === generation) {
                setSignOutCleanup(store, { generation, retrying: null });
            }
            throw error;
        }
    });
}

/**
 * The current signed-out session's cleanup record, or null (none, or
 * retired by a newer decision). The same object until it changes.
 */
export function currentHostedSignOutCleanup(
    queryClient: QueryClient,
    baseUrl: string,
): HostedSignOutCleanupRecord | null {
    const store = hostedSessionStore(queryClient, baseUrl);
    return store.cleanup?.generation === store.generation
        ? store.cleanup
        : null;
}

/** Calls `listener` whenever the cleanup record of this store changes. */
export function subscribeHostedSignOutCleanup(
    queryClient: QueryClient,
    baseUrl: string,
    listener: () => void,
): () => void {
    const listeners = hostedSessionStore(queryClient, baseUrl).cleanupListeners;
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/**
 * Retries the cleanup of the signed-out `generation`: one delete at a
 * time per store (every caller, from any provider, joins the running
 * one), through `retryHostedSessionClear` (no auth SDK call, no sign-out,
 * never a newer session's storage). Its outcome is published to the
 * record once: `failed` keeps it (no longer retrying), `cleared` or
 * `superseded` ends it. Never rejects.
 */
export function retryHostedSignOutCleanup(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    generation: number,
): Promise<HostedSessionClearRetryOutcome> {
    const store = hostedSessionStore(queryClient, input.baseUrl);
    const record = currentHostedSignOutCleanup(queryClient, input.baseUrl);
    if (!record || record.generation !== generation) {
        return Promise.resolve("superseded");
    }
    if (record.retrying) return record.retrying;
    const retrying = retryHostedSessionClear(queryClient, input, generation)
        .catch((): HostedSessionClearRetryOutcome => "failed")
        .then((outcome) => {
            if (outcome === "failed") {
                recordClientEventProblem(
                    "hosted.sign_out.storage_failed",
                    "Hosted sign-out could not delete the stored session",
                );
            }
            if (store.cleanup?.retrying === retrying) {
                setSignOutCleanup(
                    store,
                    outcome === "failed"
                        ? { generation, retrying: null }
                        : null,
                );
            }
            return outcome;
        });
    setSignOutCleanup(store, { generation, retrying });
    return retrying;
}

/** How deleting the stored session again for a signed-out generation ended. */
export type HostedSessionClearRetryOutcome =
    /** Deleted while `generation` was still the current one. */
    | "cleared"
    /** The delete failed again; the stored session may still be restored. */
    | "failed"
    /** A newer decision (a sign-in) exists: nothing was sent. */
    | "superseded";

/**
 * Deletes the stored session again for the signed-out `generation` whose
 * earlier delete failed. Memory is not touched and nobody is signed out.
 * Checked before it is queued and again when its turn comes: once a newer
 * decision exists the delete is never sent, so a later session's storage
 * is never touched.
 */
export async function retryHostedSessionClear(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
    generation: number,
): Promise<HostedSessionClearRetryOutcome> {
    const store = hostedSessionStore(queryClient, input.baseUrl);
    if (store.generation !== generation) return "superseded";
    return enqueueSessionStorage(
        store,
        async (): Promise<HostedSessionClearRetryOutcome> => {
            if (store.generation !== generation) return "superseded";
            try {
                await input.sessionClient.clearHostedSession();
            } catch {
                return "failed";
            }
            return "cleared";
        },
    );
}

/**
 * Loads the stored session in storage order. A sign-in or clear decided
 * while loading wins: the load returns the current state instead.
 */
async function loadStoredHostedSession(
    queryClient: QueryClient,
    input: HostedSessionDependencies,
): Promise<HostedSession | null> {
    const store = hostedSessionStore(queryClient, input.baseUrl);
    const generation = store.generation;
    const loaded = await enqueueSessionStorage(store, async () => {
        try {
            return await input.sessionClient.loadHostedSession();
        } catch {
            await input.sessionClient.clearHostedSession();
            return null;
        }
    });
    if (store.generation !== generation) {
        return (
            queryClient.getQueryData<HostedSession | null>(
                hostedQueryKeys.session(input.baseUrl),
            ) ?? null
        );
    }
    if (loaded) {
        store.generation += 1;
        setSignOutCleanup(store, null);
    }
    return loaded;
}
