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
import type { HostedSessionOwner } from "@/src/hosted/sessionQueries";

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

    /**
     * `effectStarted`: the remote effect (store purchase/restore) had
     * already been dispatched for the captured account before its owner
     * went away; it cannot be undone, and its result was not applied to
     * the new account or screen.
     */
    constructor(
        readonly operation: HostedAccountOperationName,
        readonly effectStarted = false,
    ) {
        super(
            effectStarted
                ? `Hosted account changed after ${operation} started`
                : `Hosted account changed before ${operation}`,
        );
        this.name = "HostedAccountChangedError";
    }
}

/**
 * One account-scoped action, captured when the person acted: the signed-in
 * account and its logical session generation (`HostedSessionOwner`). It is
 * passed to the provider action that performs the effect, which checks
 * `isCurrent()` immediately before the API/SDK call; callers recheck it
 * after every await. Account ID alone is not enough: a sign-out and a new
 * sign-in of the same account is another generation.
 */
export interface HostedAccountOperation {
    readonly name: HostedAccountOperationName;
    readonly accountId: string;
    readonly sessionGeneration: number;
    /** Same mounted owner, same scope (link/intent), same logical session. */
    isCurrent(): boolean;
    /** The page and intent that started it; see `HostedAccountIntent`. */
    readonly intent: HostedAccountIntent;
}

/**
 * The lifetime of the page instance and intent (scope, for example the
 * desktop handoff link) that started an operation, independent of the
 * session: it survives the operation's own sign-out (a deletion ends its
 * session and still reports on the same page), and ends for good when the
 * page unmounts or its scope changes, even back to an equal value (a link
 * removed and restored is another intent).
 */
export interface HostedAccountIntent {
    isLive(): boolean;
}

/** Starts account-scoped operations for one screen; see `useHostedAccountOperations`. */
export interface HostedAccountOperations {
    begin(
        name: HostedAccountOperationName,
    ): TaggedResult<HostedAccountOperation, HostedAccountChangedError>;
}

/** The current logical session, read synchronously from the session store. */
export type CurrentHostedSessionOwner = () => HostedSessionOwner | null;

/**
 * Account operation ownership for a screen: every captured operation ends
 * when the logical session changes (sign-out, another sign-in, even of
 * the same account), `scopeKey` changes (for example the desktop handoff
 * link) or the screen unmounts, so a late continuation never acts for
 * anything else.
 */
export function useHostedAccountOperations({
    scopeKey,
    currentSessionOwner,
}: {
    readonly scopeKey: string;
    readonly currentSessionOwner: CurrentHostedSessionOwner;
}): HostedAccountOperations {
    const generation = React.useRef(0);
    // Advances only with the scope and on unmount: the intent incarnation.
    const incarnation = React.useRef(0);
    const owner = currentSessionOwner();
    const current = React.useRef({ owner, scopeKey });
    if (current.current.scopeKey !== scopeKey) {
        incarnation.current += 1;
    }
    if (
        !sameHostedSessionOwner(current.current.owner, owner) ||
        current.current.scopeKey !== scopeKey
    ) {
        // Rendering with another session or scope ends earlier operations
        // at once, before any effect runs.
        generation.current += 1;
        current.current = { owner, scopeKey };
    }
    const latestOwner = React.useRef(currentSessionOwner);
    latestOwner.current = currentSessionOwner;
    const mounted = React.useRef(true);
    React.useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            generation.current += 1;
            incarnation.current += 1;
        };
    }, []);

    return React.useMemo<HostedAccountOperations>(
        () => ({
            begin(name) {
                const captured = latestOwner.current();
                if (
                    !mounted.current ||
                    !captured ||
                    !sameHostedSessionOwner(captured, current.current.owner)
                ) {
                    return errResult(new HostedAccountChangedError(name));
                }
                const capturedGeneration = generation.current;
                const capturedIncarnation = incarnation.current;
                const capturedScopeKey = current.current.scopeKey;
                const intent: HostedAccountIntent = {
                    isLive: () =>
                        mounted.current &&
                        incarnation.current === capturedIncarnation,
                };
                return okResult({
                    name,
                    accountId: captured.accountId,
                    sessionGeneration: captured.generation,
                    isCurrent: () =>
                        intent.isLive() &&
                        generation.current === capturedGeneration &&
                        current.current.scopeKey === capturedScopeKey &&
                        sameHostedSessionOwner(latestOwner.current(), captured),
                    intent,
                });
            },
        }),
        [],
    );
}

function sameHostedSessionOwner(
    left: HostedSessionOwner | null,
    right: HostedSessionOwner | null,
): boolean {
    return (
        left === right ||
        (left !== null &&
            right !== null &&
            left.accountId === right.accountId &&
            left.generation === right.generation)
    );
}
