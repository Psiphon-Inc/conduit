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

import {
    type TaggedResult,
    errResult,
    okResult,
} from "@/src/common/taggedResult";
import {
    RevenueCatClient,
    RevenueCatConfigureInput,
    RevenueCatPublicKeys,
    RevenueCatPurchaseResult,
    RevenueCatRestoreResult,
    createRevenueCatClient,
} from "@/src/hosted/revenuecatClient";
import {
    HostedCustomerInfo,
    HostedCustomerInfoListener,
    HostedRevenueCatOfferings,
    HostedRevenueCatPackage,
} from "@/src/hosted/revenuecatTypes";

interface RevenueCatInitializeInput {
    publicKeys: RevenueCatPublicKeys;
    accountId?: string;
    platformOs?: string;
}

/**
 * Binds a store effect to an account: `accountId` must be RevenueCat's
 * completed, latest login, and `isCurrent()` (the caller's owner: screen,
 * session generation) must hold at the moment the SDK call is made.
 */
export interface RevenueCatAccountBinding {
    readonly accountId: string;
    isCurrent(): boolean;
}

/**
 * The store was not (or no longer) logged in as the bound account, a login
 * was still in progress, or the caller's owner had gone: the SDK was not
 * called.
 */
export class RevenueCatAccountNotReadyError extends Error {
    readonly _tag = "RevenueCatAccountNotReadyError" as const;

    constructor(readonly operation: "purchase" | "restore" | "customer_info") {
        super(`RevenueCat account not ready for ${operation}`);
        this.name = "RevenueCatAccountNotReadyError";
    }
}

export interface RevenueCatContextValue {
    customerInfo: HostedCustomerInfo | null;
    configure(input: RevenueCatConfigureInput): void;
    initialize(input: RevenueCatInitializeInput): Promise<HostedCustomerInfo>;
    logIn(accountId: string): Promise<HostedCustomerInfo>;
    refreshCustomerInfo(): Promise<HostedCustomerInfo>;
    getOfferings(): Promise<HostedRevenueCatOfferings>;
    /** Customer info of the bound account only (see `RevenueCatAccountBinding`). */
    refreshCustomerInfoForAccount(
        binding: RevenueCatAccountBinding,
    ): Promise<
        TaggedResult<HostedCustomerInfo, RevenueCatAccountNotReadyError>
    >;
    /** Restores for the bound account only (see `RevenueCatAccountBinding`). */
    restorePurchasesForAccount(
        binding: RevenueCatAccountBinding,
    ): Promise<
        TaggedResult<RevenueCatRestoreResult, RevenueCatAccountNotReadyError>
    >;
    /** Buys for the bound account only (see `RevenueCatAccountBinding`). */
    purchasePackageForAccount(
        aPackage: HostedRevenueCatPackage,
        binding: RevenueCatAccountBinding,
    ): Promise<
        TaggedResult<RevenueCatPurchaseResult, RevenueCatAccountNotReadyError>
    >;
}

const RevenueCatContext = React.createContext<RevenueCatContextValue | null>(
    null,
);

export function useRevenueCatContext(): RevenueCatContextValue {
    const value = React.useContext(RevenueCatContext);
    if (!value) {
        throw new Error(
            "useRevenueCatContext must be wrapped in a <RevenueCatProvider />",
        );
    }

    return value;
}

/**
 * The RevenueCat SDK's account identity and store effects, owned in one
 * place. Identity transitions (configure, log in) and account-bound
 * effects run one at a time in request order, so:
 * - a login completes only for the latest requested account (an older
 *   login finishing never marks its account as current);
 * - a purchase/restore is dispatched only when the completed latest login
 *   is the bound account and the caller still owns it, checked at the
 *   moment of the SDK call with no await in between;
 * - a later login waits for an active purchase/restore instead of
 *   switching the SDK user underneath it: purchases-js `changeUser` (web)
 *   and the native SDK's `logIn` replace the shared instance's app user,
 *   and neither promises that an in-flight purchase keeps its user, so it
 *   could otherwise be billed or attributed to the wrong account. An
 *   effect already dispatched cannot be undone; callers decide whether its
 *   result still applies, and its customer info is published only while
 *   its account is still the completed latest login.
 */
export class RevenueCatAccountService {
    private chain: Promise<unknown> = Promise.resolve();
    /** The latest requested identity (set when requested, synchronously). */
    private requestedAccountId: string | null = null;
    /**
     * The SDK's actual app user as of the last completed transition in the
     * chain; null while unknown (anonymous, failed or in progress).
     */
    private sdkAccountId: string | null = null;
    /** Bumped synchronously by every identity request. */
    private identityVersion = 0;

    constructor(
        private readonly client: RevenueCatClient,
        private readonly publishCustomerInfo: (
            info: HostedCustomerInfo,
        ) => void,
    ) {}

    private run<T>(task: () => Promise<T>): Promise<T> {
        const result = this.chain.then(task, task);
        this.chain = result.then(
            () => undefined,
            () => undefined,
        );
        return result;
    }

    /** True when `accountId` is the SDK's user and the latest requested one. */
    private isLoggedInAs(accountId: string): boolean {
        return (
            this.requestedAccountId === accountId &&
            this.sdkAccountId === accountId
        );
    }

    /**
     * (Re)configures the SDK, as the identity `input.appUserId` or an
     * anonymous user, in order with other identity transitions.
     */
    configure(input: RevenueCatConfigureInput): void {
        const appUserId = input.appUserId ?? null;
        this.requestedAccountId = appUserId;
        this.identityVersion += 1;
        void this.run(async () => {
            this.sdkAccountId = null;
            this.client.configure(input);
            this.sdkAccountId = appUserId;
        });
    }

