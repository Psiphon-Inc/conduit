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
import { HostedApiClientRequestError } from "@/src/hosted/apiClient";
import type { BillingPortalResponse } from "@/src/hosted/contracts";
import {
    HostedAccountChangedError,
    type HostedAccountOperation,
} from "@/src/hosted/experience/hostedAccountOperation";
import {
    type HostedAccountActionDefectError,
    reportHostedAccountActionDefect,
} from "@/src/hosted/hostedAccountActionDefect";
import type { HostedSessionLookupError } from "@/src/hosted/hostedSessionLookup";
import type { HostedSession } from "@/src/hosted/sessionClient";

/**
 * The billing portal could not be created or opened; nothing was changed.
 * Carries only the step and HCB's HTTP status (when it answered), never
 * the underlying error, so no server message or body reaches feedback.
 */
export class HostedBillingPortalUnavailableError extends Error {
    readonly _tag = "HostedBillingPortalUnavailableError" as const;

    constructor(
        readonly step: "create" | "open",
        readonly status: number | null,
    ) {
        super(`Hosted billing portal unavailable at ${step}`);
        this.name = "HostedBillingPortalUnavailableError";
    }
}

/** What opening an account's billing portal needs; injected so tests use faithful fakes. */
export interface AccountBillingPortalDependencies {
    readonly requireSessionForAccount: (
        operation: HostedAccountOperation,
    ) => Promise<TaggedResult<HostedSession, HostedSessionLookupError>>;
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
        | HostedSessionLookupError
        | HostedBillingPortalUnavailableError
        | HostedAccountActionDefectError
    >
> {
    const changed = () =>
        errResult(new HostedAccountChangedError(operation.name));
    if (!operation.isCurrent()) return changed();
    let session: Awaited<
        ReturnType<AccountBillingPortalDependencies["requireSessionForAccount"]>
    >;
    try {
        session = await dependencies.requireSessionForAccount(operation);
    } catch (defect) {
        // Not an expected session failure: recorded for us, reported as a
        // generic failure (never as a network problem).
        return errResult(
            reportHostedAccountActionDefect(operation.name, defect),
        );
    }
    if (session._tag === "err") return session;
    if (!operation.isCurrent()) return changed();
    let portal: BillingPortalResponse;
    try {
        portal = await dependencies.createBillingPortalSession(
            session.value.accessToken,
        );
    } catch (cause) {
        return errResult(
            new HostedBillingPortalUnavailableError(
                "create",
                cause instanceof HostedApiClientRequestError
                    ? cause.status
                    : null,
            ),
        );
    }
    if (!operation.isCurrent()) return changed();
    try {
        await dependencies.openUrl(portal.url);
    } catch {
        return errResult(new HostedBillingPortalUnavailableError("open", null));
    }
    return okResult("opened");
}
