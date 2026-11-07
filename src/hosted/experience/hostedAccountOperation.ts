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

/** Account-scoped hosted actions that must only affect the account they started for. */
export type HostedAccountOperationName =
    | "delete_account"
    | "purchase"
    | "restore_purchases"
    | "billing_portal"
    | "manage_billing"
    | "refresh_subscription"
    | "desktop_sign_in_code";

/**
 * The signed-in hosted account changed (switch, sign-out, another sign-in),
 * or its owner (page, handoff link) went away, before an account-scoped
 * action reached its effect. Nothing was done for the other account.
 */
export class HostedAccountChangedError extends Error {
    readonly _tag = "HostedAccountChangedError" as const;

    constructor(readonly operation: HostedAccountOperationName) {
        super(`Hosted account changed before ${operation}`);
        this.name = "HostedAccountChangedError";
    }
}

/**
 * One account-scoped action, captured when the person acted. `accountId` is
 * passed to the provider action that performs the effect (the binding);
 * `isCurrent()` is rechecked after every await before continuing.
 */
export interface HostedAccountOperation {
    readonly name: HostedAccountOperationName;
    readonly accountId: string;
    /** Still the same mounted owner, scope and signed-in account. */
    isCurrent(): boolean;
}

/** Starts account-scoped operations for one screen; see `useHostedAccountOperations`. */
export interface HostedAccountOperations {
    begin(
        name: HostedAccountOperationName,
    ): TaggedResult<HostedAccountOperation, HostedAccountChangedError>;
}

/**
 * Account operation ownership for a screen: every captured operation is
 * invalidated when the signed-in account or `scopeKey` (for example the
 * desktop handoff link) changes, or the screen unmounts, so a late
 * continuation never acts for another account.
 */
export function useHostedAccountOperations({
    accountId,
    scopeKey,
}: {
    /** The signed-in hosted account shown on the screen, or null when signed out. */
    readonly accountId: string | null;
    readonly scopeKey: string;
}): HostedAccountOperations {
    const generation = React.useRef(0);
    const current = React.useRef({ accountId, scopeKey });
    if (
        current.current.accountId !== accountId ||
        current.current.scopeKey !== scopeKey
    ) {
        // Rendering with another account or scope ends earlier operations
        // at once, before any effect runs.
        generation.current += 1;
        current.current = { accountId, scopeKey };
    }
    const mounted = React.useRef(true);
    React.useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            generation.current += 1;
        };
    }, []);

    return React.useMemo<HostedAccountOperations>(
        () => ({
            begin(name) {
                const capturedAccountId = current.current.accountId;
                if (!mounted.current || !capturedAccountId) {
                    return errResult(new HostedAccountChangedError(name));
                }
                const capturedGeneration = generation.current;
                const capturedScopeKey = current.current.scopeKey;
                return okResult({
                    name,
                    accountId: capturedAccountId,
                    isCurrent: () =>
                        mounted.current &&
                        generation.current === capturedGeneration &&
                        current.current.accountId === capturedAccountId &&
                        current.current.scopeKey === capturedScopeKey,
                });
            },
        }),
        [],
    );
}