    initialize(input: RevenueCatInitializeInput): Promise<HostedCustomerInfo> {
        const configure = () =>
            this.client.configure({
                publicKeys: input.publicKeys,
                platformOs: input.platformOs,
            });
        if (input.accountId) {
            return this.logInAs(input.accountId, configure);
        }
        // Anonymous: no account may use the store until a login completes.
        this.requestedAccountId = null;
        this.identityVersion += 1;
        return this.run(async () => {
            this.sdkAccountId = null;
            configure();
            const info = await this.client.getCustomerInfo();
            if (this.requestedAccountId === null) {
                this.publishCustomerInfo(info);
            }
            return info;
        });
    }

    logIn(accountId: string): Promise<HostedCustomerInfo> {
        return this.logInAs(accountId, () => {});
    }

    private logInAs(
        accountId: string,
        before: () => void,
    ): Promise<HostedCustomerInfo> {
        this.requestedAccountId = accountId;
        this.identityVersion += 1;
        return this.run(async () => {
            // Unknown while the SDK switches (and if it fails to).
            this.sdkAccountId = null;
            before();
            const info = await this.client.logIn(accountId);
            this.sdkAccountId = accountId;
            if (this.requestedAccountId === accountId) {
                this.publishCustomerInfo(info);
            }
            return info;
        });
    }

    async refreshCustomerInfo(): Promise<HostedCustomerInfo> {
        const info = await this.client.getCustomerInfo();
        this.publishCustomerInfo(info);
        return info;
    }

    getOfferings(): Promise<HostedRevenueCatOfferings> {
        return this.client.getOfferings();
    }

    /**
     * A read: it does not hold up identity transitions (a sign-in must not
     * wait for it), so it waits for the transitions already requested,
     * checks at the SDK call, and is refused if any identity request came
     * while it was in flight.
     */
    async refreshCustomerInfoForAccount(
        binding: RevenueCatAccountBinding,
    ): Promise<
        TaggedResult<HostedCustomerInfo, RevenueCatAccountNotReadyError>
    > {
        await this.chain;
        const version = this.identityVersion;
        if (!this.isLoggedInAs(binding.accountId) || !binding.isCurrent()) {
            return errResult(
                new RevenueCatAccountNotReadyError("customer_info"),
            );
        }
        const info = await this.client.getCustomerInfo();
        if (
            this.identityVersion !== version ||
            !this.isLoggedInAs(binding.accountId)
        ) {
            return errResult(
                new RevenueCatAccountNotReadyError("customer_info"),
            );
        }
        this.publishCustomerInfo(info);
        return okResult(info);
    }

    restorePurchasesForAccount(binding: RevenueCatAccountBinding) {
        return this.runBound(
            "restore",
            binding,
            () => this.client.restorePurchases(),
            (result) => result.customerInfo,
        );
    }

    purchasePackageForAccount(
        aPackage: HostedRevenueCatPackage,
        binding: RevenueCatAccountBinding,
    ) {
        return this.runBound(
            "purchase",
            binding,
            () => this.client.purchasePackage(aPackage),
            (result) => result.customerInfo,
        );
    }

    private runBound<T>(
        operation: "purchase" | "restore",
        binding: RevenueCatAccountBinding,
        effect: () => Promise<T>,
        customerInfoOf: (value: T) => HostedCustomerInfo,
    ): Promise<TaggedResult<T, RevenueCatAccountNotReadyError>> {
        return this.run(async () => {
            // Checked at the SDK call itself: no await in between.
            if (!this.isLoggedInAs(binding.accountId) || !binding.isCurrent()) {
                return errResult(new RevenueCatAccountNotReadyError(operation));
            }
            const value = await effect();
            if (this.isLoggedInAs(binding.accountId)) {
                this.publishCustomerInfo(customerInfoOf(value));
            }
            return okResult(value);
        });
    }
}

interface RevenueCatProviderProps extends React.PropsWithChildren {
    client?: RevenueCatClient;
}

export function RevenueCatProvider(props: RevenueCatProviderProps) {
    const client = React.useMemo(
        () => props.client ?? createRevenueCatClient(),
        [props.client],
    );
    const [customerInfo, setCustomerInfo] =
        React.useState<HostedCustomerInfo | null>(null);
    const service = React.useMemo(
        () => new RevenueCatAccountService(client, setCustomerInfo),
        [client],
    );

    React.useEffect(() => {
        const listener: HostedCustomerInfoListener = (nextCustomerInfo) => {
            setCustomerInfo(nextCustomerInfo);
        };
        return client.addCustomerInfoListener(listener);
    }, [client]);

    const value = React.useMemo<RevenueCatContextValue>(
        () => ({
            customerInfo,
            configure: (input) => service.configure(input),
            initialize: (input) => service.initialize(input),
            logIn: (accountId) => service.logIn(accountId),
            refreshCustomerInfo: () => service.refreshCustomerInfo(),
            getOfferings: () => service.getOfferings(),
            refreshCustomerInfoForAccount: (binding) =>
                service.refreshCustomerInfoForAccount(binding),
            restorePurchasesForAccount: (binding) =>
                service.restorePurchasesForAccount(binding),
            purchasePackageForAccount: (aPackage, binding) =>
                service.purchasePackageForAccount(aPackage, binding),
        }),
        [customerInfo, service],
    );

    return (
        <RevenueCatContext.Provider value={value}>
            {props.children}
        </RevenueCatContext.Provider>
    );
}
