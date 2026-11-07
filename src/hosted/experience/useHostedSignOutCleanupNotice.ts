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
import { useTranslation } from "react-i18next";

import { useHostedExperienceContext } from "@/src/hosted/experience/context";

/**
 * What a signed-out page shows after a sign-out whose saved sign-in could
 * not be removed (`HostedSignOutCleanup`): the warning and its Try again.
 */
export interface HostedSignOutCleanupNotice {
    readonly message: string;
    readonly retryLabel: string;
    /** A retry is running: Try again is busy (a press would join it). */
    readonly pending: boolean;
    readonly onRetry: () => void;
}

/** The warning as a setup status message (`HostedSetupSignInStep`). */
export function signOutCleanupStatusMessage(
    notice: HostedSignOutCleanupNotice,
): {
    readonly text: string;
    readonly testID: string;
} {
    return { text: notice.message, testID: "hosted-sign-out-cleanup-warning" };
}

/**
 * The provider's sign-out cleanup for the current signed-out session as a
 * page notice, or null (nothing failed, or anyone signed in since). Try
 * again retries only that cleanup (`HostedSignOutCleanup.retry`).
 */
export function useHostedSignOutCleanupNotice(): HostedSignOutCleanupNotice | null {
    const { t } = useTranslation();
    // Pages under test doubles may provide no cleanup at all.
    const cleanup = useHostedExperienceContext().signOutCleanup ?? null;
    if (!cleanup) return null;
    return {
        message: t("HOSTED_SIGN_OUT_SAVED_SIGN_IN_KEPT_I18N.string"),
        retryLabel: t("TRY_AGAIN_I18N.string"),
        pending: cleanup.pending,
        onRetry: () => void cleanup.retry(),
    };
}
