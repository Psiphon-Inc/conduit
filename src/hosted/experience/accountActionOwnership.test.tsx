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
// Provider account actions (delete, purchase, restore) carry their owner
// (`HostedAccountOperation`: screen lifecycle, scope, account and logical
// session generation) to the last API/SDK call. Real providers and
// clients; faithful fake HCB, RevenueCat SDK and auth SDK; synthetic values.
//
// Matrix: each action × each barrier it can wait at (a shared token
// refresh, the store login) × each way its owner can end (the screen's
// owner ending: unmount, link/intent change or Cancel all end
// `isCurrent()`; and a sign-in round trip A→B→A, which keeps the account
// but not the logical session).
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    type HostedCommittedSignIn,
    type HostedExperienceContextValue,
    useHostedExperienceContext,
} from "@/src/hosted/experience/context";
import { HostedAccountChangedError } from "@/src/hosted/experience/hostedAccountOperation";
import { hostedQueryKeys } from "@/src/hosted/queryKeys";
import {
    SYNTHETIC_ACTIVE_CUSTOMER_INFO,
    SYNTHETIC_HCB_BASE_URL,
    SYNTHETIC_PLAN_PACKAGE,
    createDeferred,
    createHostedTestHarness,
} from "@/src/hosted/testing/hostedTestHarness";

jest.setTimeout(30_000);

const ACCOUNT_A = "acct_synthetic_owner_a";
const ACCOUNT_B = "acct_synthetic_owner_b";

let harness: ReturnType<typeof createHostedTestHarness>;
let renderer: ReactTestRenderer | null = null;

beforeEach(() => {
    harness = createHostedTestHarness();
});
afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = null;
    await harness.restore();
});

async function settle(ms = 20) {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
    });
}
async function until(check: () => boolean) {
    for (let attempt = 0; attempt < 150; attempt += 1) {
        if (check()) return;
        await settle();
    }
    throw new Error("Account action ownership condition never held");
}

/** Mounts the providers signed in as `accountId` (store login optional). */
async function mountSignedIn(
    accountId: string,
    { waitForStore = true }: { waitForStore?: boolean } = {},
) {
    harness.hcb.entitlements.set(accountId, { status: "inactive" });
    await harness.seedSignedIn(accountId);
    const { Providers } = harness;
    await act(async () => {
        renderer = create(<Providers>{null}</Providers>);
    });
    await until(() => harness.hosted().state.session?.accountId === accountId);
    if (waitForStore) {
        await until(() => harness.revenueCat.appUserId === accountId);
        await settle(50);
    }
}

async function signInAs(accountId: string) {
    harness.auth.nextAccountId = accountId;
    await act(async () => {
        await harness.hosted().signIn("google");
    });
    await until(() => harness.hosted().state.session?.accountId === accountId);
}

/** Replaces the session with an expired copy (same generation): the next lookup refreshes. */
async function expireAccessToken(accountId: string) {
    const expired = harness.hcb.issueSession(accountId, {
        accessExpiresInMs: 0,
    });
    await act(async () => {
        harness.queryClient.setQueryData(
            hostedQueryKeys.session(SYNTHETIC_HCB_BASE_URL),
            expired,
        );
    });
}

type Ending = "owner ended" | "A→B→A";

/** Ends the operation's ownership the given way. */
async function endOwnership(ending: Ending, owner: { alive: boolean }) {
    if (ending === "owner ended") {
        owner.alive = false;
        return;
    }
    await signInAs(ACCOUNT_B);
    await signInAs(ACCOUNT_A);
}

describe("delete × shared token refresh", () => {
    test.each<Ending>(["owner ended", "A→B→A"])(
        "%s while the refresh is held: no DELETE, no sign-out",
        async (ending) => {
            await mountSignedIn(ACCOUNT_A);
            const owner = { alive: true };
            const operation = harness.operation(
                "delete_account",
                () => owner.alive,
            );
            await expireAccessToken(ACCOUNT_A);
            const refreshing = harness.hcb.hold("POST /auth/refresh");
            let outcome: Promise<unknown> = Promise.resolve();
            await act(async () => {
                outcome = harness
                    .hosted()
                    .deleteAccount({ operation, stayOnPage: true })
                    .then((result) =>
                        result._tag === "ok" ? "deleted" : result.error,
                    );
            });
            await until(
                () => harness.hcb.requestsFor("POST /auth/refresh").length > 0,
            );
            const signOutsBefore = harness.auth.signOuts.length;
            await endOwnership(ending, owner);
            await act(async () => refreshing.resolve());
            const result = await outcome;
            expect(result).toBeInstanceOf(HostedAccountChangedError);
            expect(result).toMatchObject({ effectStarted: false });
            expect(harness.hcb.requestsFor("DELETE /v1/account")).toEqual([]);
            expect(harness.auth.signOuts.length).toBe(signOutsBefore);
            if (ending === "A→B→A") {
                expect(harness.hosted().state.session?.accountId).toBe(
                    ACCOUNT_A,
                );
            }
        },
    );

    test("unchanged owner: the refreshed token deletes A, then signs A out", async () => {
        await mountSignedIn(ACCOUNT_A);
        const operation = harness.operation("delete_account");
        await expireAccessToken(ACCOUNT_A);
        const refreshing = harness.hcb.hold("POST /auth/refresh");
        let deleting: ReturnType<HostedDelete> = Promise.resolve(NOT_RUN);
        await act(async () => {
            deleting = harness
                .hosted()
                .deleteAccount({ operation, stayOnPage: true });
        });
        await until(
            () => harness.hcb.requestsFor("POST /auth/refresh").length > 0,
        );
        await act(async () => refreshing.resolve());
        const settled: { result: Awaited<ReturnType<HostedDelete>> } = {
            result: NOT_RUN,
        };
        await act(async () => {
            settled.result = await deleting;
        });
        const { result } = settled;
        // A same-account token refresh is not a new logical session.
        expect(harness.hcb.deletedAccounts).toEqual([ACCOUNT_A]);
        expect(harness.auth.signOuts).toEqual([{ stayOnPage: true }]);
        // The owner's own deletion: the proof its page may report.
        expect(result._tag).toBe("ok");
        if (result._tag === "ok") {
            expect(result.value.operation).toBe(operation);
            expect(result.value.isFeedbackOwned()).toBe(true);
            await signInAs(ACCOUNT_B);
            expect(result.value.isFeedbackOwned()).toBe(false);
        }
    });
});

