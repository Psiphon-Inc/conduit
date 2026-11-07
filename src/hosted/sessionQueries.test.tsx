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
    QueryClientProvider,
    useQuery,
} from "@tanstack/react-query";
import * as SecureStore from "expo-secure-store";
import { ReactTestRenderer, act, create } from "react-test-renderer";

import {
    QUERYKEY_CONDUIT_NAME,
    SECURESTORE_CONDUIT_NAME_KEY,
} from "@/src/constants";
import { HostedApiClientRequestError } from "@/src/hosted/apiClient";
import {
    HostedApiRequestError,
    HostedSession,
    createHostedSessionClient,
} from "@/src/hosted/sessionClient";
import {
    HostedSessionDependencies,
    HostedSessionSupersededError,
    clearHostedSessionState,
    commitHostedSessionSignIn,
    currentHostedSessionGeneration,
    currentHostedSessionOwner,
    currentHostedSignOutCleanup,
    ensureHostedSession,
    isCurrentHostedSessionOwner,
    refreshHostedSession,
    retryHostedSessionClear,
    retryHostedSignOutCleanup,
    reviseCurrentHostedSession,
    subscribeHostedSignOutCleanup,
    useHostedSessionQuery,
    withHostedSessionRecovery,
} from "@/src/hosted/sessionQueries";

jest.mock("@tanstack/react-query", () => {
    const actual = jest.requireActual("@tanstack/react-query");
    return {
        ...actual,
        useQuery: jest.fn(actual.useQuery),
    };
});

const BASE_URL = "https://hcb.example.test";
const SESSION_KEY = ["hostedStation", BASE_URL, "session"];

describe("useHostedSessionQuery", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // @ts-expect-error test-only mock helper
        SecureStore.__resetStore();
    });

    afterEach(unmountAll);

    it("loads the persisted session under a stable key with non-expiring cache config", async () => {
        const session = makeSession({});
        const sessionClient = makeSessionClient({
            loadHostedSession: jest.fn().mockResolvedValue(session),
        });
        const queryClient = makeQueryClient();

        const result = renderHook(queryClient, () =>
            useHostedSessionQuery(makeInput({ sessionClient })),
        );
        await waitFor(() => {
            expect(result.current?.data).toEqual(session);
        });

        expect(sessionClient.loadHostedSession).toHaveBeenCalledTimes(1);
        expect(
            queryClient
                .getQueryCache()
                .getAll()
                .map((query) => query.queryKey),
        ).toEqual([SESSION_KEY]);

        const options = findQueryOptions(
            (queryKey) => queryKey[2] === "session",
        );
        expect(options.staleTime).toBe(Infinity);
        expect(options.gcTime).toBe(Infinity);
        expect(options.retry).toBe(false);
        expect(options.enabled).toBe(true);
    });

    it("is disabled while no base URL is configured", async () => {
        const sessionClient = makeSessionClient();
        const queryClient = makeQueryClient();

        const result = renderHook(queryClient, () =>
            useHostedSessionQuery(makeInput({ baseUrl: "", sessionClient })),
        );
        await flushPromises();

        expect(sessionClient.loadHostedSession).not.toHaveBeenCalled();
        expect(result.current?.fetchStatus).toBe("idle");
        expect(result.current?.isPending).toBe(true);
        const options = findQueryOptions(
            (queryKey) => queryKey[2] === "session",
        );
        expect(options.enabled).toBe(false);
    });

    it("clears corrupt persisted sessions and resolves null", async () => {
        const sessionClient = makeSessionClient({
            loadHostedSession: jest
                .fn()
                .mockRejectedValue(new Error("Invalid hosted session state")),
        });
        const queryClient = makeQueryClient();

        const result = renderHook(queryClient, () =>
            useHostedSessionQuery(makeInput({ sessionClient })),
        );
        await waitFor(() => {
            expect(result.current?.isSuccess).toBe(true);
        });

        expect(result.current?.data).toBeNull();
        expect(sessionClient.clearHostedSession).toHaveBeenCalledTimes(1);
    });
});

