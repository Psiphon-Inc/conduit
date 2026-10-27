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

import { useModal } from "@/src/components/ModalStore";
import { AccountConfirmModal } from "@/src/components/account/AccountConfirmModal";
import {
    type ModalSourceRect,
    measureModalSource,
} from "@/src/components/home/MorphModalPanel";
import { useInproxyStatus } from "@/src/inproxy/hooks";
import {
    type PersonalPairingResetAttempt,
    PersonalPairingResetError,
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
 * Reset confirm (Figma `1440:8737`, set `1427:9582`): the destructive
 * confirm — nondismissible, scrim/Escape/Back ignored, Cancel focused first,
 * 400 ms minimum loading, Cancel hidden and duplicates blocked while pending,
 * presses ignored once closing, inline retryable failure. While the local
 * station runs, the body also says it restarts: this is the restart consent
 * for the identity change (semantics), so no second confirm follows.
 * ModalStore retains the element; the status subscription keeps it live.
 */
function PairingResetConfirmModal({
    source,
    attempt,
    reset,
    onSucceeded,
}: {
    readonly source: ModalSourceRect | null;
    readonly attempt: PersonalPairingResetAttempt;
    readonly reset: (attempt: PersonalPairingResetAttempt) => Promise<void>;
    readonly onSucceeded: () => void;
}) {
    const { t } = useTranslation();
    const { data: status } = useInproxyStatus();
    const body = t("PAIRING_RESET_CONFIRM_BODY_I18N.string");
    return (
        <AccountConfirmModal
            testID="pairing-reset-dialog"
            confirmTestID="pairing-reset-confirm"
            cancelTestID={PAIRING_RESET_CANCEL_TEST_ID}
            title={t("PAIRING_RESET_CONFIRM_TITLE_I18N.string")}
            body={
                status === "RUNNING"
                    ? `${body}\n\n${t("PAIRING_RESET_RESTART_NOTE_I18N.string")}`
                    : body
            }
            confirmLabel={t("PAIRING_RESET_LINK_I18N.string")}
            confirmVariant="danger"
            source={source}
            onConfirm={() => reset(attempt)}
            failureMessage={(error) => t(pairingResetFailureKey(error))}
            onSucceeded={onSucceeded}
        />
    );
}

/** Opens the reset confirm from its button; one app modal at a time. */
export function usePairingResetConfirmation({
    reset,
    onSucceeded,
}: {
    readonly reset: (attempt: PersonalPairingResetAttempt) => Promise<void>;
    readonly onSucceeded: () => void;
}): { readonly confirmReset: (sourceNode: View | null) => void } {
    const { openModal, isOpen } = useModal();
    const opening = React.useRef(false);
    const latest = React.useRef({ reset, onSucceeded });
    latest.current = { reset, onSucceeded };

    const confirmReset = React.useCallback(
        (sourceNode: View | null) => {
            if (opening.current || isOpen) return;
            opening.current = true;
            void measureModalSource(sourceNode)
                .then((source) => {
                    openModal(
                        <PairingResetConfirmModal
                            source={source}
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
        [isOpen, openModal],
    );
    return { confirmReset };
}
