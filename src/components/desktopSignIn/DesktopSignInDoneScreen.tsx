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
import React from "react";
import { useTranslation } from "react-i18next";

import { DesktopNoticeStep } from "@/src/components/desktopSignIn/DesktopSignInSections";
import { useDesktopPagePrivacyMeta } from "@/src/components/desktopSignIn/useDesktopPagePrivacyMeta";
import { resolveDesktopSignInDoneResult } from "@/src/hosted/desktop/desktopSignInDoneResult";

const FAILED_REASON_KEYS = {
    cancelled: "DESKTOP_SIGN_IN_FAILED_CANCELLED_I18N.string",
    timed_out: "DESKTOP_SIGN_IN_FAILED_TIMED_OUT_I18N.string",
    generic: "DESKTOP_SIGN_IN_FAILED_GENERIC_I18N.string",
} as const;

/**
 * W2 `/desktop-sign-in/done`: the static result page the desktop redirects
 * to after its exchange. No hosted calls; `?status=pending` never claims
 * success or opens plans; unknown errors show the generic reason.
 */
export function DesktopSignInDoneScreen({
    search,
}: {
    readonly search: string;
}) {
    useDesktopPagePrivacyMeta();
    const { t } = useTranslation();
    const result = React.useMemo(
        () => resolveDesktopSignInDoneResult(search),
        [search],
    );
    switch (result.kind) {
        case "signed_in":
            return (
                <DesktopNoticeStep
                    testID="desktop-sign-in-done"
                    title={t("DESKTOP_SIGN_IN_DONE_TITLE_I18N.string")}
                    body={t("DESKTOP_SIGN_IN_DONE_BODY_I18N.string")}
                />
            );
        case "pending":
            return (
                <DesktopNoticeStep
                    testID="desktop-sign-in-pending"
                    title={t("DESKTOP_SIGN_IN_PENDING_TITLE_I18N.string")}
                    body={t("DESKTOP_SIGN_IN_PENDING_BODY_I18N.string")}
                />
            );
        case "failed":
            return (
                <DesktopNoticeStep
                    testID="desktop-sign-in-failed"
                    title={t("DESKTOP_SIGN_IN_FAILED_TITLE_I18N.string")}
                    body={t(FAILED_REASON_KEYS[result.reason])}
                />
            );
    }
}
