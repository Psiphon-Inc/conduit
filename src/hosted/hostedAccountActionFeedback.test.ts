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
import { HostedBillingPortalUnavailableError } from "@/src/hosted/accountBillingPortal";
import { DesktopAccountMismatchError } from "@/src/hosted/desktop/desktopAccountHandoff";
import { HostedAccountChangedError } from "@/src/hosted/experience/hostedAccountOperation";
import { reportHostedAccountActionDefect } from "@/src/hosted/hostedAccountActionDefect";
import {
    HOSTED_ACCOUNT_ACTION_FAILURE_MESSAGE_KEYS,
    hostedAccountActionFeedback,
} from "@/src/hosted/hostedAccountActionFeedback";
import {
    HostedSessionSignInRequiredError,
    HostedSessionUnavailableError,
} from "@/src/hosted/hostedSessionLookup";
import { HostedSessionNetworkError } from "@/src/hosted/sessionClient";
import { captureConsole } from "@/src/hosted/testing/consoleCapture";
import en from "@/src/i18n/locales/en/translation.json";

test.each([
    ["account changed", new HostedAccountChangedError("billing_portal")],
    [
        "account changed after the effect",
        new HostedAccountChangedError("purchase", true),
    ],
    ["paused handoff", new DesktopAccountMismatchError()],
    ["session ended", new HostedSessionSignInRequiredError("refused")],
])("%s: the owner is gone, nothing to say", (_label, error) => {
    expect(hostedAccountActionFeedback(error)).toEqual({ kind: "none" });
});

test.each([
    [
        "HCB 5xx",
        new HostedSessionUnavailableError("server", 503),
        "session_unavailable",
    ],
    [
        "offline",
        new HostedSessionNetworkError("refresh", new TypeError("x")),
        "session_unavailable",
    ],
    [
        "portal",
        new HostedBillingPortalUnavailableError("create", 500),
        "billing_portal_unavailable",
    ],
] as const)("%s: retryable with a safe code", (_label, error, code) => {
    expect(hostedAccountActionFeedback(error)).toEqual({ kind: "retry", code });
});

test("older failures keep their own handling", () => {
    expect(hostedAccountActionFeedback(new Error("legacy"))).toBeNull();
});

test("a defect is recorded internally and becomes the generic failure, never a connection problem", () => {
    const consoleOutput = captureConsole();
    try {
        const defect = reportHostedAccountActionDefect(
            "billing_portal",
            new Error("Synthetic defect"),
        );
        expect(hostedAccountActionFeedback(defect)).toEqual({
            kind: "retry",
            code: "action_failed",
        });
        expect(defect.message).not.toContain("Synthetic defect");
        expect(consoleOutput.text()).toContain("hosted.account_action.defect");
    } finally {
        consoleOutput.restore();
    }
});

test("every code has English copy", () => {
    for (const key of Object.values(
        HOSTED_ACCOUNT_ACTION_FAILURE_MESSAGE_KEYS,
    )) {
        const [name] = key.split(".");
        expect(Object.keys(en)).toContain(name);
    }
});