type HostedDelete = ReturnType<typeof harness.hosted>["deleteAccount"];
const NOT_RUN = {
    _tag: "err",
    error: new HostedAccountChangedError("delete_account"),
} as const;

describe("delete × a newer session while DELETE is in flight", () => {
    test.each(["B signs in", "A signs in again"] as const)(
        "%s: A is deleted (it can't be undone) but reported to nobody; the new session is untouched",
        async (change) => {
            await mountSignedIn(ACCOUNT_A);
            const operation = harness.operation("delete_account");
            const deletion = harness.hcb.hold("DELETE /v1/account");
            let deleting: ReturnType<HostedDelete> = Promise.resolve(NOT_RUN);
            await act(async () => {
                deleting = harness
                    .hosted()
                    .deleteAccount({ operation, stayOnPage: true });
            });
            await until(
                () => harness.hcb.requestsFor("DELETE /v1/account").length > 0,
            );
            const next = change === "B signs in" ? ACCOUNT_B : ACCOUNT_A;
            await signInAs(next);
            const ownerAfter = harness.hosted().currentSessionOwner();
            const signOutsBefore = harness.auth.signOuts.length;
            await act(async () => deletion.resolve());
            const settled: { result: Awaited<ReturnType<HostedDelete>> } = {
                result: NOT_RUN,
            };
            await act(async () => {
                settled.result = await deleting;
            });
            const { result } = settled;
            expect(harness.hcb.deletedAccounts).toEqual([ACCOUNT_A]);
            expect(result).toMatchObject({
                _tag: "err",
                error: {
                    _tag: "HostedAccountChangedError",
                    effectStarted: true,
                },
            });
            expect(harness.hosted().currentSessionOwner()).toEqual(ownerAfter);
            expect(harness.auth.signOuts.length).toBe(signOutsBefore);
            expect(harness.revenueCat.appUserId).toBe(next);
        },
    );
});

type StoreAction = "purchase" | "restore";

function runStoreAction(
    action: StoreAction,
    operation: ReturnType<typeof harness.operation>,
): Promise<unknown> {
    const hosted = harness.hosted();
    const run =
        action === "purchase"
            ? hosted.purchasePackage(SYNTHETIC_PLAN_PACKAGE, { operation })
            : hosted.restorePurchases({ operation });
    return run.then(
        () => "done",
        (error: unknown) => error,
    );
}

const storeEffects = (action: StoreAction) =>
    action === "purchase"
        ? harness.revenueCat.purchases.map((purchase) => purchase.appUserId)
        : harness.revenueCat.restores;

describe("purchase/restore × store login barrier", () => {
    test.each<[StoreAction, Ending]>([
        ["purchase", "owner ended"],
        ["purchase", "A→B→A"],
        ["restore", "owner ended"],
        ["restore", "A→B→A"],
    ])(
        "%s, %s while the store login is held: the SDK is never called",
        async (action, ending) => {
            const login = harness.revenueCat.holdNext("logIn");
            await mountSignedIn(ACCOUNT_A, { waitForStore: false });
            await until(() => harness.revenueCat.logIns.length > 0);
            const owner = { alive: true };
            const operation = harness.operation(
                action === "purchase" ? "purchase" : "restore_purchases",
                () => owner.alive,
            );
            let outcome: Promise<unknown> = Promise.resolve();
            await act(async () => {
                outcome = runStoreAction(action, operation);
            });
            if (ending === "A→B→A") {
                // The new logins queue behind A's held login.
                harness.auth.nextAccountId = ACCOUNT_B;
                let roundTrip: Promise<void> = Promise.resolve();
                await act(async () => {
                    roundTrip = harness
                        .hosted()
                        .signIn("google")
                        .then(async () => {
                            harness.auth.nextAccountId = ACCOUNT_A;
                            await harness.hosted().signIn("google");
                        });
                });
                await until(
                    () =>
                        harness.hosted().state.session?.accountId === ACCOUNT_B,
                );
                await act(async () => login.resolve());
                await act(async () => roundTrip);
            } else {
                await endOwnership(ending, owner);
                await act(async () => login.resolve());
            }
            const result = await outcome;
            await settle(100);
            expect(result).toBeInstanceOf(HostedAccountChangedError);
            expect(result).toMatchObject({ effectStarted: false });
            expect(storeEffects(action)).toEqual([]);
        },
    );

    test.each<StoreAction>(["purchase", "restore"])(
        "%s for the current owner waits for the store login, then runs for A",
        async (action) => {
            const login = harness.revenueCat.holdNext("logIn");
            await mountSignedIn(ACCOUNT_A, { waitForStore: false });
            await until(() => harness.revenueCat.logIns.length > 0);
            const operation = harness.operation(
                action === "purchase" ? "purchase" : "restore_purchases",
            );
            let outcome: Promise<unknown> = Promise.resolve();
            await act(async () => {
                outcome = runStoreAction(action, operation);
            });
            await settle(50);
            expect(storeEffects(action)).toEqual([]);
            // Activation is observed at once (no 25 s polling window).
            harness.hcb.entitlements.set(ACCOUNT_A, { status: "active" });
            await act(async () => login.resolve());
            await act(async () => {
                await outcome;
            });
            expect(storeEffects(action)).toEqual([ACCOUNT_A]);
        },
    );
});

