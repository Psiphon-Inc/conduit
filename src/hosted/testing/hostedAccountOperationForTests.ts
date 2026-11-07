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
// Test-only: an account operation as a screen captures it
// (`useHostedAccountOperations`), for driving provider actions directly.
import type {
    HostedAccountOperation,
    HostedAccountOperationName,
} from "@/src/hosted/experience/hostedAccountOperation";
import type { HostedSessionOwner } from "@/src/hosted/sessionQueries";

/** Anything that reads the current logical session (the provider value). */
export interface CurrentSessionOwnerSource {
    currentSessionOwner(): HostedSessionOwner | null;
}

/**
 * An operation for the current logical session of `source()`; current while
 * `ownerAlive()` holds and the logical session is unchanged. Its page and
 * intent (`intent.isLive()`) live while `ownerAlive()` holds.
 */
export function hostedAccountOperationForTests(
    source: () => CurrentSessionOwnerSource,
    name: HostedAccountOperationName,
    ownerAlive: () => boolean = () => true,
): HostedAccountOperation {
    const owner = source().currentSessionOwner();
    if (!owner) throw new Error("No signed-in session to operate on");
    return {
        name,
        accountId: owner.accountId,
        sessionGeneration: owner.generation,
        isCurrent: () => {
            const now = source().currentSessionOwner();
            return (
                ownerAlive() &&
                now !== null &&
                now.accountId === owner.accountId &&
                now.generation === owner.generation
            );
        },
        intent: { isLive: ownerAlive },
    };
}