describe("ensureHostedSession", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // @ts-expect-error test-only mock helper
        SecureStore.__resetStore();
    });

    it("returns the cached session unchanged while tokens are current", async () => {
        const session = makeSession({ accessTokenExpiresAtMs: 100_000 });
        const sessionClient = makeSessionClient();
        const queryClient = makeQueryClient();
        queryClient.setQueryData(SESSION_KEY, session);

        // 15s expiry skew: 84_999 is just inside the freshness window.
        const ensured = await ensureHostedSession(
            queryClient,
            makeInput({ sessionClient, now: () => 84_999 }),
        );

        expect(ensured).toBe(session);
        expect(sessionClient.refresh).not.toHaveBeenCalled();
        expect(sessionClient.loadHostedSession).not.toHaveBeenCalled();
    });

    it("loads the persisted session when the cache is empty", async () => {
        const session = makeSession({ accessTokenExpiresAtMs: 100_000 });
        const sessionClient = makeSessionClient({
            loadHostedSession: jest.fn().mockResolvedValue(session),
        });
        const queryClient = makeQueryClient();

        const ensured = await ensureHostedSession(
            queryClient,
            makeInput({ sessionClient, now: () => 20_000 }),
        );

        expect(ensured).toEqual(session);
        expect(queryClient.getQueryData(SESSION_KEY)).toEqual(session);
    });

    it("throws when no session is persisted", async () => {
        const sessionClient = makeSessionClient({
            loadHostedSession: jest.fn().mockResolvedValue(null),
        });
        const queryClient = makeQueryClient();

        await expect(
            ensureHostedSession(
                queryClient,
                makeInput({ sessionClient, now: () => 20_000 }),
            ),
        ).rejects.toThrow("Hosted session not found");
    });

    it("refreshes once the access token is within the 15s expiry skew", async () => {
        const session = makeSession({ accessTokenExpiresAtMs: 100_000 });
        const refreshed = makeSession({
            accessToken: "access.new",
            accessTokenExpiresAtMs: 400_000,
        });
        const sessionClient = makeSessionClient({
            refresh: jest.fn().mockResolvedValue(refreshed),
        });
        const queryClient = makeQueryClient();
        queryClient.setQueryData(SESSION_KEY, session);

        const ensured = await ensureHostedSession(
            queryClient,
            makeInput({ sessionClient, now: () => 85_000 }),
        );

        expect(sessionClient.refresh).toHaveBeenCalledTimes(1);
        expect(ensured).toEqual(refreshed);
        expect(queryClient.getQueryData(SESSION_KEY)).toEqual(refreshed);
        expect(sessionClient.persistHostedSession).toHaveBeenCalledWith(
            refreshed,
        );
    });

    it("clears state and demands sign-in when the refresh token has expired", async () => {
        const session = makeSession({
            accessTokenExpiresAtMs: 100_000,
            refreshTokenExpiresAtMs: 200_000,
        });
        const sessionClient = makeSessionClient();
        const queryClient = makeQueryClient();
        queryClient.setQueryData(SESSION_KEY, session);

        await expect(
            ensureHostedSession(
                queryClient,
                makeInput({ sessionClient, now: () => 185_000 }),
            ),
        ).rejects.toThrow("Hosted session has expired; please sign in again");

        expect(sessionClient.clearHostedSession).toHaveBeenCalledTimes(1);
        expect(queryClient.getQueryData(SESSION_KEY)).toBeNull();
        expect(sessionClient.refresh).not.toHaveBeenCalled();
    });

    it("clears state when the refresh endpoint rejects with 401", async () => {
        const session = makeSession({ accessTokenExpiresAtMs: 100_000 });
        const sessionClient = makeSessionClient({
            refresh: jest
                .fn()
                .mockRejectedValue(
                    new HostedApiRequestError("refresh rejected", 401),
                ),
        });
        const queryClient = makeQueryClient();
        queryClient.setQueryData(SESSION_KEY, session);

        await expect(
            ensureHostedSession(
                queryClient,
                makeInput({ sessionClient, now: () => 85_000 }),
            ),
        ).rejects.toThrow("Hosted session expired; please sign in again");

        expect(sessionClient.clearHostedSession).toHaveBeenCalledTimes(1);
        expect(queryClient.getQueryData(SESSION_KEY)).toBeNull();
    });

    it("propagates non-401 refresh failures without clearing state", async () => {
        const session = makeSession({ accessTokenExpiresAtMs: 100_000 });
        const refreshError = new HostedApiRequestError("upstream down", 503);
        const sessionClient = makeSessionClient({
            refresh: jest.fn().mockRejectedValue(refreshError),
        });
        const queryClient = makeQueryClient();
        queryClient.setQueryData(SESSION_KEY, session);

        await expect(
            ensureHostedSession(
                queryClient,
                makeInput({ sessionClient, now: () => 85_000 }),
            ),
        ).rejects.toBe(refreshError);

        expect(sessionClient.clearHostedSession).not.toHaveBeenCalled();
        expect(queryClient.getQueryData(SESSION_KEY)).toEqual(session);
    });
});