describe("purchase/restore × token refresh after the store effect", () => {
    test.each<[StoreAction, Ending]>([
        ["purchase", "owner ended"],
        ["purchase", "A→B→A"],
        ["restore", "owner ended"],
        ["restore", "A→B→A"],
    ])(
        "%s, %s during the refresh: reported as started for A, never applied to the new owner",
        async (action, ending) => {
            await mountSignedIn(ACCOUNT_A);
            harness.revenueCat.restoredCustomerInfo =
                SYNTHETIC_ACTIVE_CUSTOMER_INFO;
            const owner = { alive: true };
            const operation = harness.operation(
                action === "purchase" ? "purchase" : "restore_purchases",
                () => owner.alive,
            );
            await expireAccessToken(ACCOUNT_A);
            const refreshing = harness.hcb.hold("POST /auth/refresh");
            let outcome: Promise<unknown> = Promise.resolve();
            await act(async () => {
                outcome = runStoreAction(action, operation);
            });
            await until(
                () => harness.hcb.requestsFor("POST /auth/refresh").length > 0,
            );
            // The store effect already ran for A: it cannot be undone.
            expect(storeEffects(action)).toEqual([ACCOUNT_A]);
            if (ending === "owner ended") {
                await endOwnership(ending, owner);
                await act(async () => refreshing.resolve());
            } else {
                await act(async () => refreshing.resolve());
                await endOwnership(ending, owner);
            }
            const result = await outcome;
            await settle(100);
            expect(result).toBeInstanceOf(HostedAccountChangedError);
            expect(result).toMatchObject({ effectStarted: true });
            expect(storeEffects(action)).toEqual([ACCOUNT_A]);
        },
    );
});

describe("sign-out × a newer sign-in", () => {
    test("a slow auth SDK sign-out of A never signs out B, who signed in meanwhile", async () => {
        await mountSignedIn(ACCOUNT_A);
        const sdkSignOut = createDeferred<void>();
        const realSignOut = harness.auth.signOut.bind(harness.auth);
        harness.auth.signOut = async (options) => {
            await sdkSignOut.promise;
            await realSignOut(options);
        };
        let signingOut: Promise<void> = Promise.resolve();
        await act(async () => {
            signingOut = harness.hosted().signOut({ stayOnPage: true });
        });
        harness.auth.signOut = realSignOut;
        await signInAs(ACCOUNT_B);
        await act(async () => sdkSignOut.resolve());
        await act(async () => signingOut);
        expect(harness.hosted().state.session?.accountId).toBe(ACCOUNT_B);
    });
});

