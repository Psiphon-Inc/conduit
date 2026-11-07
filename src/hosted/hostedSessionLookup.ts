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
import {
    HostedAccountChangedError,
    type HostedAccountOperation,
} from "@/src/hosted/experience/hostedAccountOperation";
import {
    HostedApiRequestError,
    type HostedSession,
    HostedSessionNetworkError,
} from "@/src/hosted/sessionClient";
import {
    HostedSessionExpiredError,
    HostedSessionMissingError,
    HostedSessionSupersededError,
} from "@/src/hosted/sessionQueries";

// These carry only safe classification (reason, HTTP status): never the
// underlying error, so no server message, body or identifier can reach
// feedback or logs through them.

/** The session could not be checked right now (offline, HCB `5xx`): retry. */
export class HostedSessionUnavailableError extends Error {
    readonly _tag = "HostedSessionUnavailableError" as const;

    constructor(
        readonly reason: "network" | "server",
        readonly status: number | null,
    ) {
        super(`Hosted session unavailable: ${reason}`);
        this.name = "HostedSessionUnavailableError";
    }
}

/** The session ended (expired, refused, signed out): sign in again. */
export class HostedSessionSignInRequiredError extends Error {
    readonly _tag = "HostedSessionSignInRequiredError" as const;

    constructor(readonly reason: "ended" | "refused") {
        super("Hosted session requires sign-in");
        this.name = "HostedSessionSignInRequiredError";
    }
}

/** Every expected failure of looking up an operation's session. */
export type HostedSessionLookupError =
    | HostedAccountChangedError
    | HostedSessionUnavailableError
    | HostedSessionSignInRequiredError;

/**
 * Runs a session lookup (which may share a token refresh) for `operation`
 * and translates its expected failures into values. The result is the
 * operation's own session, checked against its owner after the lookup;
 * anything unexpected (a defect) still rejects. `isSignedOut` tells a
 * session the lookup ended (sign in again) from a replaced one.
 */
export async function lookupHostedSessionForOperation(
    operation: HostedAccountOperation,
    lookup: () => Promise<HostedSession>,
    isSignedOut: () => boolean,
): Promise<TaggedResult<HostedSession, HostedSessionLookupError>> {
    let session: HostedSession;
    try {
        session = await lookup();
    } catch (error) {
        const expected = classifyHostedSessionLookupFailure(error, operation);
        if (!expected) throw error;
        // The lookup itself ended the session (expired or refused) and
        // nobody signed in since: sign in again. Any other owner change
        // is an account change.
        if (
            expected instanceof HostedSessionSignInRequiredError &&
            isSignedOut()
        ) {
            return errResult(expected);
        }
        if (!operation.isCurrent()) {
            return errResult(new HostedAccountChangedError(operation.name));
        }
        return errResult(expected);
    }
    if (!operation.isCurrent() || session.accountId !== operation.accountId) {
        return errResult(new HostedAccountChangedError(operation.name));
    }
    return okResult(session);
}

function classifyHostedSessionLookupFailure(
    error: unknown,
    operation: HostedAccountOperation,
): HostedSessionLookupError | null {
    if (error instanceof HostedSessionSupersededError) {
        return new HostedAccountChangedError(operation.name);
    }
    if (
        error instanceof HostedSessionExpiredError ||
        error instanceof HostedSessionMissingError
    ) {
        return new HostedSessionSignInRequiredError("ended");
    }
    if (error instanceof HostedSessionNetworkError) {
        return new HostedSessionUnavailableError("network", null);
    }
    if (error instanceof HostedApiRequestError) {
        return error.status === 401
            ? new HostedSessionSignInRequiredError("refused")
            : new HostedSessionUnavailableError("server", error.status);
    }
    return null;
}