describe("refreshHostedSession", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // @ts-expect-error test-only mock helper
        SecureStore.__resetStore();
    });

    it("dedupes concurrent refreshes per query client and base URL", async () => {
        const session = makeSession({ accessTokenExpiresAtMs: 1 });
        const refreshed = makeSession({
            accessToken: "access.new",
            accessTokenExpiresAtMs: 400_000,
        });
        const deferred = createDeferred<HostedSession>();
        const sessionClient = makeSessionClient({
            refresh: jest.fn().mockReturnValue(deferred.promise),
        });
        const queryClient = makeQueryClient();
        const input = makeInput({ sessionClient, now: () => 20_000 });
        await commitHostedSessionSignIn(queryClient, input, session);

        const first = refreshHostedSession(queryClient, input);
        const second = refreshHostedSession(queryClient, input);
        deferred.resolve(refreshed);

        await expect(first).resolves.toEqual(refreshed);
        await expect(second).resolves.toEqual(refreshed);
        expect(sessionClient.refresh).toHaveBeenCalledTimes(1);
        expect(sessionClient.refresh).toHaveBeenCalledWith(session);

        // After the in-flight refresh settles, a new call refreshes again.
        (sessionClient.refresh as jest.Mock).mockResolvedValue(refreshed);
        await refreshHostedSession(queryClient, input);
        expect(sessionClient.refresh).toHaveBeenCalledTimes(2);
    });

    it("refuses to refresh another logical session than the expected generation", async () => {
        const sessionClient = makeSessionClient({ refresh: jest.fn() });
        const queryClient = makeQueryClient();
        const input = makeInput({ sessionClient });
        const first = await commitHostedSessionSignIn(
            queryClient,
            input,
            makeSession({ accountId: "acct_synthetic_a" }),
        );
        await commitHostedSessionSignIn(
            queryClient,
            input,
            makeSession({ accountId: "acct_synthetic_b" }),
        );

        await expect(
            refreshHostedSession(queryClient, input, first.generation),
        ).rejects.toBeInstanceOf(HostedSessionSupersededError);
        await expect(
            ensureHostedSession(queryClient, input, first.generation),
        ).rejects.toBeInstanceOf(HostedSessionSupersededError);
        expect(sessionClient.refresh).not.toHaveBeenCalled();
    });
});

/**
 * The session store's generations against a faithful storage port whose
 * writes the test holds and releases: memory and the stored session must
 * both end as the newest decision, and no obsolete refresh token is reused.
 */