// Sign-out is owned by the logical session it ends through its last
// memory, cache and storage effect. Barriers sit at the real storage ports
// (session client, provider hint storage) and the auth SDK.
describe("sign-out cleanup × a newer sign-in at each storage barrier", () => {
    const conduitsOf = (accountId: string) =>
        harness.queryClient.getQueryData(
            hostedQueryKeys.conduits(SYNTHETIC_HCB_BASE_URL, accountId),
        );

    /** B (or A again) is fully in place: memory, storage, caches, store. */
    async function expectSignedInEverywhere(accountId: string) {
        await settle(100);
        expect(harness.hosted().state.session?.accountId).toBe(accountId);
        expect((await harness.storedSession())?.accountId).toBe(accountId);
        expect(await harness.storedAuthProviderHint()).toBe("google");
        expect(conduitsOf(accountId)).toBeTruthy();
        expect(harness.revenueCat.appUserId).toBe(accountId);
    }

    function signOutA(): { done: Promise<unknown> } {
        const handle = { done: Promise.resolve() as Promise<unknown> };
        handle.done = harness
            .hosted()
            .signOut({ stayOnPage: true })
            .then(
                () => "signed_out",
                (error: unknown) => error,
            );
        return handle;
    }

    test.each([
        ["B signs in", ACCOUNT_B],
        ["A signs in again", ACCOUNT_A],
    ] as const)(
        "%s while A's provider hint delete is held: the new session keeps memory, storage, caches and store",
        async (_label, next) => {
            await mountSignedIn(ACCOUNT_A);
            const before = harness.hosted().currentSessionOwner();
            const hintDelete = harness.storage.holdNext("hint.clear");
            let signingOut = { done: Promise.resolve() as Promise<unknown> };
            await act(async () => {
                signingOut = signOutA();
            });
            await until(() => harness.storage.sent.includes("hint.clear"));
            expect(harness.hosted().currentSessionOwner()).toBeNull();
            await signInAs(next);
            const after = harness.hosted().currentSessionOwner();
            expect(after).not.toEqual(before);
            await act(async () => hintDelete.resolve());
            await act(async () => {
                await signingOut.done;
            });
            await expectSignedInEverywhere(next);
            expect(harness.hosted().currentSessionOwner()).toEqual(after);
        },
    );

    test.each([
        ["B signs in", ACCOUNT_B],
        ["A signs in again", ACCOUNT_A],
    ] as const)(
        "%s while A's stored session delete is held (sent): it finishes first, then the new session is stored",
        async (_label, next) => {
            await mountSignedIn(ACCOUNT_A);
            const sessionDelete = harness.storage.holdNext("session.clear");
            let signingOut = { done: Promise.resolve() as Promise<unknown> };
            await act(async () => {
                signingOut = signOutA();
            });
            await until(() => harness.storage.sent.includes("session.clear"));
            harness.auth.nextAccountId = next;
            let signingIn: Promise<HostedCommittedSignIn | void> =
                Promise.resolve();
            await act(async () => {
                signingIn = harness.hosted().signIn("google");
            });
            // Memory commits at once; its write waits for A's delete.
            await until(
                () => harness.hosted().state.session?.accountId === next,
            );
            const after = harness.hosted().currentSessionOwner();
            await act(async () => sessionDelete.resolve());
            await act(async () => {
                await signingIn;
                await signingOut.done;
            });
            await expectSignedInEverywhere(next);
            expect(harness.hosted().currentSessionOwner()).toEqual(after);
            // In decision order: A's delete, then the new session's writes.
            const sent = harness.storage.sent;
            const deleteAt = sent.indexOf("session.clear");
            expect(sent.lastIndexOf("session.clear")).toBe(deleteAt);
            expect(sent.slice(deleteAt + 1)).toContain("session.persist");
        },
    );

    test("A's hint delete queued behind a held write is never sent once B committed", async () => {
        // Signed out first; A's own sign-in hint write is held.
        await act(async () => {
            renderer = create(<harness.Providers>{null}</harness.Providers>);
        });
        await settle(50);
        const heldHint = harness.storage.holdNext("hint.persist");
        await signInAs(ACCOUNT_A);
        let signingOut = { done: Promise.resolve() as Promise<unknown> };
        await act(async () => {
            signingOut = signOutA();
        });
        await act(async () => {
            await signingOut.done;
        });
        expect(harness.hosted().currentSessionOwner()).toBeNull();
        await signInAs(ACCOUNT_B);
        await act(async () => heldHint.resolve());
        await expectSignedInEverywhere(ACCOUNT_B);
        expect(harness.storage.sent).not.toContain("hint.clear");
    });

    test("a slow auth SDK sign-out: B commits meanwhile; nothing of A's cleanup runs", async () => {
        await mountSignedIn(ACCOUNT_A);
        const sdkSignOut = createDeferred<void>();
        const realSignOut = harness.auth.signOut.bind(harness.auth);
        harness.auth.signOut = async (options) => {
            await sdkSignOut.promise;
            await realSignOut(options);
        };
        let signingOut = { done: Promise.resolve() as Promise<unknown> };
        await act(async () => {
            signingOut = signOutA();
        });
        harness.auth.signOut = realSignOut;
        await signInAs(ACCOUNT_B);
        const sentBefore = [...harness.storage.sent];
        await act(async () => sdkSignOut.resolve());
        await act(async () => {
            await signingOut.done;
        });
        await expectSignedInEverywhere(ACCOUNT_B);
        expect(harness.storage.sent.slice(0, sentBefore.length)).toEqual(
            sentBefore,
        );
        expect(harness.storage.sent.slice(sentBefore.length)).not.toContain(
            "session.clear",
        );
        expect(harness.storage.sent.slice(sentBefore.length)).not.toContain(
            "hint.clear",
        );
    });

    test("a held delete that then fails after B committed: no failure for A's sign-out, B stays stored", async () => {
        await mountSignedIn(ACCOUNT_A);
        const sessionDelete = harness.storage.holdNext("session.clear");
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );
        let signingOut = { done: Promise.resolve() as Promise<unknown> };
        await act(async () => {
            signingOut = signOutA();
        });
        await until(() => harness.storage.sent.includes("session.clear"));
        harness.auth.nextAccountId = ACCOUNT_B;
        let signingIn: Promise<HostedCommittedSignIn | void> =
            Promise.resolve();
        await act(async () => {
            signingIn = harness.hosted().signIn("google");
        });
        await until(
            () => harness.hosted().state.session?.accountId === ACCOUNT_B,
        );
        let outcome: unknown;
        await act(async () => sessionDelete.resolve());
        await act(async () => {
            await signingIn;
            outcome = await signingOut.done;
        });
        expect(outcome).toBe("signed_out");
        await expectSignedInEverywhere(ACCOUNT_B);
    });
});

