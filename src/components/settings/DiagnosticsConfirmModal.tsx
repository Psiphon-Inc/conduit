import React from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useModal } from "@/src/components/ModalStore";
import {
    type ModalSourceRect,
    MorphModalPanel,
    measureModalSource,
} from "@/src/components/home/MorphModalPanel";
import { Button } from "@/src/components/ui/Button";
import { useToast } from "@/src/components/ui/Toast";
import type { DiagnosticsSendResult } from "@/src/inproxy/types";

/** Loading never flashes (shared feature-screen acceptance). */
export const DIAGNOSTICS_MINIMUM_PENDING_MS = 400;

async function atLeast<T>(work: Promise<T>, minimumMs: number): Promise<T> {
    const [value] = await Promise.all([
        work,
        new Promise((resolve) => setTimeout(resolve, minimumMs)),
    ]);
    return value;
}

/**
 * S12 confirm (Figma `1469:6659`, set `1427:9582`): centred glass panel grown
 * from the Send Diagnostic row; “Send diagnostic info?”, body, Send
 * (Primary) and Cancel (Outline). Nondismissible entry: the scrim does
 * nothing; Back/Escape cancel only while idle; initial focus Cancel. Send
 * shows Loading (Cancel hidden, ≥400ms, no duplicate send) until the real
 * result arrives from `send` (FeedbackWorker observation), then closes and
 * hands the result to `onResult`. `autoStart` (toast Try again) begins
 * sending at once.
 */
export function DiagnosticsConfirmModal({
    source,
    send,
    onResult,
    autoStart = false,
}: {
    readonly source: ModalSourceRect | null;
    readonly send: () => Promise<DiagnosticsSendResult>;
    readonly onResult: (result: DiagnosticsSendResult) => void;
    readonly autoStart?: boolean;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { completeModal } = useModal();
    const [pending, setPending] = React.useState(false);
    const started = React.useRef(false);
    const closed = React.useRef(false);

    const start = React.useCallback(
        async (close: () => void) => {
            if (started.current || closed.current) return;
            started.current = true;
            setPending(true);
            let result: DiagnosticsSendResult;
            try {
                result = await atLeast(send(), DIAGNOSTICS_MINIMUM_PENDING_MS);
            } catch {
                result = "failed";
            }
            // Stay pending (Cancel hidden, Send busy) through the close morph.
            close();
            onResult(result);
        },
        [onResult, send],
    );

    const autoStartClose = React.useRef<(() => void) | null>(null);
    React.useEffect(() => {
        if (autoStart && autoStartClose.current)
            void start(autoStartClose.current);
    }, [autoStart, start]);

    return (
        <MorphModalPanel
            source={source}
            dismissible={false}
            onDismissed={completeModal}
            onCloseStart={() => {
                closed.current = true;
            }}
            onRequestClose={!pending ? (close) => close() : undefined}
            accessibilityLabel={t("DIAGNOSTICS_CONFIRM_TITLE_I18N.string")}
            testID="diagnostics-dialog"
            actions={(close) => {
                autoStartClose.current = close;
                return (
                    <View style={{ gap: 10, paddingTop: 8 }}>
                        <Button
                            testID="diagnostics-send"
                            label={t("DIAGNOSTICS_SEND_I18N.string")}
                            loading={pending}
                            onPress={() => void start(close)}
                        />
                        {pending ? null : (
                            <Button
                                testID="diagnostics-cancel"
                                variant="secondary"
                                label={t("CANCEL_I18N.string")}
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
                        {t("DIAGNOSTICS_CONFIRM_TITLE_I18N.string")}
                    </Text>
                    <Text
                        style={{
                            fontFamily: "JuraMedium",
                            fontSize: 15,
                            lineHeight: 22,
                            color: skin.home.text,
                        }}
                    >
                        {t("DIAGNOSTICS_CONFIRM_BODY_I18N.string")}
                    </Text>
                </View>
            )}
        </MorphModalPanel>
    );
}

/** Result → toast copy; only a failure offers Try again. */
export function diagnosticsToast(result: DiagnosticsSendResult): {
    readonly messageKey: string;
    readonly retry: boolean;
} {
    switch (result) {
        case "sent":
            return { messageKey: "DIAGNOSTICS_SENT_I18N.string", retry: false };
        case "queued":
            return {
                messageKey: "DIAGNOSTICS_QUEUED_I18N.string",
                retry: false,
            };
        case "failed":
            return {
                messageKey: "DIAGNOSTICS_FAILED_I18N.string",
                retry: true,
            };
        case "unavailable":
            return {
                messageKey: "DIAGNOSTICS_UNAVAILABLE_I18N.string",
                retry: false,
            };
    }
}

/**
 * Settings › Send Diagnostic: confirm → Loading → toast with the observed
 * result (“Diagnostic info sent” only after FeedbackWorker succeeded);
 * failure toasts “Couldn’t send diagnostic info” with Try again, which
 * reopens the confirm already sending. One app modal at a time.
 */
export function useDiagnosticsAction(
    send: () => Promise<DiagnosticsSendResult>,
): (sourceNode: View | null, options?: { autoStart?: boolean }) => void {
    const { t } = useTranslation();
    const { openModal, isOpen } = useModal();
    const { showToast } = useToast();
    const opening = React.useRef(false);
    const sendRef = React.useRef(send);
    sendRef.current = send;
    const sourceRef = React.useRef<View | null>(null);

    const open = React.useCallback(
        async (sourceNode: View | null, options?: { autoStart?: boolean }) => {
            if (opening.current || isOpen) return;
            opening.current = true;
            sourceRef.current = sourceNode;
            try {
                const source = await measureModalSource(sourceNode);
                openModal(
                    <DiagnosticsConfirmModal
                        source={source}
                        autoStart={options?.autoStart}
                        send={() => sendRef.current()}
                        onResult={(result) => {
                            const toast = diagnosticsToast(result);
                            showToast(
                                t(toast.messageKey),
                                toast.retry
                                    ? {
                                          action: {
                                              label: t("TRY_AGAIN_I18N.string"),
                                              onPress: () =>
                                                  void openRef.current(
                                                      sourceRef.current,
                                                      { autoStart: true },
                                                  ),
                                          },
                                      }
                                    : undefined,
                            );
                        }}
                    />,
                    {
                        dismissible: false,
                        initialFocusTestID: "diagnostics-cancel",
                    },
                );
            } finally {
                opening.current = false;
            }
        },
        [isOpen, openModal, showToast, t],
    );
    const openRef = React.useRef(open);
    openRef.current = open;
    return React.useCallback(
        (sourceNode, options) => void open(sourceNode, options),
        [open],
    );
}