describe("hosted session generations (held storage)", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // @ts-expect-error test-only mock helper
        SecureStore.__resetStore();
    });

    const A1 = () =>
        makeSession({
            accountId: "acct_synthetic_a",
            accessToken: "access.a1",
            refreshToken: "refresh.a1",
            accessTokenExpiresAtMs: 1,
        });
    const A1Rotated = () =>
        makeSession({
            accountId: "acct_synthetic_a",
            accessToken: "access.a1.rotated",
            refreshToken: "refresh.a1.rotated",
            accessTokenExpiresAtMs: 900_000,
        });
    const A2 = () =>
        makeSession({
            accountId: "acct_synthetic_a",
            accessToken: "access.a2",
            refreshToken: "refresh.a2",
            accessTokenExpiresAtMs: 900_000,
        });
    const B = () =>
        makeSession({
            accountId: "acct_synthetic_b",
            accessToken: "access.b",
            refreshToken: "refresh.b",
            accessTokenExpiresAtMs: 900_000,
        });
    const C = () =>
        makeSession({
            accountId: "acct_synthetic_c",
            accessToken: "access.c",
            refreshToken: "refresh.c",
            accessTokenExpiresAtMs: 900_000,
        });

    async function signedInAsA1() {
        const storage = new HeldSessionStorage();
        const refresh = createDeferred<HostedSession>();
        const sessionClient = storage.sessionClient({
            refresh: jest.fn().mockReturnValueOnce(refresh.promise),
        });
        const queryClient = makeQueryClient();
        const input = makeInput({ sessionClient });
        const owner = await commitHostedSessionSignIn(queryClient, input, A1());
        return { storage, refresh, sessionClient, queryClient, input, owner };
    }

    const memory = (queryClient: QueryClient) =>
        queryClient.getQueryData<HostedSession | null>(SESSION_KEY);

    it("A's refresh finishing after A signed in again keeps the new sign-in (memory and disk)", async () => {
        const { storage, refresh, sessionClient, queryClient, input, owner } =
            await signedInAsA1();
        const refreshing = refreshHostedSession(queryClient, input);
        const again = await commitHostedSessionSignIn(queryClient, input, A2());
        expect(again.generation).not.toBe(owner.generation);
        refresh.resolve(A1Rotated());

        await expect(refreshing).rejects.toBeInstanceOf(
            HostedSessionSupersededError,
        );
        await storage.settled();
        expect(memory(queryClient)).toEqual(A2());
        expect(storage.disk).toEqual(A2());
        // The next refresh uses the new sign-in's refresh token only.
        (sessionClient.refresh as jest.Mock).mockResolvedValueOnce(A2());
        await refreshHostedSession(queryClient, input);
        expect(sessionClient.refresh).toHaveBeenLastCalledWith(A2());
    });

    it("A's refresh 401 after A signed in again never signs the new sign-in out", async () => {
        const { storage, refresh, sessionClient, queryClient, input } =
            await signedInAsA1();
        const refreshing = refreshHostedSession(queryClient, input);
        await commitHostedSessionSignIn(queryClient, input, A2());
        refresh.reject(new HostedApiRequestError("refresh rejected", 401));

        await expect(refreshing).rejects.toBeInstanceOf(
            HostedSessionSupersededError,
        );
        await storage.settled();
        expect(memory(queryClient)).toEqual(A2());
        expect(storage.disk).toEqual(A2());
        expect(sessionClient.clearHostedSession).not.toHaveBeenCalled();
    });

    it("A→B→A: the first A's late refresh touches neither memory nor disk", async () => {
        const { storage, refresh, queryClient, input } = await signedInAsA1();
        const refreshing = refreshHostedSession(queryClient, input);
        await commitHostedSessionSignIn(queryClient, input, B());
        await commitHostedSessionSignIn(queryClient, input, A2());
        refresh.resolve(A1Rotated());

        await expect(refreshing).rejects.toBeInstanceOf(
            HostedSessionSupersededError,
        );
        await storage.settled();
        expect(memory(queryClient)).toEqual(A2());
        expect(storage.disk).toEqual(A2());
    });

    it("a refresh finishing after sign-out never resurrects the session", async () => {
        const { storage, refresh, queryClient, input } = await signedInAsA1();
        const refreshing = refreshHostedSession(queryClient, input);
        await clearHostedSessionState(queryClient, input);
        refresh.resolve(A1Rotated());

        await expect(refreshing).rejects.toBeInstanceOf(
            HostedSessionSupersededError,
        );
        await storage.settled();
        expect(memory(queryClient)).toBeNull();
        expect(storage.disk).toBeNull();
    });

    it("A's refresh 401 ends A on disk too, while A is still current", async () => {
        const { storage, refresh, queryClient, input } = await signedInAsA1();
        const refreshing = refreshHostedSession(queryClient, input);
        refresh.reject(new HostedApiRequestError("refresh rejected", 401));

        await expect(refreshing).rejects.toThrow(
            "Hosted session expired; please sign in again",
        );
        await storage.settled();
        expect(memory(queryClient)).toBeNull();
        expect(storage.disk).toBeNull();
    });

    it("an older held storage write never overwrites a newer sign-in (C)", async () => {
        const { storage, refresh, queryClient, input } = await signedInAsA1();
        await storage.settled();
        // A's refresh commits into A's generation, but its write is held.
        const heldWrite = storage.holdNextWrite();
        const refreshing = refreshHostedSession(queryClient, input);
        refresh.resolve(A1Rotated());
        await waitFor(() => expect(heldWrite.started).toBe(true));
        expect(memory(queryClient)).toEqual(A1Rotated());
        // C signs in while A's write is still in flight.
        const signingInC = commitHostedSessionSignIn(queryClient, input, C());
        expect(memory(queryClient)).toEqual(C());
        heldWrite.release();
        await refreshing;
        await signingInC;
        await storage.settled();
        expect(memory(queryClient)).toEqual(C());
        expect(storage.disk).toEqual(C());
        expect(storage.writes.map((s) => s?.accountId ?? null)).toEqual([
            "acct_synthetic_a",
            "acct_synthetic_a",
            "acct_synthetic_c",
        ]);
    });

    it("a held sign-in write followed by sign-out ends signed out on disk", async () => {
        const storage = new HeldSessionStorage();
        const queryClient = makeQueryClient();
        const input = makeInput({ sessionClient: storage.sessionClient() });
        const heldWrite = storage.holdNextWrite();
        const signingIn = commitHostedSessionSignIn(queryClient, input, B());
        const clearing = clearHostedSessionState(queryClient, input);
        expect(memory(queryClient)).toBeNull();
        heldWrite.release();
        await Promise.all([signingIn, clearing]);
        expect(memory(queryClient)).toBeNull();
        expect(storage.disk).toBeNull();
    });

    it("a cleanup retry for a signed-out generation: refused once B signed in, before queueing or at its turn", async () => {
        const { storage, queryClient, input } = await signedInAsA1();
        await storage.settled();
        const failing = jest.fn(async () => {
            throw new Error("Synthetic storage failure");
        });
        const clearing = clearHostedSessionState(queryClient, {
            ...input,
            sessionClient: {
                ...input.sessionClient,
                clearHostedSession: failing,
            },
        });
        await expect(clearing).rejects.toThrow();
        const signedOut = currentHostedSessionGeneration(queryClient, BASE_URL);
        // Fails again: still offered.
        await expect(
            retryHostedSessionClear(
                queryClient,
                {
                    ...input,
                    sessionClient: {
                        ...input.sessionClient,
                        clearHostedSession: failing,
                    },
                },
                signedOut,
            ),
        ).resolves.toBe("failed");
        // One retry is sent and held; a second is queued behind it; B
        // commits. The sent one completes (in order, before B's write);
        // the queued one is refused at its turn.
        const heldWrite = storage.holdNextWrite();
        const sent = retryHostedSessionClear(queryClient, input, signedOut);
        await waitFor(() => expect(heldWrite.started).toBe(true));
        const queued = retryHostedSessionClear(queryClient, input, signedOut);
        const signingInB = commitHostedSessionSignIn(queryClient, input, B());
        heldWrite.release();
        await expect(sent).resolves.toBe("cleared");
        await expect(queued).resolves.toBe("superseded");
        await signingInB;
        await storage.settled();
        expect(storage.writes.slice(-2)).toEqual([null, B()]);
        expect(storage.disk).toEqual(B());
        // After B: refused before it is queued.
        const writes = storage.writes.length;
        await expect(
            retryHostedSessionClear(queryClient, input, signedOut),
        ).resolves.toBe("superseded");
        await storage.settled();
        expect(storage.writes).toHaveLength(writes);
    });

    it("a sign-out whose delete is still queued when B signs in never sends it; B is stored", async () => {
        const { storage, queryClient, input } = await signedInAsA1();
        await storage.settled();
        // An earlier write holds the queue, so A's delete is not sent yet.
        const heldWrite = storage.holdNextWrite();
        const revising = commitHostedSessionSignIn(queryClient, input, A2());
        await waitFor(() => expect(heldWrite.started).toBe(true));
        const clearing = clearHostedSessionState(queryClient, input);
        expect(memory(queryClient)).toBeNull();
        const signingInB = commitHostedSessionSignIn(queryClient, input, B());
        heldWrite.release();
        await Promise.all([revising, clearing, signingInB]);
        await storage.settled();
        expect(memory(queryClient)).toEqual(B());
        expect(storage.disk).toEqual(B());
        // A2, then B: the superseded delete was refused before it was sent.
        expect(
            storage.writes.slice(-2).map((s) => s?.accountId ?? null),
        ).toEqual(["acct_synthetic_a", "acct_synthetic_b"]);
        expect(storage.writes).not.toContain(null);
    });

    it("a stored session loaded after a newer sign-in never replaces it", async () => {
        const storage = new HeldSessionStorage();
        storage.disk = A1();
        const heldLoad = storage.holdNextLoad();
        const queryClient = makeQueryClient();
        const input = makeInput({ sessionClient: storage.sessionClient() });
        const loading = ensureHostedSession(queryClient, input).catch(
            (error: unknown) => error,
        );
        await waitFor(() => expect(heldLoad.started).toBe(true));
        // Memory changes at once; B's write waits for the load (storage order).
        const signingIn = commitHostedSessionSignIn(queryClient, input, B());
        expect(memory(queryClient)).toEqual(B());
        heldLoad.release();
        await signingIn;
        await loading;
        await storage.settled();
        expect(memory(queryClient)).toEqual(B());
        expect(storage.disk).toEqual(B());
    });

    it("a same-account token refresh is a credential revision, not a new generation", async () => {
        const { storage, refresh, queryClient, input, owner } =
            await signedInAsA1();
        const refreshing = refreshHostedSession(queryClient, input);
        refresh.resolve(A1Rotated());
        await expect(refreshing).resolves.toEqual(A1Rotated());
        await storage.settled();
        expect(currentHostedSessionOwner(queryClient, BASE_URL)).toEqual(owner);
        expect(isCurrentHostedSessionOwner(queryClient, BASE_URL, owner)).toBe(
            true,
        );
        expect(memory(queryClient)).toEqual(A1Rotated());
        expect(storage.disk).toEqual(A1Rotated());
    });
});