// Every completion of a sent DELETE, success or failure, passes the
// captured owner first; the success proof also needs the operation's page
// and intent to be live when it is published.
describe("delete completions belong to their owner", () => {
    async function deleteHeld(operation: ReturnType<typeof harness.operation>) {
        const held = harness.hcb.hold("DELETE /v1/account");
        let deleting: ReturnType<HostedDelete> = Promise.resolve(NOT_RUN);
        await act(async () => {
            deleting = harness
                .hosted()
                .deleteAccount({ operation, stayOnPage: true });
        });
        await until(
            () => harness.hcb.requestsFor("DELETE /v1/account").length > 0,
        );
        return {
            release: async () => {
                await act(async () => held.resolve());
                const settled = { result: NOT_RUN as Awaited<typeof deleting> };
                await act(async () => {
                    settled.result = await deleting;
                });
                return settled.result;
            },
        };
    }
    const failWith500 = () =>
        harness.hcb.respond("DELETE /v1/account", () => ({
            status: 500,
            body: {
                error: { code: "synthetic_failure", message: "Synthetic" },
            },
        }));

    test("HTTP 500 for the same owner: a retryable failure without the response; Retry deletes A", async () => {
        await mountSignedIn(ACCOUNT_A);
        const operation = harness.operation("delete_account");
        failWith500();
        const pending = await deleteHeld(operation);
        const result = await pending.release();
        expect(result).toEqual({
            _tag: "err",
            error: expect.objectContaining({
                _tag: "HostedAccountDeleteFailedError",
                reason: "http",
                status: 500,
            }),
        });
        expect(harness.auth.signOuts).toEqual([]);
        expect(harness.hosted().currentSessionOwner()?.accountId).toBe(
            ACCOUNT_A,
        );
        // Retry: the same captured operation, still current.
        harness.hcb.respond("DELETE /v1/account", () => null);
        let retried: Awaited<ReturnType<HostedDelete>> = NOT_RUN;
        await act(async () => {
            retried = await harness
                .hosted()
                .deleteAccount({ operation, stayOnPage: true });
        });
        expect(retried._tag).toBe("ok");
        expect(harness.hcb.deletedAccounts).toEqual([ACCOUNT_A]);
    });

    test.each([
        ["B signs in", "http"],
        ["A signs in again", "http"],
        ["the owner ends", "http"],
        ["B signs in", "network"],
        ["the owner ends", "network"],
    ] as const)(
        "%s, then the DELETE fails (%s): started for A, reported to nobody, the new session untouched",
        async (change, failure) => {
            await mountSignedIn(ACCOUNT_A);
            const owner = { alive: true };
            const operation = harness.operation(
                "delete_account",
                () => owner.alive,
            );
            if (failure === "http") failWith500();
            else harness.hcb.failNetworkNext("DELETE /v1/account");
            const pending = await deleteHeld(operation);
            if (change === "the owner ends") owner.alive = false;
            else
                await signInAs(change === "B signs in" ? ACCOUNT_B : ACCOUNT_A);
            const ownerAfter = harness.hosted().currentSessionOwner();
            const result = await pending.release();
            expect(result).toMatchObject({
                _tag: "err",
                error: {
                    _tag: "HostedAccountChangedError",
                    effectStarted: true,
                },
            });
            expect(harness.hosted().currentSessionOwner()).toEqual(ownerAfter);
            expect(harness.auth.signOuts).toEqual([]);
        },
    );

    test("the stored session can't be deleted after A was deleted: still the owner's completed deletion", async () => {
        await mountSignedIn(ACCOUNT_A);
        const operation = harness.operation("delete_account");
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );
        const pending = await deleteHeld(operation);
        const result = await pending.release();
        expect(harness.hcb.deletedAccounts).toEqual([ACCOUNT_A]);
        expect(result._tag).toBe("ok");
        expect(harness.hosted().currentSessionOwner()).toBeNull();
        // Its own cleanup is offered; retrying it never repeats the DELETE.
        await until(() => harness.hosted().signOutCleanup !== null);
        let outcome: unknown;
        await act(async () => {
            outcome = await harness.hosted().signOutCleanup!.retry();
        });
        expect(outcome).toBe("cleared");
        expect(await harness.storedSession()).toBeNull();
        expect(harness.hcb.requestsFor("DELETE /v1/account")).toHaveLength(1);
        expect(harness.auth.signOuts).toHaveLength(1);
    });

    test("the page or intent ends while A is signed out after the DELETE: no proof", async () => {
        await mountSignedIn(ACCOUNT_A);
        const owner = { alive: true };
        const operation = harness.operation(
            "delete_account",
            () => owner.alive,
        );
        const sdkSignOut = createDeferred<void>();
        const realSignOut = harness.auth.signOut.bind(harness.auth);
        harness.auth.signOut = async (options) => {
            await sdkSignOut.promise;
            await realSignOut(options);
        };
        let deleting: ReturnType<HostedDelete> = Promise.resolve(NOT_RUN);
        await act(async () => {
            deleting = harness
                .hosted()
                .deleteAccount({ operation, stayOnPage: true });
        });
        await until(() => harness.hcb.deletedAccounts.length > 0);
        owner.alive = false;
        await act(async () => sdkSignOut.resolve());
        const settled = { result: NOT_RUN as Awaited<typeof deleting> };
        await act(async () => {
            settled.result = await deleting;
        });
        expect(settled.result).toMatchObject({
            _tag: "err",
            error: { _tag: "HostedAccountChangedError", effectStarted: true },
        });
        // A is still signed out: its account is gone either way.
        expect(harness.hosted().currentSessionOwner()).toBeNull();
        expect(harness.auth.signOuts).toEqual([{ stayOnPage: true }]);
    });

    test("the proof is owned while its page lives and nobody signed in", async () => {
        await mountSignedIn(ACCOUNT_A);
        const owner = { alive: true };
        const operation = harness.operation(
            "delete_account",
            () => owner.alive,
        );
        const pending = await deleteHeld(operation);
        const result = await pending.release();
        expect(result._tag).toBe("ok");
        if (result._tag !== "ok") return;
        expect(result.value.isFeedbackOwned()).toBe(true);
        owner.alive = false;
        expect(result.value.isFeedbackOwned()).toBe(false);
    });
});

