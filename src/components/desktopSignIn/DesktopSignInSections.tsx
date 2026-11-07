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
// Desktop sign-in (W1/W2/W6) and desktop handoff (W3/W4) screens, composed
// from the Cloud setup frame (Figma S3 `1469:6634`, sign in `1453:6029`):
// title, glass card, notices and actions at the bottom. No dedicated Figma
// frames exist yet (design review pending), so nothing here is a new
// component: only the setup frame, card, notice and setup buttons.
import React from "react";
import { useTranslation } from "react-i18next";
import { Text } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    CloudSetupCard,
    CloudSetupCardText,
    CloudSetupFrame,
    CloudSetupSmallPrint,
} from "@/src/components/CloudSetupFrame";
import {
    ActionButton,
    type HostedSetupStatusMessage,
    StatusText,
} from "@/src/components/HostedSetupSections";

function StatusMessageList({
    messages,
}: {
    readonly messages: readonly HostedSetupStatusMessage[];
}) {
    return (
        <>
            {messages.map((message) => (
                <StatusText
                    key={`${message.testID ?? ""}:${message.text}`}
                    testID={message.testID}
                >
                    {message.text}
                </StatusText>
            ))}
        </>
    );
}

/**
 * A desktop page that only informs (invalid link, stalled hand-off, W2
 * results, invalid desktop handoff): title and body on the setup glass card,
 * with optional actions. No close ×: there is nothing in the browser to go
 * back to; the person returns to the desktop app.
 */
export function DesktopNoticeStep({
    testID,
    title,
    body,
    footer,
}: {
    readonly testID: string;
    readonly title: string;
    readonly body: string;
    readonly footer?: React.ReactNode;
}) {
    return (
        <CloudSetupFrame testID={testID} title={title} footer={footer}>
            <CloudSetupCard>
                <CloudSetupCardText testID={`${testID}-body`}>
                    {body}
                </CloudSetupCardText>
            </CloudSetupCard>
        </CloudSetupFrame>
    );
}

/**
 * W1 confirmation: “Continue to Conduit for desktop as d•••@…” with
 * Continue (or Try again after an error), Use a different account and
 * Cancel. Continue is the normal browser flow's explicit click, not an
 * authorization boundary (HCB accepts any valid bearer, D29).
 */
export function DesktopSignInConfirmStep({
    maskedEmail,
    retry,
    pending,
    statusMessages,
    onContinue,
    onUseDifferentAccount,
    onCancel,
}: {
    readonly maskedEmail: string | null;
    /** After an error the primary action reads “Try again”. */
    readonly retry: boolean;
    readonly pending: boolean;
    readonly statusMessages: readonly HostedSetupStatusMessage[];
    readonly onContinue: () => void;
    readonly onUseDifferentAccount: () => void;
    readonly onCancel: () => void;
}) {
    const { t } = useTranslation();
    return (
        <CloudSetupFrame
            testID="desktop-sign-in-confirm"
            title={t("DESKTOP_SIGN_IN_TITLE_I18N.string")}
            footer={
                <>
                    <StatusMessageList messages={statusMessages} />
                    <ActionButton
                        testID="desktop-sign-in-continue"
                        label={
                            retry
                                ? t("TRY_AGAIN_I18N.string")
                                : t("CONTINUE_I18N.string")
                        }
                        onPress={onContinue}
                        disabled={pending}
                        variant="primary"
                    />
                    <ActionButton
                        testID="desktop-sign-in-use-different-account"
                        label={t(
                            "DESKTOP_SIGN_IN_USE_DIFFERENT_ACCOUNT_I18N.string",
                        )}
                        onPress={onUseDifferentAccount}
                        disabled={pending}
                        variant="outline"
                    />
                    <ActionButton
                        testID="desktop-sign-in-cancel"
                        label={t("CANCEL_I18N.string")}
                        onPress={onCancel}
                        disabled={pending}
                        variant="outline"
                    />
                </>
            }
        >
            <CloudSetupCard>
                <CloudSetupCardText testID="desktop-sign-in-account">
                    {maskedEmail
                        ? t("DESKTOP_SIGN_IN_CONFIRM_AS_I18N.string", {
                              email: maskedEmail,
                          })
                        : t("DESKTOP_SIGN_IN_CONFIRM_I18N.string")}
                </CloudSetupCardText>
            </CloudSetupCard>
        </CloudSetupFrame>
    );
}