/**
 * Faithful stored-session port: one stored value, writes applied in call
 * order, each optionally held until released (as a slow secure store).
 */
class HeldSessionStorage {
    disk: HostedSession | null = null;
    readonly writes: (HostedSession | null)[] = [];
    private pending: Promise<void>[] = [];
    private heldWrites: HeldStep[] = [];
    private heldLoads: HeldStep[] = [];

    holdNextWrite(): HeldStep {
        const step = new HeldStep();
        this.heldWrites.push(step);
        return step;
    }

    holdNextLoad(): HeldStep {
        const step = new HeldStep();
        this.heldLoads.push(step);
        return step;
    }

    async settled(): Promise<void> {
        await flushPromises();
        await Promise.all(this.pending);
    }

    private write(value: HostedSession | null): Promise<void> {
        const step = this.heldWrites.shift();
        const done = (async () => {
            if (step) await step.wait();
            this.writes.push(value);
            this.disk = value;
        })();
        this.pending.push(done);
        return done;
    }

    sessionClient(overrides?: Partial<SessionClient>): SessionClient {
        return makeSessionClient({
            loadHostedSession: jest.fn(async () => {
                const step = this.heldLoads.shift();
                const value = this.disk;
                if (step) await step.wait();
                return value;
            }),
            persistHostedSession: jest.fn(async (session: HostedSession) =>
                this.write(session),
            ),
            clearHostedSession: jest.fn(async () => this.write(null)),
            ...overrides,
        });
    }
}

class HeldStep {
    started = false;
    private readonly gate = createDeferred<void>();

    async wait(): Promise<void> {
        this.started = true;
        await this.gate.promise;
    }

    release(): void {
        this.gate.resolve();
    }
}

