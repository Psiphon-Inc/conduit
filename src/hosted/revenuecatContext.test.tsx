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
import { ReactTestRenderer, act, create } from "react-test-renderer";

import type { RevenueCatClient } from "@/src/hosted/revenuecatClient";
import {
    RevenueCatAccountService,
    RevenueCatProvider,
    useRevenueCatContext,
} from "@/src/hosted/revenuecatContext";
import type { RevenueCatContextValue } from "@/src/hosted/revenuecatContext";
import type {
    HostedCustomerInfo,
    HostedCustomerInfoListener,
    HostedRevenueCatPackage,
} from "@/src/hosted/revenuecatTypes";

describe("revenuecat context", () => {
    it("throws when hook is used outside provider", () => {
        function BrokenConsumer() {
            useRevenueCatContext();
            return null;
        }

        expect(() => {
            act(() => {
                create(<BrokenConsumer />);
            });
        }).toThrow(
            "useRevenueCatContext must be wrapped in a <RevenueCatProvider />",
        );
    });

    it("subscribes and unsubscribes to customer info updates", () => {
        const customerInfo = makeCustomerInfo("acc_listener");
        const unsubscribe = jest.fn();
        const client = makeClient({
            getCustomerInfo: jest.fn().mockResolvedValue(customerInfo),
            addCustomerInfoListener: jest.fn().mockReturnValue(unsubscribe),
        });

        let renderer: ReactTestRenderer | null = null;
        act(() => {
            renderer = create(
                <RevenueCatProvider client={client}>
                    <React.Fragment />
                </RevenueCatProvider>,
            );
        });

        expect(client.addCustomerInfoListener).toHaveBeenCalledTimes(1);

        act(() => {
            renderer?.unmount();
        });
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("exposes initialize and mutating operations", async () => {
        const customerInfoA = makeCustomerInfo("acc_a");
        const customerInfoB = makeCustomerInfo("acc_b");
        const customerInfoC = makeCustomerInfo("acc_c");
        const customerInfoD = makeCustomerInfo("acc_d");
        const customerInfoE = makeCustomerInfo("acc_e");
        const client = makeClient({
            logIn: jest.fn().mockResolvedValue(customerInfoB),
            getCustomerInfo: jest.fn().mockResolvedValue(customerInfoA),
            restorePurchases: jest
                .fn()
                .mockResolvedValue({ customerInfo: customerInfoC }),
            purchasePackage: jest.fn().mockResolvedValue({
                customerInfo: customerInfoD,
                productIdentifier: "test.product.primary",
            }),
            addCustomerInfoListener: jest
                .fn()
                .mockImplementation((listener: HostedCustomerInfoListener) => {
                    listener(customerInfoE);
                    return jest.fn();
                }),
        });

        let contextValue: RevenueCatContextValue | null = null;
        function Consumer() {
            contextValue = useRevenueCatContext();
            return null;
        }

        function getContextValue(): RevenueCatContextValue {
            if (!contextValue) {
                throw new Error("RevenueCat context was not initialized");
            }

            return contextValue;
        }

        await act(async () => {
            create(
                <RevenueCatProvider client={client}>
                    <Consumer />
                </RevenueCatProvider>,
            );
        });

        expect(getContextValue().customerInfo?.originalAppUserId).toBe("acc_e");

        await act(async () => {
            await getContextValue().initialize({
                publicKeys: { ios: "appl_abc", android: "goog_abc" },
                accountId: "acc_b",
                platformOs: "ios",
            });
        });
        expect(client.configure).toHaveBeenCalledWith({
            publicKeys: { ios: "appl_abc", android: "goog_abc" },
            platformOs: "ios",
        });
        expect(client.logIn).toHaveBeenCalledWith("acc_b");
        expect(getContextValue().customerInfo?.originalAppUserId).toBe("acc_b");

        await act(async () => {
            await getContextValue().initialize({
                publicKeys: { ios: "appl_abc", android: "goog_abc" },
                platformOs: "android",
            });
        });
        expect(client.getCustomerInfo).toHaveBeenCalled();
        expect(getContextValue().customerInfo?.originalAppUserId).toBe("acc_a");

        await act(async () => {
            await getContextValue().logIn("acc_b");
        });
        expect(getContextValue().customerInfo?.originalAppUserId).toBe("acc_b");

        await act(async () => {
            await getContextValue().refreshCustomerInfo();
        });
        expect(getContextValue().customerInfo?.originalAppUserId).toBe("acc_a");

        await act(async () => {
            await getContextValue().getOfferings();
        });
        expect(client.getOfferings).toHaveBeenCalledTimes(1);

        // Account-bound effects: acc_b is the completed latest login.
        const boundToB = { accountId: "acc_b", isCurrent: () => true };
        await act(async () => {
            await getContextValue().restorePurchasesForAccount(boundToB);
        });
        expect(getContextValue().customerInfo?.originalAppUserId).toBe("acc_c");

        await act(async () => {
            await getContextValue().purchasePackageForAccount(
                makeHostedPackage(),
                boundToB,
            );
        });
        expect(getContextValue().customerInfo?.originalAppUserId).toBe("acc_d");
    });
});

/**
 * RevenueCatAccountService against a scripted SDK port with the SDK's
 * identity semantics: a login switches the shared app user when it
 * completes, and purchases/restores act for whoever is the app user when
 * called. Each SDK call can be held; the port records the app user every
 * effect actually ran for.
 */
describe("RevenueCatAccountService", () => {
    const A = "acct_synthetic_a";
    const B = "acct_synthetic_b";

    function setUp() {
        const sdk = new ScriptedRevenueCatSdk();
        const published: (string | null | undefined)[] = [];
        const service = new RevenueCatAccountService(sdk, (info) =>
            published.push(info.originalAppUserId),
        );
        return { sdk, service, published };
    }

    const bound = (accountId: string, isCurrent = () => true) => ({
        accountId,
        isCurrent,
    });

    it("refuses a purchase before any login completed (no SDK call)", async () => {
        const { sdk, service } = setUp();
        const purchase = await service.purchasePackageForAccount(
            makeHostedPackage(),
            bound(A),
        );
        expect(purchase._tag).toBe("err");
        expect(sdk.purchases).toEqual([]);
    });

    it("A→B→A with delayed, out-of-order login completions: one SDK login at a time, effects only for the completed latest login", async () => {
        const { sdk, service, published } = setUp();
        const loginA1 = sdk.holdNext("logIn");
        const loginB = sdk.holdNext("logIn");
        const loginA2 = sdk.holdNext("logIn");
        const a1 = service.logIn(A);
        const b = service.logIn(B);
        const a2 = service.logIn(A);
        // Effects requested while the logins are pending (as a page with
        // A's cached customer info would).
        const purchaseForB = service.purchasePackageForAccount(
            makeHostedPackage(),
            bound(B),
        );
        const purchaseForA = service.purchasePackageForAccount(
            makeHostedPackage(),
            bound(A),
        );
        await flush();
        expect(sdk.logInCalls).toEqual([A]);
        // The later logins "complete" first: they have not even started.
        loginA2.resolve();
        loginB.resolve();
        await flush();
        expect(sdk.logInCalls).toEqual([A]);
        loginA1.resolve();
        await Promise.all([a1, b, a2]);
        expect(sdk.logInCalls).toEqual([A, B, A]);
        expect(sdk.appUserId).toBe(A);
        await expect(purchaseForB).resolves.toMatchObject({ _tag: "err" });
        await expect(purchaseForA).resolves.toMatchObject({ _tag: "ok" });
        expect(sdk.purchases).toEqual([{ appUserId: A }]);
        // B's login was superseded before it ran: its customer info is
        // never published.
        expect(published.at(-1)).toBe(A);
        expect(published).not.toContain(B);
    });

    it("a purchase for A requested after B's login was requested is refused even though the SDK is still A", async () => {
        const { sdk, service } = setUp();
        await service.logIn(A);
        const loginB = sdk.holdNext("logIn");
        const switching = service.logIn(B);
        const purchase = service.purchasePackageForAccount(
            makeHostedPackage(),
            bound(A),
        );
        await flush();
        expect(sdk.appUserId).toBe(A);
        loginB.resolve();
        await switching;
        await expect(purchase).resolves.toMatchObject({ _tag: "err" });
        expect(sdk.purchases).toEqual([]);
    });

    it("a login waits for an active purchase: the SDK user never changes under it", async () => {
        const { sdk, service, published } = setUp();
        await service.logIn(A);
        const purchaseHeld = sdk.holdNext("purchasePackage");
        const purchase = service.purchasePackageForAccount(
            makeHostedPackage(),
            bound(A),
        );
        await flush();
        const switching = service.logIn(B);
        await flush();
        expect(sdk.logInCalls).toEqual([A]);
        expect(sdk.appUserId).toBe(A);
        purchaseHeld.resolve();
        await expect(purchase).resolves.toMatchObject({ _tag: "ok" });
        await switching;
        expect(sdk.purchases).toEqual([{ appUserId: A }]);
        expect(sdk.logInCalls).toEqual([A, B]);
        // A's purchase result is not published after B was requested.
        expect(published.at(-1)).toBe(B);
        expect(published.filter((id) => id === A)).toHaveLength(1);
    });

    it("an owner gone while queued (deferred effect) never reaches the SDK", async () => {
        const { sdk, service } = setUp();
        await service.logIn(A);
        let owned = true;
        const restoreHeld = sdk.holdNext("restorePurchases");
        const first = service.restorePurchasesForAccount(bound(A));
        const deferred = service.purchasePackageForAccount(
            makeHostedPackage(),
            bound(A, () => owned),
        );
        await flush();
        owned = false;
        restoreHeld.resolve();
        await expect(first).resolves.toMatchObject({ _tag: "ok" });
        await expect(deferred).resolves.toMatchObject({ _tag: "err" });
        expect(sdk.restores).toEqual([A]);
        expect(sdk.purchases).toEqual([]);
    });

    it("an anonymous initialize ends the logged-in account", async () => {
        const { sdk, service } = setUp();
        await service.logIn(A);
        await service.initialize({ publicKeys: { web: "rcb_synthetic" } });
        const purchase = await service.purchasePackageForAccount(
            makeHostedPackage(),
            bound(A),
        );
        expect(purchase._tag).toBe("err");
        expect(sdk.purchases).toEqual([]);
    });
});

type HeldMethod = "logIn" | "purchasePackage" | "restorePurchases";

class ScriptedRevenueCatSdk implements RevenueCatClient {
    appUserId: string | null = null;
    readonly logInCalls: string[] = [];
    readonly purchases: { appUserId: string | null }[] = [];
    readonly restores: (string | null)[] = [];
    private readonly holds: Record<HeldMethod, Deferred[]> = {
        logIn: [],
        purchasePackage: [],
        restorePurchases: [],
    };

    holdNext(method: HeldMethod): Deferred {
        const held = makeDeferred();
        this.holds[method].push(held);
        return held;
    }

    private async wait(method: HeldMethod): Promise<void> {
        const held = this.holds[method].shift();
        if (held) await held.promise;
    }

    configure(): void {
        this.appUserId = null;
    }

    async logIn(accountId: string): Promise<HostedCustomerInfo> {
        this.logInCalls.push(accountId);
        await this.wait("logIn");
        this.appUserId = accountId;
        return makeCustomerInfo(accountId);
    }

    async getCustomerInfo(): Promise<HostedCustomerInfo> {
        return makeCustomerInfo(this.appUserId ?? "anonymous");
    }

    async getOfferings() {
        return { current: null };
    }

    addCustomerInfoListener(): () => void {
        return () => {};
    }

    async restorePurchases() {
        const user = this.appUserId;
        await this.wait("restorePurchases");
        this.restores.push(user);
        return { customerInfo: makeCustomerInfo(user ?? "anonymous") };
    }

    async purchasePackage(aPackage: HostedRevenueCatPackage) {
        const user = this.appUserId;
        await this.wait("purchasePackage");
        this.purchases.push({ appUserId: user });
        return {
            customerInfo: makeCustomerInfo(user ?? "anonymous"),
            productIdentifier: aPackage.product.identifier,
        };
    }
}

interface Deferred {
    readonly promise: Promise<void>;
    resolve(): void;
}

function makeDeferred(): Deferred {
    let resolve!: () => void;
    const promise = new Promise<void>((onResolve) => {
        resolve = onResolve;
    });
    return { promise, resolve };
}

async function flush(): Promise<void> {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

function makeClient(overrides?: Partial<RevenueCatClient>): RevenueCatClient {
    return {
        configure: jest.fn(),
        logIn: jest.fn(),
        getCustomerInfo: jest.fn(),
        getOfferings: jest.fn().mockResolvedValue({ current: null }),
        addCustomerInfoListener: jest.fn().mockReturnValue(jest.fn()),
        restorePurchases: jest.fn(),
        purchasePackage: jest.fn(),
        ...overrides,
    };
}

function makeCustomerInfo(accountId: string): HostedCustomerInfo {
    return {
        entitlements: { all: {}, active: {} },
        subscriptionsByProductIdentifier: {},
        managementUrl: null,
        originalAppUserId: accountId,
    };
}

function makeHostedPackage(): HostedRevenueCatPackage {
    return {
        identifier: "primary",
        product: {
            identifier: "test.product.primary",
            title: "Primary",
            priceString: "$1.00",
        },
        target: {},
    };
}
