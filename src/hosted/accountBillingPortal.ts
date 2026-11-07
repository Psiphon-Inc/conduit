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
    type TaggedResult,
    errResult,
    okResult,
} from "@/src/common/taggedResult";
import type { BillingPortalResponse } from "@/src/hosted/contracts";
import {
    HostedAccountChangedError,
    type HostedAccountOperation,
    type HostedAccountOperationName,
} from "@/src/hosted/experience/hostedAccountOperation";
import type { HostedSession } from "@/src/hosted/sessionClient";

/** The billing portal could not be created or opened; nothing was changed. */
export class HostedBillingPortalUnavailableError extends Error {
    readonly _tag = "HostedBillingPortalUnavailableError" as const;

    constructor(
        readonly step: "create" | "open",
        readonly cause: unknown,
    ) {
        super(`Hosted billing portal unavailable at ${step}`);
        this.name = "HostedBillingPortalUnavailableError";
    }
}

/** What opening an account's billing portal needs; injected so tests use faithful fakes. */
export interface AccountBillingPortalDependencies {
    readonly requireSessionForAccount: (
        accountId: string,
        operation: HostedAccountOperationName,
    ) => Promise<TaggedResult<HostedSession, HostedAccountChangedError>>;
    readonly createBillingPortalSession: (
        accessToken: string,
    ) => Promise<BillingPortalResponse>;
    readonly openUrl: (url: string) => Promise<unknown>;
}

/**
 * Opens the billing portal of the operation's account only: the portal is
 * created with that account's own session token, and the operation is
 * rechecked after every await, immediately before opening the URL.
 */
export async function openAccountBillingPortal(
    operation: HostedAccountOperation,
    dependencies: AccountBillingPortalDependencies,
): Promise<
    TaggedResult<
        "opened",
        HostedAccountChangedError | HostedBillingPortalUnavailableError
    >
> {
    const changed = () =>
        errResult(new HostedAccountChangedError(operation.name));
    if (!operation.isCurrent()) return changed();
    const session = await dependencies.requireSessionForAccount(
        operation.accountId,
        operation.name,
    );
    if (session._tag === "err") return session;
    if (!operation.isCurrent()) return changed();
    let portal: BillingPortalResponse;
    try {
        portal = await dependencies.createBillingPortalSession(
            session.value.accessToken,
        );
    } catch (cause) {
        return errResult(
            new HostedBillingPortalUnavailableError("create", cause),
        );
    }
    if (!operation.isCurrent()) return changed();
    try {
        await dependencies.openUrl(portal.url);
    } catch (cause) {
        return errResult(
            new HostedBillingPortalUnavailableError("open", cause),
        );
    }
    return okResult("opened");
}