describe("withHostedSessionRecovery", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // @ts-expect-error test-only mock helper
        SecureStore.__resetStore();
    });

    it("runs the request with the ensured session", async () => {
        const session = makeSession({ accessTokenExpiresAtMs: 100_000 });
        const sessionClient = makeSessionClient();
        const queryClient = makeQueryClient();
        queryClient.setQueryData(SESSION_KEY, session);
        const request = jest.fn().mockResolvedValue("payload");

        const result = await withHostedSessionRecovery(
            queryClient,
            makeInput({ sessionClient, now: () => 20_000 }),
            request,
        );

        expect(result).toBe("payload");
        expect(request).toHaveBeenCalledTimes(1);
        expect(request).toHaveBeenCalledWith(session);
    });

    it("refreshes and retries exactly once after a hosted-client 401", async () => {
        const session = makeSession({ accessTokenExpiresAtMs: 100_000 });
        const refreshed = makeSession({
            accessToken: "access.new",
            accessTokenExpiresAtMs: 400_000,
        });
        const sessionClient = makeSessionClient({
            refresh: jest.fn().mockResolvedValue(refreshed),
        });
        const queryClient = makeQueryClient();
        queryClient.setQueryData(SESSION_KEY, session);
        const request = jest
            .fn()
            .mockRejectedValueOnce(
                new HostedApiClientRequestError("access token rejected", 401),
            )
            .mockResolvedValueOnce("payload");

        const result = await withHostedSessionRecovery(
            queryClient,
            makeInput({ sessionClient, now: () => 20_000 }),
            request,
        );

        expect(result).toBe("payload");
        expect(sessionClient.refresh).toHaveBeenCalledTimes(1);
        expect(request).toHaveBeenNthCalledWith(1, session);
        expect(request).toHaveBeenNthCalledWith(2, refreshed);
    });

    it("does not recover from non-401 request failures", async () => {
        const session = makeSession({ accessTokenExpiresAtMs: 100_000 });
        const sessionClient = makeSessionClient();
        const queryClient = makeQueryClient();
        queryClient.setQueryData(SESSION_KEY, session);
        const requestError = new HostedApiClientRequestError(
            "rate limited",
            429,
        );
        const request = jest.fn().mockRejectedValue(requestError);

        await expect(
            withHostedSessionRecovery(
                queryClient,
                makeInput({ sessionClient, now: () => 20_000 }),
                request,
            ),
        ).rejects.toBe(requestError);

        expect(sessionClient.refresh).not.toHaveBeenCalled();
        expect(request).toHaveBeenCalledTimes(1);
    });

    it("only recovers from HostedApiClientRequestError 401s, not session-client 401s", async () => {
        const session = makeSession({ accessTokenExpiresAtMs: 100_000 });
        const sessionClient = makeSessionClient();
        const queryClient = makeQueryClient();
        queryClient.setQueryData(SESSION_KEY, session);
        const requestError = new HostedApiRequestError("unauthorized", 401);
        const request = jest.fn().mockRejectedValue(requestError);

        await expect(
            withHostedSessionRecovery(
                queryClient,
                makeInput({ sessionClient, now: () => 20_000 }),
                request,
            ),
        ).rejects.toBe(requestError);

        expect(sessionClient.refresh).not.toHaveBeenCalled();
        expect(request).toHaveBeenCalledTimes(1);
    });
});

