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

/**
 * Account confirm modal (Figma `1427:9582`): centred glass panel grown out of
 * the tapped row, title, body and pinned actions (confirm, then Outline
 * Cancel). Opened as a nondismissible ModalStore entry, so the scrim does
 * nothing, and Escape/Android Back do nothing either unless `cancelOnBack`
 * (Sign out) makes them Cancel while idle; initial focus is Cancel, so Enter
 * never confirms implicitly. Once closing starts no confirm can run. Confirming shows loading for at least 400ms, blocks duplicate
 * submits and hides Cancel; success closes the panel (then `onSucceeded`,
 * only while the outcome's feedback is still owned), an owned failure (or
 * a rejection) stays inline and the action can be retried; an action
 * whose owner went away, or whose failure is no longer owned, closes the
 * panel without feedback.
 */
/**
 * What a confirmed action reports to its dialog: `completed` or `failed`
 * (shown inline, retryable), each with the check whether its feedback
 * still belongs on screen when the dialog publishes it, after the minimum
 * pending time; or `owner_gone` (the screen, session or link it was
 * confirmed for is gone). Feedback no longer owned is dropped: the
 * dialog closes without saying anything.
 */
export type AccountConfirmOutcome =
    | { readonly kind: "completed"; readonly isFeedbackOwned: () => boolean }
    | {
          readonly kind: "failed";
          readonly error: unknown;
          readonly isFeedbackOwned: () => boolean;
      }
    | { readonly kind: "owner_gone" };

const always = () => true;

/** A completed action whose feedback always belongs on screen. */
export const ACCOUNT_CONFIRM_COMPLETED: AccountConfirmOutcome = {
    kind: "completed",
    isFeedbackOwned: always,
};

export function AccountConfirmModal({
    testID,
    confirmTestID,
    cancelTestID,
    title,
    body,
    confirmLabel,
    confirmVariant,
    source,
    onConfirm,
    failureMessage,
    onSucceeded,
    cancelOnBack = false,
}: {
    readonly testID: string;
    readonly confirmTestID: string;
    /** Also the initial-focus target passed to ModalStore. */
    readonly cancelTestID: string;
    readonly title: string;
    readonly body: string;
    readonly confirmLabel: string;
    /** Figma Primary (Sign out) or Danger (Delete account). */
    readonly confirmVariant: "primary" | "danger";
    readonly source: ModalSourceRect | null;
    readonly onConfirm: () => Promise<AccountConfirmOutcome>;
    readonly failureMessage: (error: unknown) => string;
    readonly onSucceeded?: () => void;
    /** Android Back / web Escape cancel while idle (Sign out); never while pending. */
    readonly cancelOnBack?: boolean;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { completeModal } = useModal();
    const [pending, setPending] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const submitting = React.useRef(false);
    // Set when closing starts (Cancel, Back): a late confirm press is ignored.
    const closed = React.useRef(false);
    const mounted = React.useRef(true);
    React.useEffect(
        () => () => {
            mounted.current = false;
        },
        [],
    );

    const confirm = async (close: () => void) => {
        if (submitting.current || closed.current) return;
        submitting.current = true;
        setPending(true);
        setError(null);
        let outcome: AccountConfirmOutcome;
        try {
            outcome = await settleAfterMinimum(
                onConfirm,
                ACCOUNT_MINIMUM_PENDING_MS,
            );
        } catch (failure) {
            outcome = {
                kind: "failed",
                error: failure,
                isFeedbackOwned: always,
            };
        }
        if (outcome.kind === "failed" && outcome.isFeedbackOwned()) {
            submitting.current = false;
            if (!mounted.current) return;
            setPending(false);
            setError(failureMessage(outcome.error));
            return;
        }
        // Stay pending (Cancel hidden, confirm busy) through the close morph.
        close();
        // Published only while it still belongs to whoever is on screen.
        if (outcome.kind === "completed" && outcome.isFeedbackOwned()) {
            onSucceeded?.();
        }
    };

    return (
        <MorphModalPanel
            source={source}
            dismissible={false}
            onDismissed={completeModal}
            onCloseStart={() => {
                closed.current = true;
            }}
            onRequestClose={
                cancelOnBack && !pending ? (close) => close() : undefined
            }
            accessibilityLabel={title}
            testID={testID}
            actions={(close) => (
                <View style={{ gap: 10, paddingTop: 8 }}>
                    {confirmVariant === "danger" ? (
                        <Button
                            variant="destructive"
                            testID={confirmTestID}
                            label={confirmLabel}
                            loading={pending}
                            onPress={() => void confirm(close)}
                        />
                    ) : (
                        <Button
                            testID={confirmTestID}
                            label={confirmLabel}
                            loading={pending}
                            onPress={() => void confirm(close)}
                        />
                    )}
                    {pending ? null : (
                        <Button
                            testID={cancelTestID}
                            variant="secondary"
                            label={t("CANCEL_I18N.string")}
                            onPress={close}
                        />
                    )}
                </View>
            )}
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
                    <Text
                        style={{
                            fontFamily: "JuraMedium",
                            fontSize: 15,
                            lineHeight: 22,
                            color: skin.home.text,
                        }}
                    >
                        {body}
                    </Text>
                    {error ? (
                        <Text
                            testID={`${testID}-error`}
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
