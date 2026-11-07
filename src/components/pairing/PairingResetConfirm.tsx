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
import { randomBytes } from "@noble/hashes/utils.js";
import React from "react";
import { useTranslation } from "react-i18next";
import type { View } from "react-native";

import { useOptionalConduitActions } from "@/src/components/ConduitActionsContext";
import { useModal } from "@/src/components/ModalStore";
import {
    ACCOUNT_CONFIRM_COMPLETED,
    AccountConfirmModal,
} from "@/src/components/account/AccountConfirmModal";
import {
    type ModalSourceRect,
    measureModalSource,
} from "@/src/components/home/MorphModalPanel";
import {
    useInproxyCurrentCommonConnectedClients,
    useInproxyCurrentPersonalConnectedClients,
    useInproxyStatus,
} from "@/src/inproxy/hooks";
import {
    type PersonalPairingResetAttempt,
    PersonalPairingResetError,
    type PersonalPairingResetScope,
    createPersonalPairingResetAttempt,
} from "@/src/pairing/reset";

export const PAIRING_RESET_CANCEL_TEST_ID = "pairing-reset-cancel";

/** Inline failure copy for the reset confirm; never a toast (destructive rule). */
export function pairingResetFailureKey(error: unknown): string {
    if (!(error instanceof PersonalPairingResetError))
        return "PAIRING_RESET_FAILED_I18N.string";
    switch (error.reason) {
        case "not-acknowledged":
            return "PAIRING_RESET_NOT_CONFIRMED_I18N.string";
        case "rate-limited":
            return "PAIRING_RESET_RATE_LIMITED_I18N.string";
        case "stale":
            return "PAIRING_RESET_ACCOUNT_CHANGED_I18N.string";
        case "unavailable":
        case "request-failed":
        case "storage":
            return "PAIRING_RESET_FAILED_I18N.string";
    }
}

/**
 * Confirm body for what the reset actually changes. A device-only reset stops
 * the old link at once (Figma copy); the hosted account's Cloud station only
 * stops serving it once the server has restarted it with the new ID. The
 * local restart sentence is added only when the restart disconnects someone
 * (running with Public + Personal connected > 0);
 * the confirm itself is always shown (Danger action).
 */
export function pairingResetConfirmBody(
    t: (key: string) => string,
    scope: PersonalPairingResetScope,
    restartDisconnectsPeers: boolean,
): string {
    const parts = [
        t(
            scope === "account"
                ? "PAIRING_RESET_CONFIRM_BODY_ACCOUNT_I18N.string"
                : "PAIRING_RESET_CONFIRM_BODY_I18N.string",
        ),
    ];
    if (scope === "device-and-account")
        parts.push(t("PAIRING_RESET_CLOUD_NOTE_I18N.string"));
    if (scope !== "account" && restartDisconnectsPeers)
        parts.push(t("PAIRING_RESET_RESTART_NOTE_I18N.string"));
    return parts.join("\n\n");
}

/**
 * Reset confirm (Figma `1440:8737`, set `1427:9582`): the Account destructive
 * confirm — nondismissible, scrim/Escape/Back ignored, Cancel focused first,
 * 400 ms minimum loading, Cancel hidden and duplicates blocked while pending,
 * presses ignored once closing, inline retryable failure. While the local
 * station runs with peers connected, the body also says it restarts; with or
 * without that sentence this confirm is the restart consent for the identity
 * change (restart-on-change semantics), so no second confirm follows. ModalStore retains the
 * element; the status and connected-peer subscriptions keep it live.
 */
function PairingResetConfirmModal({
    source,
    scope,
    attempt,
    reset,
    onSucceeded,
}: {
    readonly source: ModalSourceRect | null;
    readonly scope: PersonalPairingResetScope;
    readonly attempt: PersonalPairingResetAttempt;
    readonly reset: (attempt: PersonalPairingResetAttempt) => Promise<void>;
    readonly onSucceeded: () => void;
}) {
    const { t } = useTranslation();
    const { data: status } = useInproxyStatus();
    const { data: publicConnected } = useInproxyCurrentCommonConnectedClients();
    const { data: personalConnected } =
        useInproxyCurrentPersonalConnectedClients();
    const restartDisconnectsPeers =
        status === "RUNNING" && publicConnected + personalConnected > 0;
    // Live scope: a sign-in/out while the dialog is open updates the copy.
    const liveScope =
        useOptionalConduitActions()?.personalPairingResetScope ?? scope;
    return (
        <AccountConfirmModal
            testID="pairing-reset-dialog"
            confirmTestID="pairing-reset-confirm"
            cancelTestID={PAIRING_RESET_CANCEL_TEST_ID}
            title={t("PAIRING_RESET_CONFIRM_TITLE_I18N.string")}
            body={pairingResetConfirmBody(
                t,
                liveScope,
                restartDisconnectsPeers,
            )}
            confirmLabel={t("PAIRING_RESET_LINK_I18N.string")}
            confirmVariant="danger"
            source={source}
            onConfirm={() =>
                reset(attempt).then(() => ACCOUNT_CONFIRM_COMPLETED)
            }
            failureMessage={(error) => t(pairingResetFailureKey(error))}
            onSucceeded={onSucceeded}
        />
    );
}

/** Opens the reset confirm from its button; one app modal at a time. */
export function usePairingResetConfirmation({
    reset,
    onSucceeded,
    scope,
}: {
    readonly reset: (attempt: PersonalPairingResetAttempt) => Promise<void>;
    readonly onSucceeded: () => void;
    readonly scope: PersonalPairingResetScope;
}): { readonly confirmReset: (sourceNode: View | null) => void } {
    const { openModal, isOpen } = useModal();
    const opening = React.useRef(false);
    const latest = React.useRef({ reset, onSucceeded });
    React.useLayoutEffect(() => {
        latest.current = { reset, onSucceeded };
    });

    const confirmReset = React.useCallback(
        (sourceNode: View | null) => {
            if (opening.current || isOpen) return;
            opening.current = true;
            void measureModalSource(sourceNode)
                .then((source) => {
                    openModal(
                        <PairingResetConfirmModal
                            source={source}
                            scope={scope}
                            // One attempt per dialog: retries replay, not re-roll.
                            attempt={createPersonalPairingResetAttempt(
                                randomBytes,
                            )}
                            reset={(attempt) => latest.current.reset(attempt)}
                            onSucceeded={() => latest.current.onSucceeded()}
                        />,
                        {
                            dismissible: false,
                            initialFocusTestID: PAIRING_RESET_CANCEL_TEST_ID,
                        },
                    );
                })
                .finally(() => {
                    opening.current = false;
                });
        },
        [isOpen, openModal, scope],
    );
    return { confirmReset };
}
