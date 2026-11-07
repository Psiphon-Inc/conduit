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
// What a page tells the person after a failed owner-bound account action
// (billing portal, purchase, restore, delete check), decided from the
// failure's type only: never from an error message, server text or ID.
import { HostedBillingPortalUnavailableError } from "@/src/hosted/accountBillingPortal";
import { DesktopAccountMismatchError } from "@/src/hosted/desktop/desktopAccountHandoff";
import { HostedAccountChangedError } from "@/src/hosted/experience/hostedAccountOperation";
import { HostedAccountActionDefectError } from "@/src/hosted/hostedAccountActionDefect";
import {
    HostedSessionSignInRequiredError,
    HostedSessionUnavailableError,
} from "@/src/hosted/hostedSessionLookup";
import { HostedSessionNetworkError } from "@/src/hosted/sessionClient";

/** A retryable failure's safe code (also its message key, see `HOSTED_ACCOUNT_ACTION_FAILURE_MESSAGE_KEYS`). */
export type HostedAccountActionFailureCode =
    | "session_unavailable"
    | "billing_portal_unavailable"
    | "action_failed";

/**
 * `none`: the owner is gone (another account or session, a paused handoff,
 * signed out): the page is replaced and says nothing about this action.
 * `retry`: say what failed (localized, by `code`) and let the person retry.
 */
export type HostedAccountActionFeedback =
    | { readonly kind: "none" }
    | { readonly kind: "retry"; readonly code: HostedAccountActionFailureCode };

/** Message keys for `HostedAccountActionFailureCode`. */
export const HOSTED_ACCOUNT_ACTION_FAILURE_MESSAGE_KEYS: Readonly<
    Record<HostedAccountActionFailureCode, string>
> = {
    session_unavailable: "HOSTED_ACCOUNT_SESSION_UNAVAILABLE_I18N.string",
    billing_portal_unavailable:
        "HOSTED_ACCOUNT_BILLING_PORTAL_UNAVAILABLE_I18N.string",
    action_failed: "HOSTED_ACCOUNT_ACTION_FAILED_I18N.string",
};

/**
 * Feedback for a failure of the owner-bound account flows; null for any
 * other (older) failure, which keeps its existing handling.
 */
export function hostedAccountActionFeedback(
    error: unknown,
): HostedAccountActionFeedback | null {
    if (
        error instanceof HostedAccountChangedError ||
        error instanceof DesktopAccountMismatchError ||
        error instanceof HostedSessionSignInRequiredError
    ) {
        return { kind: "none" };
    }
    if (
        error instanceof HostedSessionUnavailableError ||
        error instanceof HostedSessionNetworkError
    ) {
        return { kind: "retry", code: "session_unavailable" };
    }
    if (error instanceof HostedBillingPortalUnavailableError) {
        return { kind: "retry", code: "billing_portal_unavailable" };
    }
    if (error instanceof HostedAccountActionDefectError) {
        return { kind: "retry", code: "action_failed" };
    }
    return null;
}