// A sign-out whose stored session could not be deleted: signed out here,
// the saved sign-in may come back, and the provider offers a cleanup bound
// to that signed-out generation only.
describe("sign-out cleanup after a failed stored-session delete", () => {
    const cleanup = () => harness.hosted().signOutCleanup;
    const failClear = () =>
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );

    async function signOutWithFailedClear() {
        await mountSignedIn(ACCOUNT_A);
        failClear();
        await act(async () => {
            await harness.hosted().signOut({ stayOnPage: true });
        });
        await until(() => cleanup() !== null);
        expect(harness.hosted().currentSessionOwner()).toBeNull();
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_A);
    }

    /** Remounts the providers on fresh query state: what a reload reads. */
    async function reload() {
        await act(async () => renderer?.unmount());
        harness.queryClient.clear();
        await act(async () => {
            renderer = create(<harness.Providers>{null}</harness.Providers>);
        });
        await settle(100);
    }

    test("signed out without a rejection; the saved session would return on reload", async () => {
        await signOutWithFailedClear();
        expect(cleanup()).toMatchObject({ pending: false });
        await reload();
        expect(harness.hosted().currentSessionOwner()?.accountId).toBe(
            ACCOUNT_A,
        );
    });

    test("Try again deletes it with no auth SDK call; reload restores nothing", async () => {
        await signOutWithFailedClear();
        const signOuts = harness.auth.signOuts.length;
        let outcome: unknown;
        await act(async () => {
            outcome = await cleanup()!.retry();
        });
        expect(outcome).toBe("cleared");
        expect(cleanup()).toBeNull();
        expect(harness.auth.signOuts).toHaveLength(signOuts);
        expect(await harness.storedSession()).toBeNull();
        await reload();
        expect(harness.hosted().currentSessionOwner()).toBeNull();
    });

    test("a repeated failure keeps the cleanup offered", async () => {
        await signOutWithFailedClear();
        failClear();
        let outcome: unknown;
        await act(async () => {
            outcome = await cleanup()!.retry();
        });
        expect(outcome).toBe("failed");
        expect(cleanup()).toMatchObject({ pending: false });
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_A);
    });

    test("a second press while it runs joins it: one delete", async () => {
        await signOutWithFailedClear();
        const held = harness.storage.holdNext("session.clear");
        const sentBefore = harness.storage.sent.length;
        let first: Promise<unknown> = Promise.resolve();
        let second: Promise<unknown> = Promise.resolve();
        await act(async () => {
            first = cleanup()!.retry();
        });
        expect(cleanup()).toMatchObject({ pending: true });
        await act(async () => {
            second = cleanup()!.retry();
        });
        await act(async () => held.resolve());
        await act(async () => {
            await Promise.all([first, second]);
        });
        expect(harness.storage.sent.slice(sentBefore)).toEqual([
            "session.clear",
        ]);
        expect(cleanup()).toBeNull();
    });

    test.each([
        ["B signs in", ACCOUNT_B],
        ["A signs in again", ACCOUNT_A],
    ] as const)(
        "%s while the retry is held: the cleanup retires and the new session keeps memory, storage, caches, hint and store",
        async (_label, next) => {
            await signOutWithFailedClear();
            const held = harness.storage.holdNext("session.clear");
            let retrying: Promise<unknown> = Promise.resolve();
            await act(async () => {
                retrying = cleanup()!.retry();
            });
            await until(() =>
                harness.storage.sent.slice(-1).includes("session.clear"),
            );
            // Memory commits at once; its write waits for the held delete.
            harness.auth.nextAccountId = next;
            let signingIn: Promise<HostedCommittedSignIn | void> =
                Promise.resolve();
            await act(async () => {
                signingIn = harness.hosted().signIn("google");
            });
            await until(
                () =>
                    harness.hosted().currentSessionOwner()?.accountId ===
                        next && cleanup() === null,
            );
            const after = harness.hosted().currentSessionOwner();
            await act(async () => held.resolve());
            await act(async () => {
                await retrying;
                await signingIn;
            });
            await settle(100);
            expect(cleanup()).toBeNull();
            expect(harness.hosted().currentSessionOwner()).toEqual(after);
            expect((await harness.storedSession())?.accountId).toBe(next);
            expect(await harness.storedAuthProviderHint()).toBe("google");
            expect(
                harness.queryClient.getQueryData(
                    hostedQueryKeys.conduits(SYNTHETIC_HCB_BASE_URL, next),
                ),
            ).toBeTruthy();
            expect(harness.revenueCat.appUserId).toBe(next);
        },
    );

    test.each([
        ["B signs in", ACCOUNT_B],
        ["A signs in again", ACCOUNT_A],
    ] as const)(
        "%s before Try again: the old handler sends nothing and the new session is untouched",
        async (_label, next) => {
            await signOutWithFailedClear();
            const stale = cleanup()!;
            await signInAs(next);
            await settle(50);
            const after = harness.hosted().currentSessionOwner();
            const sentBefore = harness.storage.sent.length;
            let outcome: unknown;
            await act(async () => {
                outcome = await stale.retry();
            });
            expect(outcome).toBe("superseded");
            expect(harness.storage.sent.slice(sentBefore)).toEqual([]);
            expect(harness.hosted().currentSessionOwner()).toEqual(after);
            expect((await harness.storedSession())?.accountId).toBe(next);
            expect(cleanup()).toBeNull();
        },
    );

    test("a later successful sign-out retires the earlier cleanup", async () => {
        await signOutWithFailedClear();
        await signInAs(ACCOUNT_B);
        await act(async () => {
            await harness.hosted().signOut();
        });
        await settle(50);
        expect(cleanup()).toBeNull();
        expect(await harness.storedSession()).toBeNull();
    });
});

