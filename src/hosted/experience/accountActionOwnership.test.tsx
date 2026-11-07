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
            expect(result.value.isLatest()).toBe(true);
            await signInAs(ACCOUNT_B);
            expect(result.value.isLatest()).toBe(false);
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
