import React from "react";
import { useTranslation } from "react-i18next";
import type { View } from "react-native";

import { useModal } from "@/src/components/ModalStore";
import {
    ACCOUNT_CONFIRM_COMPLETED,
    AccountConfirmModal,
    type AccountConfirmOutcome,
} from "@/src/components/account/AccountConfirmModal";
import { signOutBodyKey } from "@/src/components/account/accountModel";
import {
    type ModalSourceRect,
    measureModalSource,
} from "@/src/components/home/MorphModalPanel";
import { useToast } from "@/src/components/ui/Toast";
import type { HostedAccountSignInMethod } from "@/src/hosted/auth/accountIdentity";

/**
 * Deletion was refused before calling the API (web subscription still
 * active). `portalOpened` says whether the billing portal actually opened, so
 * the message never claims a portal that failed to open.
 */
export class AccountDeletionBlockedError extends Error {
    readonly portalOpened: boolean;

    constructor(portalOpened: boolean) {
        super("Active web subscription must be cancelled before deletion");
        this.name = "AccountDeletionBlockedError";
        this.portalOpened = portalOpened;
    }
}

/**
 * Deletion was refused before calling the API: the store subscription
 * check failed (the store SDK rejected). Carries nothing of that failure.
 */
export class AccountDeletionCheckFailedError extends Error {
    readonly _tag = "AccountDeletionCheckFailedError" as const;

    constructor() {
        super("Store subscription check failed before deletion");
        this.name = "AccountDeletionCheckFailedError";
    }
}

/**
 * Opens the row-origin Sign out / Delete account confirmations. Both are
 * nondismissible ModalStore entries focused on Cancel. Delete success toasts
 * “Account deleted”; a refused or failed deletion stays inline in the modal.
 */
export function useAccountConfirmations({
    signOut,
    deleteAccount,
    method,
}: {
    readonly signOut: () => Promise<void>;
    /** Its outcome decides whether “Account deleted” is shown (`AccountConfirmOutcome`). */
    readonly deleteAccount: () => Promise<AccountConfirmOutcome>;
    readonly method: HostedAccountSignInMethod | null;
}): {
    readonly confirmSignOut: (source: View | null) => void;
    readonly confirmDelete: (source: View | null) => void;
} {
    const { t } = useTranslation();
    const { openModal, isOpen } = useModal();
    const { showToast } = useToast();
    const opening = React.useRef(false);
    const latest = React.useRef({ signOut, deleteAccount });
    latest.current = { signOut, deleteAccount };

    const open = React.useCallback(
        async (
            sourceNode: View | null,
            build: (source: ModalSourceRect | null) => void,
        ) => {
            // One app modal at a time: ignore repeat taps while one opens.
            if (opening.current || isOpen) return;
            opening.current = true;
            try {
                build(await measureModalSource(sourceNode));
            } finally {
                opening.current = false;
            }
        },
        [isOpen],
    );

    const confirmSignOut = React.useCallback(
        (sourceNode: View | null) =>
            void open(sourceNode, (source) =>
                openModal(
                    <AccountConfirmModal
                        testID="account-signout-dialog"
                        confirmTestID="account-signout-confirm"
                        cancelTestID="account-signout-cancel"
                        title={t("ACCOUNT_SIGN_OUT_CONFIRM_TITLE_I18N.string")}
                        body={t(signOutBodyKey(method))}
                        confirmLabel={t("SIGN_OUT_I18N.string")}
                        confirmVariant="primary"
                        cancelOnBack
                        source={source}
                        onConfirm={() =>
                            latest.current
                                .signOut()
                                .then(() => ACCOUNT_CONFIRM_COMPLETED)
                        }
                        failureMessage={() =>
                            t("ACCOUNT_SIGN_OUT_FAILED_I18N.string")
                        }
                    />,
                    {
                        dismissible: false,
                        initialFocusTestID: "account-signout-cancel",
                    },
                ),
            ),
        [method, open, openModal, t],
    );

    const confirmDelete = React.useCallback(
        (sourceNode: View | null) =>
            void open(sourceNode, (source) =>
                openModal(
                    <AccountConfirmModal
                        testID="account-delete-dialog"
                        confirmTestID="account-delete-confirm"
                        cancelTestID="account-delete-cancel"
                        title={t("ACCOUNT_DELETE_CONFIRM_TITLE_I18N.string")}
                        body={t("ACCOUNT_DELETE_CONFIRM_BODY_I18N.string")}
                        confirmLabel={t("DELETE_ACCOUNT_I18N.string")}
                        confirmVariant="danger"
                        source={source}
                        onConfirm={() => latest.current.deleteAccount()}
                        failureMessage={(error) =>
                            !(error instanceof AccountDeletionBlockedError)
                                ? t("ACCOUNT_DELETE_FAILED_I18N.string")
                                : error.portalOpened
                                  ? t(
                                        "ACCOUNT_DELETE_WEB_SUBSCRIPTION_I18N.string",
                                    )
                                  : t(
                                        "ACCOUNT_DELETE_WEB_SUBSCRIPTION_NO_PORTAL_I18N.string",
                                    )
                        }
                        onSucceeded={() =>
                            showToast(t("ACCOUNT_DELETED_I18N.string"))
                        }
                    />,
                    {
                        dismissible: false,
                        initialFocusTestID: "account-delete-cancel",
                    },
                ),
            ),
        [open, openModal, showToast, t],
    );

    return { confirmSignOut, confirmDelete };
}