describe("reviseCurrentHostedSession", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // @ts-expect-error test-only mock helper
        SecureStore.__resetStore();
    });

    it("ignores a revision while signed out (never resurrects a session)", async () => {
        const sessionClient = makeSessionClient();
        const queryClient = makeQueryClient();
        queryClient.setQueryData(SESSION_KEY, null);

        await expect(
            reviseCurrentHostedSession(
                queryClient,
                makeInput({ sessionClient, now: () => 20_000 }),
                makeSession({}),
            ),
        ).resolves.toBe(false);

        expect(queryClient.getQueryData(SESSION_KEY)).toBeNull();
        expect(sessionClient.persistHostedSession).not.toHaveBeenCalled();
    });

    it("persists the session and fans out the account profile caches", async () => {
        const profile = {
            alias: "Custom Alias",
            alias_is_default: false,
            profile_version: 3,
        };
        const session = makeSession({ accountProfile: profile });
        const sessionClient = makeSessionClient();
        const queryClient = makeQueryClient();
        const input = makeInput({ sessionClient, now: () => 20_000 });
        await commitHostedSessionSignIn(queryClient, input, makeSession({}));

        await expect(
            reviseCurrentHostedSession(queryClient, input, session),
        ).resolves.toBe(true);

        expect(queryClient.getQueryData(SESSION_KEY)).toEqual(session);
        expect(sessionClient.persistHostedSession).toHaveBeenCalledWith(
            session,
        );
        expect(
            queryClient.getQueryData([
                "hostedStation",
                BASE_URL,
                "account-profile",
                "acc_123",
            ]),
        ).toEqual(profile);
        expect(queryClient.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe(
            "Custom Alias",
        );
        await expect(
            SecureStore.getItemAsync(SECURESTORE_CONDUIT_NAME_KEY),
        ).resolves.toBe("Custom Alias");
    });

    it("keeps the newest access token when an older write races in", async () => {
        const current = makeSession({
            accessToken: "access.newest",
            accessTokenExpiresAtMs: 500_000,
        });
        const stale = makeSession({
            accessToken: "access.stale",
            accessTokenExpiresAtMs: 100_000,
            accountProfile: {
                alias: "Fresh Alias",
                alias_is_default: false,
                profile_version: 7,
            },
            personalPairingWrapperBaseUrl: "https://pp.example.test",
        });
        const sessionClient = makeSessionClient();
        const queryClient = makeQueryClient();
        const input = makeInput({ sessionClient, now: () => 20_000 });
        await commitHostedSessionSignIn(queryClient, input, current);

        await reviseCurrentHostedSession(queryClient, input, stale);

        const merged = queryClient.getQueryData<HostedSession>(SESSION_KEY);
        expect(merged?.accessToken).toBe("access.newest");
        expect(merged?.accessTokenExpiresAtMs).toBe(500_000);
        expect(merged?.accountProfile).toEqual(stale.accountProfile);
        expect(merged?.personalPairingWrapperBaseUrl).toBe(
            "https://pp.example.test",
        );
        expect(sessionClient.persistHostedSession).toHaveBeenCalledWith(merged);
    });

    it("ignores another account (only a sign-in starts a session)", async () => {
        const current = makeSession({
            accessToken: "access.newest",
            accessTokenExpiresAtMs: 500_000,
        });
        const next = makeSession({
            accountId: "acc_456",
            accessToken: "access.other",
            accessTokenExpiresAtMs: 100_000,
        });
        const sessionClient = makeSessionClient();
        const queryClient = makeQueryClient();
        const input = makeInput({ sessionClient, now: () => 20_000 });
        const owner = await commitHostedSessionSignIn(
            queryClient,
            input,
            current,
        );

        await expect(
            reviseCurrentHostedSession(queryClient, input, next),
        ).resolves.toBe(false);

        expect(queryClient.getQueryData(SESSION_KEY)).toEqual(current);
        expect(currentHostedSessionOwner(queryClient, BASE_URL)).toEqual(owner);
    });
});

describe("sign-out cleanup record (session store owned)", () => {
    const failing = () =>
        makeSessionClient({
            clearHostedSession: jest.fn(async () => {
                throw new Error("Synthetic storage failure");
            }),
        });

    async function failedSignOut(queryClient: QueryClient, baseUrl = BASE_URL) {
        const input = makeInput({ baseUrl, sessionClient: failing() });
        await commitHostedSessionSignIn(queryClient, input, makeSession({}));
        await expect(
            clearHostedSessionState(queryClient, input, { offerCleanup: true }),
        ).rejects.toThrow();
        return input;
    }

    it("is recorded only for an explicit sign-out, and seen per QueryClient and base URL only", async () => {
        const queryClient = makeQueryClient();
        const other = makeQueryClient();
        await failedSignOut(queryClient);
        expect(currentHostedSignOutCleanup(queryClient, BASE_URL)).toEqual({
            generation: currentHostedSessionGeneration(queryClient, BASE_URL),
            retrying: null,
        });
        expect(currentHostedSignOutCleanup(other, BASE_URL)).toBeNull();
        expect(
            currentHostedSignOutCleanup(
                queryClient,
                "https://other.example.test",
            ),
        ).toBeNull();
        // A clear without the option (an ended session) records nothing.
        const plain = makeQueryClient();
        const input = makeInput({ sessionClient: failing() });
        await commitHostedSessionSignIn(plain, input, makeSession({}));
        await expect(clearHostedSessionState(plain, input)).rejects.toThrow();
        expect(currentHostedSignOutCleanup(plain, BASE_URL)).toBeNull();
    });

    it("one retry at a time, published once to subscribers; a sign-in retires it", async () => {
        const queryClient = makeQueryClient();
        const input = await failedSignOut(queryClient);
        const generation = currentHostedSessionGeneration(
            queryClient,
            BASE_URL,
        );
        const changes: unknown[] = [];
        const unsubscribe = subscribeHostedSignOutCleanup(
            queryClient,
            BASE_URL,
            () =>
                changes.push(
                    currentHostedSignOutCleanup(queryClient, BASE_URL),
                ),
        );
        const held = createDeferred<void>();
        const clear = jest.fn(async () => {
            await held.promise;
        });
        const retryInput = makeInput({
            sessionClient: makeSessionClient({ clearHostedSession: clear }),
        });
        const first = retryHostedSignOutCleanup(
            queryClient,
            retryInput,
            generation,
        );
        const second = retryHostedSignOutCleanup(
            queryClient,
            input,
            generation,
        );
        expect(second).toBe(first);
        held.resolve();
        await expect(first).resolves.toBe("cleared");
        expect(clear).toHaveBeenCalledTimes(1);
        expect(changes).toEqual([{ generation, retrying: first }, null]);
        // A new failure, then a sign-in: retired, and an old retry sends nothing.
        await failedSignOut(queryClient);
        const signedOut = currentHostedSessionGeneration(queryClient, BASE_URL);
        await commitHostedSessionSignIn(queryClient, input, makeSession({}));
        expect(currentHostedSignOutCleanup(queryClient, BASE_URL)).toBeNull();
        const late = jest.fn();
        await expect(
            retryHostedSignOutCleanup(
                queryClient,
                makeInput({
                    sessionClient: makeSessionClient({
                        clearHostedSession: late,
                    }),
                }),
                signedOut,
            ),
        ).resolves.toBe("superseded");
        expect(late).not.toHaveBeenCalled();
        unsubscribe();
    });
});

