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
// Desktop handoff (W3) pauses on `/hosted-setup` and `/account`, composed
// from the Cloud setup frame like the rest of the setup flow (Figma S3
// `1469:6634`); no dedicated Figma frames exist yet (design review pending).
import { useTranslation } from "react-i18next";

import {
    CloudSetupCard,
    CloudSetupCardText,
} from "@/src/components/CloudSetupFrame";
import {
    ActionButton,
    HostedSetupMessageStep,
} from "@/src/components/HostedSetupSections";

/**
 * `from=desktop` with a missing or malformed account hint: the handoff
 * can't be checked, so it stops here (never silently dropped). The close ×
 * leaves to the ordinary web app.
 */
export function DesktopHandoffInvalidStep({
    onClose,
}: {
    readonly onClose: () => void;
}) {
    const { t } = useTranslation();
    return (
        <HostedSetupMessageStep
            testID="desktop-handoff-invalid"
            title={t("DESKTOP_HANDOFF_INVALID_TITLE_I18N.string")}
            body={t("DESKTOP_HANDOFF_INVALID_BODY_I18N.string")}
            onClose={onClose}
        />
    );
}

/**
 * The browser is signed in to a different account than the desktop that
 * opened the page: the handoff pauses with Switch account (sign out here,
 * sign in, check again) and Cancel (leave to the ordinary web page).
 */
export function DesktopAccountMismatchStep({
    maskedEmail,
    pending,
    onSwitchAccount,
    onCancel,
}: {
    readonly maskedEmail: string | null;
    readonly pending: boolean;
    readonly onSwitchAccount: () => void;
    readonly onCancel: () => void;
}) {
    const { t } = useTranslation();
    return (
        <HostedSetupMessageStep
            testID="desktop-handoff-mismatch"
            title={t("DESKTOP_HANDOFF_MISMATCH_TITLE_I18N.string")}
            body={t("DESKTOP_HANDOFF_MISMATCH_BODY_I18N.string")}
            onClose={onCancel}
            footer={
                <>
                    <ActionButton
                        testID="desktop-handoff-switch-account"
                        label={t("DESKTOP_HANDOFF_SWITCH_ACCOUNT_I18N.string")}
                        onPress={onSwitchAccount}
                        disabled={pending}
                        variant="primary"
                    />
                    <ActionButton
                        testID="desktop-handoff-cancel"
                        label={t("CANCEL_I18N.string")}
                        onPress={onCancel}
                        disabled={pending}
                        variant="outline"
                    />
                </>
            }
        >
            {maskedEmail ? (
                <CloudSetupCard>
                    <CloudSetupCardText testID="desktop-handoff-browser-account">
                        {t("DESKTOP_HANDOFF_BROWSER_ACCOUNT_I18N.string", {
                            email: maskedEmail,
                        })}
                    </CloudSetupCardText>
                </CloudSetupCard>
            ) : null}
        </HostedSetupMessageStep>
    );
}
