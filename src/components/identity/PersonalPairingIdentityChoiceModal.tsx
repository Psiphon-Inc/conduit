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
import { Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useModal } from "@/src/components/ModalStore";
import {
    ACCOUNT_MINIMUM_PENDING_MS,
    settleAfterMinimum,
} from "@/src/components/account/accountModel";
import {
    type ModalSourceRect,
    MorphModalPanel,
} from "@/src/components/home/MorphModalPanel";
import { Button } from "@/src/components/ui/Button";
import { useToast } from "@/src/components/ui/Toast";
import {
    useInproxyCurrentCommonConnectedClients,
    useInproxyCurrentPersonalConnectedClients,
    useInproxyStatus,
} from "@/src/inproxy/hooks";
import {
    PersonalPairingIdentityChoiceError,
    type PersonalPairingKeepOutcome,
} from "@/src/pairing/identitySync";

export const IDENTITY_CHOICE_TEST_ID = "identity-choice";
export const IDENTITY_CHOICE_LATER_TEST_ID = "identity-choice-later";
const DEFAULT_RETRY_AFTER_SECONDS = 60;

/** What the open Choice currently allows; live (a `409`/`404` updates it). */
export interface PersonalPairingIdentityChoiceView {
    readonly keepAvailable: boolean;
    readonly accountLinkChanged: boolean;
    /** Bumps when a `409` re-evaluation changed the account's link. */
    readonly revision: number;
}

/** Inline failure copy; never a toast (failure stays in the modal, retryable). */
export function identityChoiceFailureKey(error: unknown): string {
    if (!(error instanceof PersonalPairingIdentityChoiceError))
        return "IDENTITY_CHOICE_FAILED_I18N.string";
    switch (error.reason) {
        case "rate-limited":
            return "IDENTITY_CHOICE_RATE_LIMITED_I18N.string";
        case "unsupported":
            return "IDENTITY_CHOICE_KEEP_UNAVAILABLE_I18N.string";
        case "storage":
            return "IDENTITY_CHOICE_NOT_SAVED_I18N.string";
        case "not-acknowledged":
            return "IDENTITY_CHOICE_NOT_CONFIRMED_I18N.string";
        case "stale":
        case "request-failed":
            return "IDENTITY_CHOICE_FAILED_I18N.string";
    }
}

/**
 * Device/account pairing Choice: shown only when the account holds a
 * different pairing ID and this phone's link was used. Centred glass panel in
 * ModalStore; not destructive. Idle, the scrim, Escape and Android Back mean
 * “Decide later”; while a request is pending nothing dismisses it and
 * duplicate taps are blocked (400 ms minimum loading). Failures stay inline
 * and retryable; success closes and toasts. `choice` null (signed out,
 * account changed) closes it without a toast. Initial focus is “Decide
 * later”, so Enter never commits implicitly.
 */