describe("clearHostedSessionState", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("clears the persisted and cached session state", async () => {
        const sessionClient = makeSessionClient();
        const queryClient = makeQueryClient();
        queryClient.setQueryData(SESSION_KEY, makeSession({}));

        await clearHostedSessionState(
            queryClient,
            makeInput({ sessionClient, now: () => 20_000 }),
        );

        expect(sessionClient.clearHostedSession).toHaveBeenCalledTimes(1);
        expect(queryClient.getQueryData(SESSION_KEY)).toBeNull();
    });
});

type SessionClient = ReturnType<typeof createHostedSessionClient>;

function makeSession(input: {
    accountId?: string;
    accessToken?: string;
    refreshToken?: string;
    accessTokenExpiresAtMs?: number;
    refreshTokenExpiresAtMs?: number;
    accountProfile?: HostedSession["accountProfile"];
    personalPairingWrapperBaseUrl?: string | null;
}): HostedSession {
    return {
        accountId: input.accountId ?? "acc_123",
        accessToken: input.accessToken ?? "access.token",
        accessTokenExpiresAtMs: input.accessTokenExpiresAtMs ?? 1_000_000,
        refreshToken: input.refreshToken ?? "refresh.token",
        refreshTokenExpiresAtMs: input.refreshTokenExpiresAtMs ?? 2_000_000,
        personalPairingWrapperBaseUrl:
            input.personalPairingWrapperBaseUrl ?? null,
        accountProfile: input.accountProfile ?? null,
    };
}

function makeSessionClient(overrides?: Partial<SessionClient>): SessionClient {
    return {
        login: jest.fn(),
        refresh: jest.fn(),
        loadHostedSession: jest.fn().mockResolvedValue(null),
        persistHostedSession: jest.fn(),
        clearHostedSession: jest.fn(),
        ...overrides,
    };
}

function makeInput(overrides: {
    baseUrl?: string;
    now?: () => number;
    sessionClient?: SessionClient;
}): HostedSessionDependencies {
    return {
        baseUrl: overrides.baseUrl ?? BASE_URL,
        now: overrides.now ?? (() => 20_000),
        sessionClient: overrides.sessionClient ?? makeSessionClient(),
    };
}

function makeQueryClient(): QueryClient {
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, gcTime: Infinity },
            mutations: { retry: false },
        },
    });
    mountedQueryClients.push(queryClient);
    return queryClient;
}

function renderHook<T>(
    queryClient: QueryClient,
    useHook: () => T,
): { current: T | null } {
    const result: { current: T | null } = { current: null };
    function Probe() {
        result.current = useHook();
        return null;
    }
    act(() => {
        mountedRenderers.push(
            create(
                <QueryClientProvider client={queryClient}>
                    <Probe />
                </QueryClientProvider>,
            ),
        );
    });
    return result;
}

function findQueryOptions(
    predicate: (queryKey: readonly unknown[]) => boolean,
): Record<string, unknown> {
    const options = (useQuery as unknown as jest.Mock).mock.calls
        .map((call) => call[0] as { queryKey: readonly unknown[] })
        .filter((candidate) => predicate(candidate.queryKey))
        .pop();
    if (!options) {
        throw new Error("useQuery was not called with a matching query key");
    }
    return options as unknown as Record<string, unknown>;
}

const mountedRenderers: ReactTestRenderer[] = [];
const mountedQueryClients: QueryClient[] = [];

function unmountAll(): void {
    mountedRenderers.splice(0).forEach((renderer) => {
        act(() => {
            renderer.unmount();
        });
    });
    mountedQueryClients.splice(0).forEach((queryClient) => {
        queryClient.clear();
    });
}

async function flushPromises(): Promise<void> {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
}

async function waitFor(assertion: () => void): Promise<void> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 12; attempt += 1) {
        try {
            assertion();
            return;
        } catch (error) {
            lastError = error;
            await flushPromises();
        }
    }

    throw lastError;
}

function createDeferred<T>(): {
    promise: Promise<T>;
    resolve(value: T): void;
    reject(error: unknown): void;
} {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((promiseResolve, promiseReject) => {
        resolve = promiseResolve;
        reject = promiseReject;
    });
    return { promise, resolve, reject };
}