/**
 * W6 manual fallback: the one-time code to paste into Conduit for desktop,
 * its countdown, Copy code and Cancel. `code` is a live credential on the
 * page; fixtures (visual lab) pass a redacted placeholder.
 */
export function DesktopSignInCodeStep({
    code,
    remainingSeconds,
    statusMessages,
    onCopy,
    onCancel,
}: {
    readonly code: string;
    readonly remainingSeconds: number;
    readonly statusMessages: readonly HostedSetupStatusMessage[];
    readonly onCopy: () => void;
    readonly onCancel: () => void;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    return (
        <CloudSetupFrame
            testID="desktop-sign-in-code-step"
            title={t("DESKTOP_SIGN_IN_CODE_TITLE_I18N.string")}
            footer={
                <>
                    <StatusMessageList messages={statusMessages} />
                    <ActionButton
                        testID="desktop-sign-in-copy-code"
                        label={t("DESKTOP_SIGN_IN_COPY_CODE_I18N.string")}
                        onPress={onCopy}
                        variant="primary"
                    />
                    <ActionButton
                        testID="desktop-sign-in-cancel"
                        label={t("CANCEL_I18N.string")}
                        onPress={onCancel}
                        variant="outline"
                    />
                </>
            }
        >
            <CloudSetupCard>
                <CloudSetupCardText>
                    {t("DESKTOP_SIGN_IN_CODE_BODY_I18N.string")}
                </CloudSetupCardText>
                <Text
                    testID="desktop-sign-in-code"
                    selectable
                    style={{
                        fontFamily: "JuraBold",
                        fontSize: 18,
                        lineHeight: 26,
                        color: skin.home.text,
                    }}
                >
                    {code}
                </Text>
                <CloudSetupSmallPrint testID="desktop-sign-in-code-expiry">
                    {t("DESKTOP_SIGN_IN_CODE_EXPIRES_I18N.string", {
                        seconds: remainingSeconds,
                    })}
                </CloudSetupSmallPrint>
            </CloudSetupCard>
        </CloudSetupFrame>
    );
}

/** W6: the shown code expired (60 s); Get a new code reissues for the same attempt. */
export function DesktopSignInCodeExpiredStep({
    pending,
    statusMessages,
    onNewCode,
    onCancel,
}: {
    readonly pending: boolean;
    readonly statusMessages: readonly HostedSetupStatusMessage[];
    readonly onNewCode: () => void;
    readonly onCancel: () => void;
}) {
    const { t } = useTranslation();
    return (
        <DesktopNoticeStep
            testID="desktop-sign-in-code-expired"
            title={t("DESKTOP_SIGN_IN_CODE_EXPIRED_TITLE_I18N.string")}
            body={t("DESKTOP_SIGN_IN_CODE_EXPIRED_BODY_I18N.string")}
            footer={
                <>
                    <StatusMessageList messages={statusMessages} />
                    <ActionButton
                        testID="desktop-sign-in-new-code"
                        label={t("DESKTOP_SIGN_IN_NEW_CODE_I18N.string")}
                        onPress={onNewCode}
                        disabled={pending}
                        variant="primary"
                    />
                    <ActionButton
                        testID="desktop-sign-in-cancel"
                        label={t("CANCEL_I18N.string")}
                        onPress={onCancel}
                        disabled={pending}
                        variant="outline"
                    />
                </>
            }
        />
    );
}

/**
 * W1 “Use a different account” did not finish signing this browser out in
 * time: nothing claims it signed out. Try again waits for the same sign-out
 * (no second one); Cancel returns to Conduit for desktop.
 */
export function DesktopSignInSwitchAccountStuckStep({
    onRetry,
    onCancel,
}: {
    readonly onRetry: () => void;
    readonly onCancel: () => void;
}) {
    const { t } = useTranslation();
    return (
        <DesktopNoticeStep
            testID="desktop-sign-in-switch-stuck"
            title={t("DESKTOP_SIGN_IN_SWITCH_STUCK_TITLE_I18N.string")}
            body={t("DESKTOP_SIGN_IN_SWITCH_STUCK_BODY_I18N.string")}
            footer={
                <>
                    <ActionButton
                        testID="desktop-sign-in-switch-retry"
                        label={t("TRY_AGAIN_I18N.string")}
                        onPress={onRetry}
                        variant="primary"
                    />
                    <ActionButton
                        testID="desktop-sign-in-cancel"
                        label={t("CANCEL_I18N.string")}
                        onPress={onCancel}
                        variant="outline"
                    />
                </>
            }
        />
    );
}