export function PersonalPairingIdentityChoiceModal({
    source = null,
    choice,
    onUseAccountLink,
    onKeepDeviceLink,
    onDecideLater,
}: {
    readonly source?: ModalSourceRect | null;
    readonly choice: PersonalPairingIdentityChoiceView | null;
    /** Resolves once native readback acknowledges the account's ID. */
    readonly onUseAccountLink: () => Promise<void>;
    readonly onKeepDeviceLink: () => Promise<PersonalPairingKeepOutcome>;
    readonly onDecideLater: () => void;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { completeModal } = useModal();
    const { showToast } = useToast();
    const { data: status } = useInproxyStatus();
    const { data: publicConnected } = useInproxyCurrentCommonConnectedClients();
    const { data: personalConnected } =
        useInproxyCurrentPersonalConnectedClients();
    const restartDisconnectsPeers =
        status === "RUNNING" && publicConnected + personalConnected > 0;
    const [pending, setPending] = React.useState<"account" | "keep" | null>(
        null,
    );
    const [error, setError] = React.useState<string | null>(null);
    const [keepBlocked, setKeepBlocked] = React.useState(false);
    const submitting = React.useRef(false);
    const succeeded = React.useRef(false);
    const closed = React.useRef(false);
    const mounted = React.useRef(true);
    const closeRef = React.useRef<(() => void) | null>(null);
    const blockTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    React.useEffect(
        () => () => {
            mounted.current = false;
            if (blockTimer.current) clearTimeout(blockTimer.current);
        },
        [],
    );

    // The prompt is gone (sign-out, account change): close without a toast.
    React.useEffect(() => {
        if (choice == null && !succeeded.current) closeRef.current?.();
    }, [choice]);

    const keepAvailable = choice?.keepAvailable ?? false;
    // A new account link (409) clears an outdated failure.
    const revision = choice?.revision ?? 0;
    React.useEffect(() => {
        if (revision > 0) setError(null);
    }, [revision]);

    const run = async (
        option: "account" | "keep",
        operation: () => Promise<"done" | "choose-again">,
        close: () => void,
    ) => {
        if (submitting.current || closed.current) return;
        submitting.current = true;
        setPending(option);
        setError(null);
        let result: "done" | "choose-again";
        try {
            result = await settleAfterMinimum(
                operation,
                ACCOUNT_MINIMUM_PENDING_MS,
            );
        } catch (failure) {
            submitting.current = false;
            if (!mounted.current) return;
            setPending(null);
            if (
                failure instanceof PersonalPairingIdentityChoiceError &&
                failure.reason === "stale"
            ) {
                close();
                return;
            }
            if (
                failure instanceof PersonalPairingIdentityChoiceError &&
                failure.reason === "rate-limited"
            ) {
                // Keep becomes available again after `retry_after_seconds`.
                setKeepBlocked(true);
                if (blockTimer.current) clearTimeout(blockTimer.current);
                blockTimer.current = setTimeout(
                    () => {
                        if (mounted.current) setKeepBlocked(false);
                    },
                    Math.max(
                        1,
                        failure.retryAfterSeconds ??
                            DEFAULT_RETRY_AFTER_SECONDS,
                    ) * 1000,
                );
            }
            setError(t(identityChoiceFailureKey(failure)));
            return;
        }
        submitting.current = false;
        if (!mounted.current) return;
        if (result === "choose-again") {
            setPending(null);
            return;
        }
        succeeded.current = true;
        // Stay pending (buttons busy) through the close morph.
        close();
        showToast(
            t(
                option === "account"
                    ? "IDENTITY_CHOICE_ACCOUNT_TOAST_I18N.string"
                    : "IDENTITY_CHOICE_KEEP_TOAST_I18N.string",
            ),
        );
    };

    const title = t("IDENTITY_CHOICE_TITLE_I18N.string");
    const textStyle = {
        fontFamily: "JuraMedium",
        fontSize: 15,
        lineHeight: 22,
        color: skin.home.text,
    } as const;
    const headingStyle = {
        fontFamily: "JuraBold",
        fontSize: 16,
        lineHeight: 22,
        color: skin.home.text,
    } as const;
    const notice = !keepAvailable
        ? t("IDENTITY_CHOICE_KEEP_UNAVAILABLE_I18N.string")
        : choice?.accountLinkChanged
          ? t("IDENTITY_CHOICE_CHANGED_I18N.string")
          : null;

    return (
        <MorphModalPanel
            source={source}
            dismissible={pending == null}
            onDismissed={completeModal}
            onCloseStart={() => {
                closed.current = true;
                // Any close other than a success leaves the Choice unresolved.
                if (!succeeded.current) onDecideLater();
            }}
            accessibilityLabel={title}
            testID={IDENTITY_CHOICE_TEST_ID}
            actions={(close) => {
                closeRef.current = close;
                return (
                    <View style={{ gap: 10, paddingTop: 8 }}>
                        <Button
                            testID="identity-choice-account"
                            variant="secondary"
                            label={t(
                                "IDENTITY_CHOICE_ACCOUNT_LABEL_I18N.string",
                            )}
                            loading={pending === "account"}
                            disabled={pending === "keep"}
                            onPress={() =>
                                void run(
                                    "account",
                                    async () => {
                                        await onUseAccountLink();
                                        return "done";
                                    },
                                    close,
                                )
                            }
                        />
                        <Button
                            testID="identity-choice-keep"
                            variant="secondary"
                            label={t("IDENTITY_CHOICE_KEEP_LABEL_I18N.string")}
                            loading={pending === "keep"}
                            disabled={
                                !keepAvailable ||
                                keepBlocked ||
                                pending === "account"
                            }
                            onPress={() =>
                                void run(
                                    "keep",
                                    async () =>
                                        (await onKeepDeviceLink()) === "kept"
                                            ? "done"
                                            : "choose-again",
                                    close,
                                )
                            }
                        />
                        {pending ? null : (
                            <Button
                                testID={IDENTITY_CHOICE_LATER_TEST_ID}
                                variant="ghost"
                                label={t(
                                    "IDENTITY_CHOICE_LATER_LABEL_I18N.string",
                                )}
                                onPress={close}
                            />
                        )}
                    </View>
                );
            }}
        >
            {() => (
                <View style={{ gap: 12 }}>
                    <Text
                        accessibilityRole="header"
                        style={{
                            fontFamily: "JuraBold",
                            fontSize: 22,
                            lineHeight: 28,
                            color: skin.home.text,
                        }}
                    >
                        {title}
                    </Text>
                    <Text style={textStyle}>
                        {t("IDENTITY_CHOICE_BODY_I18N.string")}
                    </Text>
                    <View style={{ gap: 4 }}>
                        <Text style={headingStyle}>
                            {t("IDENTITY_CHOICE_ACCOUNT_LABEL_I18N.string")}
                        </Text>
                        <Text style={textStyle}>
                            {t("IDENTITY_CHOICE_ACCOUNT_DETAIL_I18N.string")}
                        </Text>
                        {restartDisconnectsPeers ? (
                            <Text
                                testID={`${IDENTITY_CHOICE_TEST_ID}-restart`}
                                style={textStyle}
                            >
                                {t("IDENTITY_CHOICE_RESTART_NOTE_I18N.string")}
                            </Text>
                        ) : null}
                    </View>
                    <View style={{ gap: 4 }}>
                        <Text style={headingStyle}>
                            {t("IDENTITY_CHOICE_KEEP_LABEL_I18N.string")}
                        </Text>
                        <Text style={textStyle}>
                            {t("IDENTITY_CHOICE_KEEP_DETAIL_I18N.string")}
                        </Text>
                    </View>
                    <Text style={textStyle}>
                        {t("IDENTITY_CHOICE_LATER_DETAIL_I18N.string")}
                    </Text>
                    {notice && notice !== error ? (
                        <Text
                            testID={`${IDENTITY_CHOICE_TEST_ID}-notice`}
                            accessibilityLiveRegion="polite"
                            style={textStyle}
                        >
                            {notice}
                        </Text>
                    ) : null}
                    {error ? (
                        <Text
                            testID={`${IDENTITY_CHOICE_TEST_ID}-error`}
                            accessibilityRole="alert"
                            accessibilityLiveRegion="polite"
                            style={{
                                fontFamily: "JuraMedium",
                                fontSize: 14,
                                lineHeight: 20,
                                color: skin.home.errorText,
                            }}
                        >
                            {error}
                        </Text>
                    ) : null}
                </View>
            )}
        </MorphModalPanel>
    );
}