// The cleanup is owned by the session store (QueryClient and base URL),
// not by a provider: every provider mounted on it, now or later, sees the
// same record and joins the same retry. Separate provider instances.
describe("sign-out cleanup outlives and is shared by providers", () => {
    const providers = new Map<string, HostedExperienceContextValue>();
    function Probe({ name }: { readonly name: string }) {
        providers.set(name, useHostedExperienceContext());
        return null;
    }
    const of = (name: string) => providers.get(name)!;
    let mounts: Map<string, ReactTestRenderer>;
    beforeEach(() => {
        providers.clear();
        mounts = new Map();
    });
    afterEach(async () => {
        for (const mounted of mounts.values()) {
            await act(async () => mounted.unmount());
        }
    });
    async function mountProvider(name: string) {
        await act(async () => {
            mounts.set(
                name,
                create(
                    <harness.Providers>
                        <Probe name={name} />
                    </harness.Providers>,
                ),
            );
        });
        await settle(50);
    }
    async function unmountProvider(name: string) {
        await act(async () => mounts.get(name)!.unmount());
        mounts.delete(name);
        providers.delete(name);
    }
    const failClear = () =>
        harness.storage.failNext(
            "session.clear",
            new Error("Synthetic storage failure"),
        );
    const deletes = () =>
        harness.storage.sent.filter((write) => write === "session.clear")
            .length;

    async function signedInAOn(name: string) {
        harness.hcb.entitlements.set(ACCOUNT_A, { status: "inactive" });
        await harness.seedSignedIn(ACCOUNT_A);
        await mountProvider(name);
        await until(
            () => of(name).currentSessionOwner()?.accountId === ACCOUNT_A,
        );
    }

    test("two mounted providers see one cleanup; presses on both send one delete; both clear", async () => {
        await signedInAOn("one");
        await mountProvider("two");
        failClear();
        await act(async () => {
            await of("one").signOut({ stayOnPage: true });
        });
        await until(
            () =>
                of("one").signOutCleanup !== null &&
                of("two").signOutCleanup !== null,
        );
        expect(of("two").signOutCleanup!.generation).toBe(
            of("one").signOutCleanup!.generation,
        );
        expect(harness.auth.signOuts).toHaveLength(1);
        const before = deletes();
        const held = harness.storage.holdNext("session.clear");
        let first: Promise<unknown> = Promise.resolve();
        let second: Promise<unknown> = Promise.resolve();
        await act(async () => {
            first = of("one").signOutCleanup!.retry();
            second = of("two").signOutCleanup!.retry();
        });
        expect(second).toBe(first);
        await until(
            () =>
                of("one").signOutCleanup?.pending === true &&
                of("two").signOutCleanup?.pending === true,
        );
        await act(async () => held.resolve());
        await act(async () => {
            await first;
        });
        expect(deletes()).toBe(before + 1);
        await until(
            () =>
                of("one").signOutCleanup === null &&
                of("two").signOutCleanup === null,
        );
        expect(await harness.storedSession()).toBeNull();
        expect(harness.auth.signOuts).toHaveLength(1);
    });

    test("the initial delete fails after its provider unmounted: a later provider offers the cleanup", async () => {
        await signedInAOn("origin");
        const held = harness.storage.holdNext("session.clear");
        failClear();
        let signingOut: Promise<void> = Promise.resolve();
        await act(async () => {
            signingOut = of("origin").signOut({ stayOnPage: true });
        });
        await until(() => harness.storage.sent.includes("session.clear"));
        await unmountProvider("origin");
        await act(async () => held.resolve());
        await act(async () => {
            await signingOut;
        });
        await mountProvider("later");
        await until(() => of("later").signOutCleanup !== null);
        expect(of("later").currentSessionOwner()).toBeNull();
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_A);
    });

    test.each(["cleared", "failed"] as const)(
        "a held retry survives a remount; the new provider joins it and shows its outcome (%s)",
        async (outcome) => {
            await signedInAOn("origin");
            failClear();
            await act(async () => {
                await of("origin").signOut({ stayOnPage: true });
            });
            await until(() => of("origin").signOutCleanup !== null);
            const held = harness.storage.holdNext("session.clear");
            if (outcome === "failed") failClear();
            const before = deletes();
            let retrying: Promise<unknown> = Promise.resolve();
            await act(async () => {
                retrying = of("origin").signOutCleanup!.retry();
            });
            await unmountProvider("origin");
            await mountProvider("later");
            expect(of("later").signOutCleanup).toMatchObject({ pending: true });
            let joined: Promise<unknown> = Promise.resolve();
            await act(async () => {
                joined = of("later").signOutCleanup!.retry();
            });
            expect(joined).toBe(retrying);
            await act(async () => held.resolve());
            await act(async () => {
                await joined;
            });
            await settle(50);
            expect(deletes()).toBe(before + 1);
            if (outcome === "cleared") {
                expect(of("later").signOutCleanup).toBeNull();
                expect(await harness.storedSession()).toBeNull();
            } else {
                expect(of("later").signOutCleanup).toMatchObject({
                    pending: false,
                });
                expect((await harness.storedSession())?.accountId).toBe(
                    ACCOUNT_A,
                );
            }
        },
    );

    test.each([
        ["B signs in", ACCOUNT_B],
        ["A signs in again", ACCOUNT_A],
    ] as const)(
        "%s while the origin's failing delete is in flight, after the origin unmounted: no warning for the new session",
        async (_label, next) => {
            await signedInAOn("origin");
            await mountProvider("other");
            const held = harness.storage.holdNext("session.clear");
            failClear();
            let signingOut: Promise<void> = Promise.resolve();
            await act(async () => {
                signingOut = of("origin").signOut({ stayOnPage: true });
            });
            await until(() => harness.storage.sent.includes("session.clear"));
            await unmountProvider("origin");
            harness.auth.nextAccountId = next;
            let signingIn: Promise<HostedCommittedSignIn | void> =
                Promise.resolve();
            await act(async () => {
                signingIn = of("other").signIn("google");
            });
            await until(
                () => of("other").currentSessionOwner()?.accountId === next,
            );
            const after = of("other").currentSessionOwner();
            await act(async () => held.resolve());
            await act(async () => {
                await signingOut;
                await signingIn;
            });
            await settle(100);
            expect(of("other").signOutCleanup).toBeNull();
            expect(of("other").currentSessionOwner()).toEqual(after);
            expect((await harness.storedSession())?.accountId).toBe(next);
            expect(await harness.storedAuthProviderHint()).toBe("google");
            expect(
                harness.queryClient.getQueryData(
                    hostedQueryKeys.conduits(SYNTHETIC_HCB_BASE_URL, next),
                ),
            ).toBeTruthy();
            expect(harness.revenueCat.appUserId).toBe(next);
        },
    );

    test("B signs in: an old handler from an unmounted provider sends nothing", async () => {
        await signedInAOn("origin");
        failClear();
        await act(async () => {
            await of("origin").signOut({ stayOnPage: true });
        });
        await until(() => of("origin").signOutCleanup !== null);
        const stale = of("origin").signOutCleanup!;
        await unmountProvider("origin");
        await mountProvider("later");
        harness.auth.nextAccountId = ACCOUNT_B;
        await act(async () => {
            await of("later").signIn("google");
        });
        await until(
            () => of("later").currentSessionOwner()?.accountId === ACCOUNT_B,
        );
        const sent = harness.storage.sent.length;
        let outcome: unknown;
        await act(async () => {
            outcome = await stale.retry();
        });
        expect(outcome).toBe("superseded");
        expect(harness.storage.sent.slice(sent)).not.toContain("session.clear");
        expect((await harness.storedSession())?.accountId).toBe(ACCOUNT_B);
        expect(of("later").signOutCleanup).toBeNull();
    });

    test("hosted query invalidation and removal leave the record; a full cache reset restores the saved session, which retires it", async () => {
        await signedInAOn("one");
        failClear();
        await act(async () => {
            await of("one").signOut({ stayOnPage: true });
        });
        await until(() => of("one").signOutCleanup !== null);
        await act(async () => {
            // Every hosted query but the session itself (re-reading the
            // session is a reload from storage; nothing in the app does it).
            await harness.queryClient.invalidateQueries({
                predicate: (query) =>
                    !(
                        query.queryKey.length === 3 &&
                        query.queryKey[2] === "session"
                    ),
            });
            harness.queryClient.removeQueries({
                queryKey: hostedQueryKeys.conduits(
                    SYNTHETIC_HCB_BASE_URL,
                    ACCOUNT_A,
                ),
            });
        });
        await settle(50);
        expect(of("one").signOutCleanup).not.toBeNull();
        // What a reload does: the saved A comes back (as the warning says).
        await unmountProvider("one");
        harness.queryClient.clear();
        await mountProvider("two");
        await until(
            () => of("two").currentSessionOwner()?.accountId === ACCOUNT_A,
        );
        expect(of("two").signOutCleanup).toBeNull();
    });
});
