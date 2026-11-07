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
// Defects inside owner-bound account actions: recorded for us, reported to
// the person only as a generic failure.
import type { HostedAccountOperationName } from "@/src/hosted/experience/hostedAccountOperation";
import { recordClientEventError } from "@/src/telemetry/clientEvents";

/**
 * An unexpected failure (a defect) inside an owner-bound account action:
 * recorded internally (`reportHostedAccountActionDefect`), shown only as a
 * generic failure, never as a connection problem.
 */
export class HostedAccountActionDefectError extends Error {
    readonly _tag = "HostedAccountActionDefectError" as const;

    constructor(readonly operation: HostedAccountOperationName) {
        super(`Hosted account action ${operation} failed unexpectedly`);
        this.name = "HostedAccountActionDefectError";
    }
}

/** Records a defect for us (client event, query-redacted) and returns its safe stand-in. */
export function reportHostedAccountActionDefect(
    operation: HostedAccountOperationName,
    defect: unknown,
): HostedAccountActionDefectError {
    recordClientEventError("hosted.account_action.defect", defect, {
        operation,
    });
    return new HostedAccountActionDefectError(operation);
}
