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
// Defects inside owner-bound account actions: recorded for us as a coded
// diagnostic, reported to the person only as a generic failure.
import type { HostedAccountOperationName } from "@/src/hosted/experience/hostedAccountOperation";
import { recordClientEventProblem } from "@/src/telemetry/clientEvents";

/**
 * An unexpected failure (a defect) inside an owner-bound account action:
 * recorded internally (`reportHostedAccountActionDefect`), shown only as a
 * generic failure, never as a connection problem.
 */
export class HostedAccountActionDefectError extends Error {
    readonly _tag = "HostedAccountActionDefectError" as const;

    constructor(
        readonly operation: HostedAccountOperationName,
        readonly defectKind: HostedAccountActionDefectKind,
    ) {
        super(`Hosted account action ${operation} failed unexpectedly`);
        this.name = "HostedAccountActionDefectError";
    }
}

/**
 * The only thing recorded about a defect: which built-in kind of value was
 * thrown. Never its message, stack, cause, nested errors or any field, which
 * may carry account IDs, emails, links, tokens or storage contents.
 */
export type HostedAccountActionDefectKind =
    | "type_error"
    | "range_error"
    | "reference_error"
    | "syntax_error"
    | "aggregate_error"
    | "error"
    | "non_error";

/**
 * Records a defect for us as the coded diagnostic
 * `hosted.account_action.defect` (operation and defect kind only) and
 * returns its safe stand-in. The defect itself is never logged.
 */
export function reportHostedAccountActionDefect(
    operation: HostedAccountOperationName,
    defect: unknown,
): HostedAccountActionDefectError {
    const defectKind = classifyHostedAccountActionDefect(defect);
    recordClientEventProblem(
        "hosted.account_action.defect",
        "Hosted account action failed unexpectedly",
        { operation, defectKind },
    );
    return new HostedAccountActionDefectError(operation, defectKind);
}

function classifyHostedAccountActionDefect(
    defect: unknown,
): HostedAccountActionDefectKind {
    if (!(defect instanceof Error)) return "non_error";
    if (
        typeof AggregateError === "function" &&
        defect instanceof AggregateError
    ) {
        return "aggregate_error";
    }
    if (defect instanceof TypeError) return "type_error";
    if (defect instanceof RangeError) return "range_error";
    if (defect instanceof ReferenceError) return "reference_error";
    if (defect instanceof SyntaxError) return "syntax_error";
    return "error";
}
