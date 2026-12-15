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
import { base64nopad } from "@scure/base";
import { QueryClient } from "@tanstack/react-query";
import * as SecureStore from "expo-secure-store";
import { AppState, AppStateStatus, Platform } from "react-native";
import { ReactTestRenderer, act, create } from "react-test-renderer";

import {
    generateEd25519KeyPair,
    keyPairToBase64nopad,
} from "@/src/common/cryptography";
import { timedLog } from "@/src/common/utils";
import {
    QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
    SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
} from "@/src/constants";
import {
    HostedApiClientRequestError,
    HostedPersonalCompartmentIdChange,
    HostedPersonalCompartmentIdClient,
    HostedPersonalCompartmentIdConflictError,
    HostedPersonalCompartmentIdRateLimitedError,
    HostedPersonalCompartmentIdReplaceUnsupportedError,
} from "@/src/hosted/apiClient";
import {
    HostedPersonalCompartmentSync,
    useHostedPersonalCompartmentSync,
} from "@/src/hosted/personalCompartmentSync";
import { hostedQueryKeys } from "@/src/hosted/queryKeys";
import type { HostedSession } from "@/src/hosted/sessionClient";
import type { HostedSessionDependencies } from "@/src/hosted/sessionQueries";
import {
    PersonalPairingIdentity,
    PersonalPairingIdentityChoiceError,
    decidePersonalPairingIdentity,
} from "@/src/pairing/identitySync";
import {
    SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY,
    loadPersonalPairingIdentity,
    markPersonalPairingLinkUsed,
    reconcileAndroidPersonalCompartmentId,
} from "@/src/personalCompartmentId";

// Redacted fixture IDs (valid shape, not real pairing identities).
const id = (letter: string) => `${letter.repeat(42)}A`;
const LOCAL = id("L");
const ACCOUNT = id("C");
const RESET = id("R");
const OTHER = id("Q");
const ROLLED = id("W");
const ALL_IDS = [LOCAL, ACCOUNT, RESET, OTHER, ROLLED];
const BASE_URL = "https://hcb.example.test";

/** In-memory HCB: reserve (first write wins), replace (CAS), roll. */
class FakeHcb {
    readonly accounts = new Map<string, string | null>();
    replaceSupport: "supported" | 404 | 405 = "supported";
    rateLimitedSeconds: number | null = null;
    readonly calls: string[] = [];
    readonly replaceKeys: string[] = [];
    /** Runs once before the next reserve answer (concurrent changes). */
    beforeReserve: (() => Promise<void> | void) | null = null;

    reserve = jest.fn(async (token: string, localId: string) => {
        this.calls.push(`reserve:${token}`);
        const hook = this.beforeReserve;
        this.beforeReserve = null;
        await hook?.();
        const accountId = token;
        const current = this.accounts.get(accountId) ?? null;
        if (current === null) {
            this.accounts.set(accountId, localId);
            return localId;
        }
        if (current === localId) return localId;
        throw new HostedPersonalCompartmentIdConflictError(current);
    });

    replace = jest.fn(
        async (
            token: string,
            input: {
                personalCompartmentId: string;
                expectedPersonalCompartmentId: string;
                idempotencyKey: string;
            },
        ): Promise<HostedPersonalCompartmentIdChange> => {
            this.calls.push(`replace:${token}`);
            this.replaceKeys.push(input.idempotencyKey);
            if (this.replaceSupport !== "supported")
                throw new HostedPersonalCompartmentIdReplaceUnsupportedError(
                    this.replaceSupport,
                );
            const current = this.accounts.get(token) ?? null;
            if (current !== input.expectedPersonalCompartmentId) {
                if (current === null)
                    throw new HostedApiClientRequestError(
                        "conflict",
                        409,
                        "personal_compartment_id_conflict",
                    );
                throw new HostedPersonalCompartmentIdConflictError(current);
            }
            if (input.personalCompartmentId !== current) {
                if (this.rateLimitedSeconds !== null)
                    throw new HostedPersonalCompartmentIdRateLimitedError(
                        this.rateLimitedSeconds,
                    );
                this.accounts.set(token, input.personalCompartmentId);
            }
            return {
                personalCompartmentId: input.personalCompartmentId,
                pollAfterSeconds: 5,
            };
        },
    );

    roll = jest.fn(
        async (token: string): Promise<HostedPersonalCompartmentIdChange> => {
            this.calls.push(`roll:${token}`);
            if (this.rateLimitedSeconds !== null)
                throw new HostedPersonalCompartmentIdRateLimitedError(
                    this.rateLimitedSeconds,
                );
            this.accounts.set(token, ROLLED);
            return { personalCompartmentId: ROLLED, pollAfterSeconds: 5 };
        },
    );
}

function session(accountId: string): HostedSession {
    // The access token is the account ID so the fake HCB can route by it.
    return {
        accountId,
        accessToken: accountId,
        accessTokenExpiresAtMs: 10_000_000,
        refreshToken: "refresh",
        refreshTokenExpiresAtMs: 10_000_000,
        personalPairingWrapperBaseUrl: null,
        accountProfile: null,
    };
}

async function storeLocal(localId: string) {
    await SecureStore.setItemAsync(
        SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
        localId,
    );
}

async function storeIdentity(identity: Partial<PersonalPairingIdentity>) {
    await SecureStore.setItemAsync(
        SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY,
        JSON.stringify({
            version: 1,
            link: null,
            usedId: null,
            pendingResetId: null,
            ...identity,
        }),
    );
}

const storedLocal = () =>
    SecureStore.getItemAsync(SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY);

async function waitFor(assertion: () => void | Promise<void>) {
    const started = Date.now();
    for (;;) {
        try {
            await assertion();
            return;
        } catch (error) {
            if (Date.now() - started > 2000) throw error;
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 5));
            });
        }
    }
}

async function settle() {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
    });
}

describe("useHostedPersonalCompartmentSync (identity sync)", () => {
    const originalPlatform = Platform.OS;
    let appStateListeners: Set<(state: AppStateStatus) => void>;
    let hcb: FakeHcb;
    let queryClient: QueryClient;
    let delays: number[];
    let renderer: ReactTestRenderer | null;
    let sync: HostedPersonalCompartmentSync | null;
    let deps: Parameters<typeof useHostedPersonalCompartmentSync>[0];

    function Harness() {
        sync = useHostedPersonalCompartmentSync(deps);
        return null;
    }

    async function mount() {
        await act(async () => {
            renderer = create(<Harness />);
        });
    }

    async function unmount() {
        await act(async () => {
            renderer?.unmount();
        });
        renderer = null;
    }

    /** App relaunch: a new provider (and session start) on the same storage. */
    async function relaunch() {
        await unmount();
        queryClient.removeQueries({
            queryKey: [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
        });
        await mount();
    }

    async function signIn(accountId: string) {
        await act(async () => {
            queryClient.setQueryData(
                hostedQueryKeys.session(BASE_URL),
                session(accountId),
            );
        });
    }

    async function signOut() {
        await act(async () => {
            sync?.stop();
            queryClient.setQueryData(hostedQueryKeys.session(BASE_URL), null);
        });
    }

    async function foreground() {
        await act(async () => {
            appStateListeners.forEach((listener) => listener("background"));
            appStateListeners.forEach((listener) => listener("active"));
        });
    }

    const choice = () => sync?.choice.getSnapshot() ?? null;

    beforeEach(() => {
        // @ts-expect-error - Mock method for testing, see jestSetup.js
        SecureStore.__resetStore();
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "android",
        });
        appStateListeners = new Set();
        jest.spyOn(AppState, "addEventListener").mockImplementation(
            (_, listener) => {
                appStateListeners.add(listener);
                return { remove: () => appStateListeners.delete(listener) };
            },
        );
        hcb = new FakeHcb();
        delays = [];
        queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false, gcTime: Infinity } },
        });
        const changeClient: HostedPersonalCompartmentIdClient = {
            replacePersonalCompartmentId: hcb.replace,
            rollPersonalCompartmentId: hcb.roll,
        };
        deps = {
            queryClient,
            sessionDeps: {
                baseUrl: BASE_URL,
                now: () => 1_000,
                sessionClient: {
                    refresh: jest.fn(),
                } as unknown as HostedSessionDependencies["sessionClient"],
            },
            apiClient: { setPersonalCompartmentId: hcb.reserve },
            changeClient,
            isOffline: false,
            delay: async (ms) => {
                delays.push(ms);
            },
        };
        renderer = null;
        sync = null;
    });

    afterEach(async () => {
        await unmount();
        queryClient.clear();
        jest.restoreAllMocks();
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: originalPlatform,
        });
    });

    test("row 1 — reserve succeeds: a fresh account keeps the local ID and links it", async () => {
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: LOCAL });
        await mount();
        await signIn("acc_a");
        await waitFor(async () =>
            expect((await loadPersonalPairingIdentity()).link).toEqual({
                accountId: "acc_a",
                linkedId: LOCAL,
            }),
        );
        expect(hcb.accounts.get("acc_a")).toBe(LOCAL);
        expect(await storedLocal()).toBe(LOCAL);
        expect(choice()).toBeNull();
        expect(hcb.replace).not.toHaveBeenCalled();
    });

    test("row 2 — signed-out reset on the linked account: replace(local, expected=account), then link, no prompt", async () => {
        hcb.accounts.set("acc_a", LOCAL);
        // Linked earlier, then reset while signed out (used: the station ran it).
        await storeLocal(LOCAL);
        await storeIdentity({
            link: { accountId: "acc_a", linkedId: LOCAL },
            usedId: LOCAL,
        });
        await act(async () => {
            await reconcileAndroidPersonalCompartmentId(RESET, () => true, {
                kind: "signed-out-reset",
            });
        });
        await markPersonalPairingLinkUsed(RESET);
        expect((await loadPersonalPairingIdentity()).pendingResetId).toBe(
            RESET,
        );
        await mount();
        await signIn("acc_a");
        await waitFor(async () =>
            expect(await loadPersonalPairingIdentity()).toEqual({
                link: { accountId: "acc_a", linkedId: RESET },
                usedId: RESET,
                pendingResetId: null,
            }),
        );
        expect(hcb.replace).toHaveBeenCalledWith("acc_a", {
            personalCompartmentId: RESET,
            expectedPersonalCompartmentId: LOCAL,
            idempotencyKey: expect.stringMatching(/^pairing-reset-push-/),
        });
        expect(hcb.accounts.get("acc_a")).toBe(RESET);
        expect(await storedLocal()).toBe(RESET);
        expect(hcb.roll).not.toHaveBeenCalled();
        expect(choice()).toBeNull();
    });

    test.each([404, 405] as const)(
        "row 2 — HCB without replace (%s): roll instead and adopt its ID, so the pre-reset link dies",
        async (status) => {
            hcb.replaceSupport = status;
            hcb.accounts.set("acc_a", LOCAL);
            await storeLocal(RESET);
            await storeIdentity({
                link: { accountId: "acc_a", linkedId: LOCAL },
                usedId: RESET,
                pendingResetId: RESET,
            });
            await mount();
            await signIn("acc_a");
            await waitFor(async () => expect(await storedLocal()).toBe(ROLLED));
            expect(hcb.calls).toEqual([
                "reserve:acc_a",
                "replace:acc_a",
                "roll:acc_a",
            ]);
            expect(hcb.accounts.get("acc_a")).toBe(ROLLED);
            expect(
                queryClient.getQueryData([
                    QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
                ]),
            ).toBe(ROLLED);
            expect(await loadPersonalPairingIdentity()).toEqual({
                link: { accountId: "acc_a", linkedId: ROLLED },
                usedId: RESET,
                pendingResetId: null,
            });
            expect(choice()).toBeNull();
        },
    );

    test("row 2 — replace 409 re-evaluates with the new current ID", async () => {
        hcb.accounts.set("acc_a", LOCAL);
        await storeLocal(RESET);
        await storeIdentity({
            link: { accountId: "acc_a", linkedId: LOCAL },
            usedId: null,
            pendingResetId: RESET,
        });
        // Another phone rolls between reserve and replace.
        const replace = hcb.replace.getMockImplementation()!;
        hcb.replace.mockImplementationOnce(async (token, input) => {
            hcb.accounts.set("acc_a", OTHER);
            return replace(token, input);
        });
        await mount();
        await signIn("acc_a");
        // Re-evaluated: not the linked ID any more and the reset is unused → adopt.
        await waitFor(async () => expect(await storedLocal()).toBe(OTHER));
        expect(hcb.calls).toEqual(["reserve:acc_a", "replace:acc_a"]);
        expect((await loadPersonalPairingIdentity()).link).toEqual({
            accountId: "acc_a",
            linkedId: OTHER,
        });
    });

    test("row 2 — a 429 waits retry_after_seconds, then retries with the same idempotency key", async () => {
        hcb.accounts.set("acc_a", LOCAL);
        hcb.rateLimitedSeconds = 30;
        await storeLocal(RESET);
        await storeIdentity({
            link: { accountId: "acc_a", linkedId: LOCAL },
            usedId: RESET,
            pendingResetId: RESET,
        });
        deps.delay = async (ms) => {
            delays.push(ms);
            hcb.rateLimitedSeconds = null;
        };
        await mount();
        await signIn("acc_a");
        await waitFor(async () =>
            expect(hcb.accounts.get("acc_a")).toBe(RESET),
        );
        expect(delays).toEqual([30_000]);
        expect(hcb.replaceKeys).toHaveLength(2);
        expect(hcb.replaceKeys[0]).toBe(hcb.replaceKeys[1]);
        await waitFor(async () =>
            expect((await loadPersonalPairingIdentity()).pendingResetId).toBe(
                null,
            ),
        );
    });

    test("row 3 — reset on web while the phone stays foregrounded and signed in: the foreground re-check adopts silently", async () => {
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: LOCAL });
        await mount();
        await signIn("acc_a");
        await waitFor(async () =>
            expect((await loadPersonalPairingIdentity()).link?.linkedId).toBe(
                LOCAL,
            ),
        );
        // Web rolls the account's ID; the phone keeps running the old one.
        hcb.accounts.set("acc_a", ROLLED);
        await settle();
        expect(await storedLocal()).toBe(LOCAL);
        await foreground();
        await waitFor(async () => expect(await storedLocal()).toBe(ROLLED));
        expect(
            queryClient.getQueryData([
                QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
            ]),
        ).toBe(ROLLED);
        expect((await loadPersonalPairingIdentity()).link).toEqual({
            accountId: "acc_a",
            linkedId: ROLLED,
        });
        expect(choice()).toBeNull();
        expect(hcb.calls).toEqual(["reserve:acc_a", "reserve:acc_a"]);
    });

    test("row 4 — local never used: adopts the account's ID silently and links it", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: null });
        await mount();
        await signIn("acc_a");
        await waitFor(async () => expect(await storedLocal()).toBe(ACCOUNT));
        expect((await loadPersonalPairingIdentity()).link).toEqual({
            accountId: "acc_a",
            linkedId: ACCOUNT,
        });
        expect(choice()).toBeNull();
    });

    test("row 5 — local used: Choice; unresolved keeps local, foreground re-checks skip, the next session start asks again", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: LOCAL });
        await mount();
        await signIn("acc_a");
        await waitFor(() =>
            expect(choice()).toMatchObject({
                accountId: "acc_a",
                localId: LOCAL,
                accountCompartmentId: ACCOUNT,
                keepAvailable: true,
            }),
        );
        expect(await storedLocal()).toBe(LOCAL);
        await act(async () => sync?.choice.decideLater(choice()!.id));
        expect(choice()).toBeNull();
        await foreground();
        await settle();
        expect(hcb.calls).toEqual(["reserve:acc_a"]);
        expect(await storedLocal()).toBe(LOCAL);
        // Next session start (relaunch) asks again.
        await relaunch();
        await waitFor(() => expect(choice()).not.toBeNull());
        expect(hcb.calls).toEqual(["reserve:acc_a", "reserve:acc_a"]);
        // Sign-out then sign-in is also a session start.
        await act(async () => sync?.choice.decideLater(choice()!.id));
        await signOut();
        await signIn("acc_a");
        await waitFor(() => expect(choice()).not.toBeNull());
    });

    test("Choice — Use your account's link: commits and links the account's ID, then resumes foreground re-checks", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: LOCAL });
        await mount();
        await signIn("acc_a");
        await waitFor(() => expect(choice()).not.toBeNull());
        const choiceId = choice()!.id;
        let adopted: string | undefined;
        await act(async () => {
            adopted = await sync?.choice.adoptAccountLink(choiceId);
        });
        expect(adopted).toBe(ACCOUNT);
        expect(await storedLocal()).toBe(ACCOUNT);
        expect((await loadPersonalPairingIdentity()).link).toEqual({
            accountId: "acc_a",
            linkedId: ACCOUNT,
        });
        // Publishing waits for the caller (it awaits native readback).
        expect(
            queryClient.getQueryData([
                QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
            ]),
        ).toBe(LOCAL);
        // A retry after an unconfirmed attempt finds it committed.
        await act(async () => {
            adopted = await sync?.choice.adoptAccountLink(choiceId);
        });
        expect(adopted).toBe(ACCOUNT);
        await act(async () => sync?.choice.complete(choiceId));
        expect(choice()).toBeNull();
        queryClient.setQueryData(
            [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
            ACCOUNT,
        );
        await foreground();
        await waitFor(() => expect(hcb.calls).toHaveLength(2));
        expect(hcb.reserve).toHaveBeenLastCalledWith("acc_a", ACCOUNT);
    });

    test("Choice — Keep this phone's link: replace(local, expected=account), link local, station unchanged", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: LOCAL });
        await mount();
        await signIn("acc_a");
        await waitFor(() => expect(choice()).not.toBeNull());
        let outcome: string | undefined;
        await act(async () => {
            outcome = await sync?.choice.keepDeviceLink(choice()!.id);
        });
        expect(outcome).toBe("kept");
        expect(hcb.replace).toHaveBeenCalledWith("acc_a", {
            personalCompartmentId: LOCAL,
            expectedPersonalCompartmentId: ACCOUNT,
            idempotencyKey: expect.stringMatching(/^pairing-keep-/),
        });
        expect(hcb.accounts.get("acc_a")).toBe(LOCAL);
        expect(await storedLocal()).toBe(LOCAL);
        expect((await loadPersonalPairingIdentity()).link).toEqual({
            accountId: "acc_a",
            linkedId: LOCAL,
        });
        expect(choice()).toBeNull();
        await foreground();
        await waitFor(() => expect(hcb.calls).toHaveLength(3));
    });

    test("Choice — keep answered 409: re-evaluates with the new current ID and asks again", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: LOCAL });
        await mount();
        await signIn("acc_a");
        await waitFor(() => expect(choice()).not.toBeNull());
        const first = choice()!;
        hcb.accounts.set("acc_a", OTHER);
        let outcome: string | undefined;
        await act(async () => {
            outcome = await sync?.choice.keepDeviceLink(first.id);
        });
        expect(outcome).toBe("choose-again");
        expect(choice()).toMatchObject({
            id: first.id,
            revision: 1,
            accountCompartmentId: OTHER,
            accountLinkChanged: true,
        });
        await act(async () => {
            outcome = await sync?.choice.keepDeviceLink(first.id);
        });
        expect(outcome).toBe("kept");
        expect(hcb.replace).toHaveBeenLastCalledWith("acc_a", {
            personalCompartmentId: LOCAL,
            expectedPersonalCompartmentId: OTHER,
            idempotencyKey: expect.any(String),
        });
        // A new expected ID is a new request, not a replay.
        expect(hcb.replaceKeys[0]).not.toBe(hcb.replaceKeys[1]);
        expect(hcb.accounts.get("acc_a")).toBe(LOCAL);
    });

    test("Choice — keep when the account has no ID any more (409 without current): reserve takes local and links it", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: LOCAL });
        await mount();
        await signIn("acc_a");
        await waitFor(() => expect(choice()).not.toBeNull());
        hcb.accounts.set("acc_a", null);
        let outcome: string | undefined;
        await act(async () => {
            outcome = await sync?.choice.keepDeviceLink(choice()!.id);
        });
        expect(outcome).toBe("kept");
        expect(hcb.calls.slice(-2)).toEqual(["replace:acc_a", "reserve:acc_a"]);
        expect(hcb.accounts.get("acc_a")).toBe(LOCAL);
    });

    test.each([404, 405] as const)(
        "Choice — keep against an HCB without replace (%s): keep becomes unavailable; the account link still works",
        async (status) => {
            hcb.replaceSupport = status;
            hcb.accounts.set("acc_a", ACCOUNT);
            await storeLocal(LOCAL);
            await storeIdentity({ usedId: LOCAL });
            await mount();
            await signIn("acc_a");
            await waitFor(() => expect(choice()).not.toBeNull());
            const choiceId = choice()!.id;
            let error: unknown;
            await act(async () => {
                error = await sync?.choice
                    .keepDeviceLink(choiceId)
                    .catch((caught: unknown) => caught);
            });
            expect(error).toBeInstanceOf(PersonalPairingIdentityChoiceError);
            expect(error).toMatchObject({ reason: "unsupported" });
            expect(choice()?.keepAvailable).toBe(false);
            await act(async () => {
                error = await sync?.choice
                    .keepDeviceLink(choiceId)
                    .catch((caught: unknown) => caught);
            });
            expect(error).toMatchObject({ reason: "unsupported" });
            expect(hcb.replace).toHaveBeenCalledTimes(1);
            await act(async () => {
                await sync?.choice.adoptAccountLink(choiceId);
            });
            expect(await storedLocal()).toBe(ACCOUNT);
        },
    );

    test("Choice — keep answered 429: rate-limited with retry_after_seconds; a retry after it succeeds with the same key", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        hcb.rateLimitedSeconds = 42;
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: LOCAL });
        await mount();
        await signIn("acc_a");
        await waitFor(() => expect(choice()).not.toBeNull());
        const choiceId = choice()!.id;
        let error: unknown;
        await act(async () => {
            error = await sync?.choice
                .keepDeviceLink(choiceId)
                .catch((caught: unknown) => caught);
        });
        expect(error).toMatchObject({
            reason: "rate-limited",
            retryAfterSeconds: 42,
        });
        expect(choice()?.id).toBe(choiceId);
        hcb.rateLimitedSeconds = null;
        let outcome: string | undefined;
        await act(async () => {
            outcome = await sync?.choice.keepDeviceLink(choiceId);
        });
        expect(outcome).toBe("kept");
        expect(hcb.replaceKeys[0]).toBe(hcb.replaceKeys[1]);
    });

    test("Choice published, local reset meanwhile → Keep does not replace, Choice closes, next sync re-evaluates", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: LOCAL });
        await mount();
        await signIn("acc_a");
        await waitFor(() => expect(choice()).not.toBeNull());
        const stale = choice()!.id;
        // Signed-in reset while the Choice waits (e.g. behind another
        // modal): roll server-side, commit and publish the rolled ID.
        hcb.accounts.set("acc_a", ROLLED);
        await act(async () => {
            await reconcileAndroidPersonalCompartmentId(ROLLED, () => true, {
                kind: "link",
                accountId: "acc_a",
            });
            queryClient.setQueryData(
                [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
                ROLLED,
            );
        });
        expect(choice()).toBeNull();
        await expect(sync!.choice.keepDeviceLink(stale)).rejects.toMatchObject({
            reason: "stale",
        });
        expect(hcb.replace).not.toHaveBeenCalled();
        expect(hcb.accounts.get("acc_a")).toBe(ROLLED);
        // The scope is idle again: the next foreground re-evaluates.
        await foreground();
        await waitFor(() =>
            expect(hcb.calls).toEqual(["reserve:acc_a", "reserve:acc_a"]),
        );
        expect(hcb.reserve).toHaveBeenLastCalledWith("acc_a", ROLLED);
        expect(choice()).toBeNull();
        expect(await storedLocal()).toBe(ROLLED);
    });

    test("Keep re-reads the stored local ID: a write not yet published still blocks replace and closes the Choice", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: LOCAL });
        await mount();
        await signIn("acc_a");
        await waitFor(() => expect(choice()).not.toBeNull());
        const open = choice()!.id;
        hcb.accounts.set("acc_a", ROLLED);
        await act(async () => {
            await reconcileAndroidPersonalCompartmentId(ROLLED, () => true, {
                kind: "link",
                accountId: "acc_a",
            });
        });
        expect(choice()?.id).toBe(open);
        let error: unknown;
        await act(async () => {
            error = await sync?.choice
                .keepDeviceLink(open)
                .catch((caught: unknown) => caught);
        });
        expect(error).toMatchObject({ reason: "stale" });
        expect(hcb.replace).not.toHaveBeenCalled();
        expect(choice()).toBeNull();
        // The next sync never asks about the revoked ID: the query cache still
        // lags (LOCAL), but the stored ID is re-read before any prompt.
        await foreground();
        await waitFor(() => expect(hcb.calls).toHaveLength(2));
        await settle();
        expect(choice()).toBeNull();
        expect(hcb.replace).not.toHaveBeenCalled();
    });

    test("a deferred Choice is dropped when the local ID changes; the next foreground re-syncs", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: LOCAL });
        await mount();
        await signIn("acc_a");
        await waitFor(() => expect(choice()).not.toBeNull());
        await act(async () => sync?.choice.decideLater(choice()!.id));
        await foreground();
        await settle();
        expect(hcb.calls).toEqual(["reserve:acc_a"]);
        hcb.accounts.set("acc_a", ROLLED);
        await act(async () => {
            await reconcileAndroidPersonalCompartmentId(ROLLED, () => true, {
                kind: "link",
                accountId: "acc_a",
            });
            queryClient.setQueryData(
                [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
                ROLLED,
            );
        });
        await foreground();
        await waitFor(() => expect(hcb.calls).toHaveLength(2));
        expect(hcb.reserve).toHaveBeenLastCalledWith("acc_a", ROLLED);
        expect(choice()).toBeNull();
    });

    test("account switch A→B→A follows the case table per account", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: null });
        await mount();
        // A holds an ID; local unused → adopt A's ID.
        await signIn("acc_a");
        await waitFor(async () => expect(await storedLocal()).toBe(ACCOUNT));
        // B is fresh → reserve keeps the device's (A's) ID; link moves to B.
        await signOut();
        await signIn("acc_b");
        await waitFor(async () =>
            expect((await loadPersonalPairingIdentity()).link).toEqual({
                accountId: "acc_b",
                linkedId: ACCOUNT,
            }),
        );
        expect(hcb.accounts.get("acc_b")).toBe(ACCOUNT);
        // Back to A: same ID → reserve succeeds, linked to A again.
        await signOut();
        await signIn("acc_a");
        await waitFor(async () =>
            expect((await loadPersonalPairingIdentity()).link).toEqual({
                accountId: "acc_a",
                linkedId: ACCOUNT,
            }),
        );
        expect(await storedLocal()).toBe(ACCOUNT);
        expect(choice()).toBeNull();
    });

    test("account switch A→B→A where B already holds an ID and the station ran A's ID: Choice for B (use B's link), then A adopts silently (B's ID never ran)", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        hcb.accounts.set("acc_b", OTHER);
        await storeLocal(ACCOUNT);
        await storeIdentity({
            link: { accountId: "acc_a", linkedId: ACCOUNT },
            usedId: ACCOUNT,
        });
        await mount();
        await signIn("acc_b");
        await waitFor(() =>
            expect(choice()).toMatchObject({
                accountId: "acc_b",
                accountCompartmentId: OTHER,
            }),
        );
        await act(async () => {
            const choiceId = choice()!.id;
            const adopted = await sync?.choice.adoptAccountLink(choiceId);
            // The Choice owner publishes it (ConduitActionsProvider).
            queryClient.setQueryData(
                [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
                adopted,
            );
            sync?.choice.complete(choiceId);
        });
        expect(await storedLocal()).toBe(OTHER);
        await signOut();
        await signIn("acc_a");
        // Link is B's now and OTHER never ran: unused → adopt A's ID silently.
        await waitFor(async () => expect(await storedLocal()).toBe(ACCOUNT));
        expect(choice()).toBeNull();
    });

    test("upgrade migration: an existing stored local ID counts as used (prompt), a fresh install's generated ID does not", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        // No identity record: first launch of this version.
        await mount();
        await signIn("acc_a");
        await waitFor(() => expect(choice()).not.toBeNull());
        expect(await loadPersonalPairingIdentity()).toEqual({
            link: null,
            usedId: LOCAL,
            pendingResetId: null,
        });
    });

    test("stale-account discard: an answer for a signed-out or switched account changes nothing", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: null });
        let release: () => void = () => {};
        hcb.beforeReserve = () =>
            new Promise<void>((resolve) => {
                release = resolve;
            });
        await mount();
        await signIn("acc_a");
        await waitFor(() => expect(hcb.calls).toEqual(["reserve:acc_a"]));
        await signIn("acc_b");
        await act(async () => release());
        await waitFor(async () =>
            expect((await loadPersonalPairingIdentity()).link).toEqual({
                accountId: "acc_b",
                linkedId: LOCAL,
            }),
        );
        // A's 409 (unused → adopt) was discarded; B (fresh) took the local ID.
        expect(await storedLocal()).toBe(LOCAL);
        // An open Choice closes when its account signs out.
        hcb.accounts.set("acc_c", ACCOUNT);
        await storeIdentity({ usedId: LOCAL });
        await signOut();
        await signIn("acc_c");
        await waitFor(() => expect(choice()).not.toBeNull());
        const stale = choice()!.id;
        await signOut();
        expect(choice()).toBeNull();
        await expect(sync!.choice.keepDeviceLink(stale)).rejects.toMatchObject({
            reason: "stale",
        });
        await expect(
            sync!.choice.adoptAccountLink(stale),
        ).rejects.toMatchObject({ reason: "stale" });
        expect(await storedLocal()).toBe(LOCAL);
    });

    test("any adopt clears a pending reset; another local write supersedes it", async () => {
        await storeLocal(LOCAL);
        await act(async () => {
            await reconcileAndroidPersonalCompartmentId(RESET, () => true, {
                kind: "signed-out-reset",
            });
        });
        expect((await loadPersonalPairingIdentity()).pendingResetId).toBe(
            RESET,
        );
        await act(async () => {
            await reconcileAndroidPersonalCompartmentId(OTHER, () => true);
        });
        expect((await loadPersonalPairingIdentity()).pendingResetId).toBe(null);
        await act(async () => {
            await reconcileAndroidPersonalCompartmentId(RESET, () => true, {
                kind: "signed-out-reset",
            });
            await reconcileAndroidPersonalCompartmentId(ACCOUNT, () => true, {
                kind: "link",
                accountId: "acc_a",
            });
        });
        expect(await loadPersonalPairingIdentity()).toEqual({
            link: { accountId: "acc_a", linkedId: ACCOUNT },
            usedId: LOCAL,
            pendingResetId: null,
        });
    });

    test("never fails or logs identities: errors are retried with payload-free diagnostics", async () => {
        hcb.accounts.set("acc_a", ACCOUNT);
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: null });
        hcb.reserve.mockRejectedValueOnce(
            new Error(`upstream echoed ${LOCAL} ${ACCOUNT}`),
        );
        const logged: unknown[] = [];
        const capture =
            (sink: unknown[]) =>
            (...args: unknown[]) => {
                sink.push(...args);
            };
        const spies = [
            jest.spyOn(console, "log").mockImplementation(capture(logged)),
            jest.spyOn(console, "warn").mockImplementation(capture(logged)),
            jest.spyOn(console, "error").mockImplementation(capture(logged)),
        ];
        jest.mocked(timedLog).mockImplementation(capture(logged));
        try {
            await mount();
            await signIn("acc_a");
            await waitFor(async () =>
                expect(await storedLocal()).toBe(ACCOUNT),
            );
            expect(delays).toEqual([1000]);
            expect(logged.length).toBeGreaterThan(0);
            const text = JSON.stringify(logged);
            for (const fixture of ALL_IDS) expect(text).not.toContain(fixture);
        } finally {
            spies.forEach((spy) => spy.mockRestore());
            jest.mocked(timedLog).mockReset();
        }
    });

    test("deprecated keypair-derived account ID is never adopted: replaces on HCB even without a prior link record, preserving reshareNotice", async () => {
        const keyPair = generateEd25519KeyPair();
        if (keyPair instanceof Error) throw keyPair;
        const encodedKeyPair = keyPairToBase64nopad(keyPair);
        if (encodedKeyPair instanceof Error) throw encodedKeyPair;
        const legacyId = base64nopad.encode(keyPair.publicKey);
        await SecureStore.setItemAsync(
            SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
            encodedKeyPair,
        );
        // Simulate pre-2.6 upgrade: legacy ID stored locally & on HCB, no identity record.
        await storeLocal(legacyId);
        hcb.accounts.set("acc_a", legacyId);

        await mount();
        await signIn("acc_a");
        await waitFor(() =>
            expect(hcb.calls).toEqual(["reserve:acc_a", "replace:acc_a"]),
        );
        const migratedId = await storedLocal();
        expect(migratedId).not.toBeNull();
        expect(migratedId).not.toBe(legacyId);
        expect(hcb.accounts.get("acc_a")).toBe(migratedId);
        expect(choice()).toBeNull();
        expect(await loadPersonalPairingIdentity()).toEqual({
            link: { accountId: "acc_a", linkedId: migratedId },
            usedId: legacyId,
            pendingResetId: null,
            reshareNotice: true,
        });
    });

    test("deprecated keypair-derived account ID falls back to roll when HCB lacks replace, preserving reshareNotice", async () => {
        const keyPair = generateEd25519KeyPair();
        if (keyPair instanceof Error) throw keyPair;
        const encodedKeyPair = keyPairToBase64nopad(keyPair);
        if (encodedKeyPair instanceof Error) throw encodedKeyPair;
        const legacyId = base64nopad.encode(keyPair.publicKey);
        await SecureStore.setItemAsync(
            SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
            encodedKeyPair,
        );
        await storeLocal(legacyId);
        hcb.accounts.set("acc_a", legacyId);
        hcb.replaceSupport = 404;

        await mount();
        await signIn("acc_a");
        await waitFor(async () => expect(await storedLocal()).toBe(ROLLED));
        expect(hcb.calls).toEqual([
            "reserve:acc_a",
            "replace:acc_a",
            "roll:acc_a",
        ]);
        expect(choice()).toBeNull();
        expect(await loadPersonalPairingIdentity()).toEqual({
            link: { accountId: "acc_a", linkedId: ROLLED },
            usedId: legacyId,
            pendingResetId: null,
            reshareNotice: true,
        });
    });

    test("decidePersonalPairingIdentity unit rows for deprecatedDefaultId", () => {
        const LEGACY = id("P");
        // Account holds this device's deprecated default -> always push-reset, even without a link.
        expect(
            decidePersonalPairingIdentity({
                accountId: "acc_a",
                localId: LOCAL,
                accountCompartmentId: LEGACY,
                identity: { link: null, usedId: LOCAL, pendingResetId: null },
                deprecatedDefaultId: LEGACY,
            }),
        ).toEqual({ action: "push-reset" });

        // Linked legacy device whose account moved off the legacy ID before upgrade:
        // an unused replacement adopts silently via the existing `unused` rule.
        expect(
            decidePersonalPairingIdentity({
                accountId: "acc_a",
                localId: RESET,
                accountCompartmentId: ACCOUNT,
                identity: {
                    link: { accountId: "acc_a", linkedId: LEGACY },
                    usedId: LEGACY,
                    pendingResetId: RESET,
                    reshareNotice: true,
                },
                deprecatedDefaultId: LEGACY,
            }),
        ).toEqual({ action: "adopt", reason: "unused" });

        // Once the replacement link has been used/shared, ask via Choice even if
        // reshareNotice is still set (never silently overwrite a used replacement).
        expect(
            decidePersonalPairingIdentity({
                accountId: "acc_a",
                localId: RESET,
                accountCompartmentId: ACCOUNT,
                identity: {
                    link: { accountId: "acc_a", linkedId: LEGACY },
                    usedId: RESET,
                    pendingResetId: RESET,
                    reshareNotice: true,
                },
                deprecatedDefaultId: LEGACY,
            }),
        ).toEqual({ action: "choose" });
    });

    test("stale cached legacy ID rotates before reserve (never sent to HCB) and publishes even if signed out mid-rotation", async () => {
        const keyPair = generateEd25519KeyPair();
        if (keyPair instanceof Error) throw keyPair;
        const encodedKeyPair = keyPairToBase64nopad(keyPair);
        if (encodedKeyPair instanceof Error) throw encodedKeyPair;
        const legacyId = base64nopad.encode(keyPair.publicKey);
        await SecureStore.setItemAsync(
            SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
            encodedKeyPair,
        );
        await storeLocal(legacyId);
        // Pre-seed query cache with the stale legacy ID.
        queryClient.setQueryData(
            [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
            legacyId,
        );

        await mount();
        await signIn("acc_a");
        await waitFor(() => expect(hcb.reserve).toHaveBeenCalledTimes(1));
        expect(hcb.reserve).not.toHaveBeenCalledWith("acc_a", legacyId);
        const migratedId = await storedLocal();
        expect(migratedId).not.toBeNull();
        expect(migratedId).not.toBe(legacyId);
        expect(hcb.accounts.get("acc_a")).toBe(migratedId);
        expect(
            queryClient.getQueryData([
                QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
            ]),
        ).toBe(migratedId);

        // Signing out while a stale-cache rotation is in flight still publishes the rotated ID.
        const secondKeyPair = generateEd25519KeyPair();
        if (secondKeyPair instanceof Error) throw secondKeyPair;
        const encodedSecond = keyPairToBase64nopad(secondKeyPair);
        if (encodedSecond instanceof Error) throw encodedSecond;
        const secondLegacyId = base64nopad.encode(secondKeyPair.publicKey);
        await signOut();
        await SecureStore.setItemAsync(
            SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
            encodedSecond,
        );
        await storeLocal(secondLegacyId);
        queryClient.setQueryData(
            [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
            secondLegacyId,
        );
        const write = jest
            .mocked(SecureStore.setItemAsync)
            .getMockImplementation();
        if (!write) throw new Error("Pairing test storage unavailable");
        let releaseWrite: () => void = () => {};
        const writeBlocked = new Promise<void>((resolve) => {
            releaseWrite = resolve;
        });
        let writeStarted = false;
        jest.mocked(SecureStore.setItemAsync).mockImplementation(
            async (key, value, options) => {
                if (
                    key === SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY &&
                    value !== secondLegacyId
                ) {
                    writeStarted = true;
                    await writeBlocked;
                }
                return write(key, value, options);
            },
        );
        try {
            await signIn("acc_b");
            await waitFor(() => expect(writeStarted).toBe(true));
            await signOut();
            await act(async () => releaseWrite());
            await waitFor(() =>
                expect(
                    queryClient.getQueryData([
                        QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
                    ]),
                ).not.toBe(secondLegacyId),
            );
            const finalStored = await storedLocal();
            expect(finalStored).not.toBe(secondLegacyId);
            expect(
                queryClient.getQueryData([
                    QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
                ]),
            ).toBe(finalStored);
        } finally {
            jest.mocked(SecureStore.setItemAsync).mockImplementation(write);
        }
    });

    test("Choice and roll fallback reject this device's legacy keypair-derived ID", async () => {
        const keyPair = generateEd25519KeyPair();
        if (keyPair instanceof Error) throw keyPair;
        const encodedKeyPair = keyPairToBase64nopad(keyPair);
        if (encodedKeyPair instanceof Error) throw encodedKeyPair;
        const legacyId = base64nopad.encode(keyPair.publicKey);
        await SecureStore.setItemAsync(
            SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
            encodedKeyPair,
        );
        await storeLocal(LOCAL);
        await storeIdentity({ usedId: LOCAL });
        hcb.accounts.set("acc_a", ACCOUNT);

        // Open Choice, then account switches to legacyId before Keep runs.
        await mount();
        await signIn("acc_a");
        await waitFor(() => expect(choice()).not.toBeNull());
        const choiceId = choice()!.id;
        hcb.accounts.set("acc_a", legacyId);
        let keepError: unknown;
        await act(async () => {
            keepError = await sync!.choice
                .keepDeviceLink(choiceId)
                .catch((caught: unknown) => caught);
        });
        expect(keepError).toMatchObject({ reason: "stale" });
        expect(choice()).toBeNull();
        expect(await storedLocal()).toBe(LOCAL);

        // Roll fallback returning legacyId is rejected and never persisted.
        await signOut();
        hcb.replaceSupport = 404;
        hcb.roll.mockResolvedValue({
            personalCompartmentId: legacyId,
            pollAfterSeconds: 5,
        });
        await signIn("acc_a");
        await waitFor(() => expect(hcb.roll).toHaveBeenCalled());
        await settle();
        expect(await storedLocal()).toBe(LOCAL);
    });

    test.each(["ios", "web"])(
        "%s keeps hosted-only pairing: no reserve, no Choice",
        async (os) => {
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: os,
            });
            hcb.accounts.set("acc_a", ACCOUNT);
            await mount();
            await signIn("acc_a");
            await settle();
            expect(hcb.reserve).not.toHaveBeenCalled();
            expect(choice()).toBeNull();
        },
    );
});
