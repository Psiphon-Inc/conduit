import React from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useModal } from "@/src/components/ModalStore";
import { MorphModalPanel } from "@/src/components/home/MorphModalPanel";
import { Button } from "@/src/components/ui/Button";

export const QUIET_HOURS_DISCARD_DIALOG_TEST_ID = "quiet-hours-discard-dialog";
export const QUIET_HOURS_DISCARD_TEST_ID = "quiet-hours-discard";
export const QUIET_HOURS_KEEP_EDITING_TEST_ID = "quiet-hours-keep-editing";

export interface QuietHoursDiscardChoice {
    /** Leave the page without applying the staged changes. */
    readonly onDiscard: () => void;
    /** Stay on the page with the staged changes. */
    readonly onKeepEditing: () => void;
}

/**
 * “Discard changes?” when leaving the Quiet hours page with staged changes
 * that Done has not applied. The app's confirm pattern (`AccountConfirmModal`,
 * `PairingResetConfirm`): centred MorphModalPanel in a nondismissible
 * ModalStore entry, title + body, pinned actions — Discard (Danger) then
 * Keep editing (Outline), initial focus Keep editing. Scrim does nothing;
 * Android Back / Escape keep editing, so the safe choice is the default.
 * Each choice runs once, when the close starts.
 */
function QuietHoursDiscardConfirm({
    onDiscard,
    onKeepEditing,
}: QuietHoursDiscardChoice) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const { completeModal } = useModal();
    const chosen = React.useRef(false);
    const choose = (close: () => void, choice: () => void) => {
        if (chosen.current) return;
        chosen.current = true;
        close();
        choice();
    };
    const title = t("QUIET_HOURS_DISCARD_TITLE_I18N.string");
    return (
        <MorphModalPanel
            dismissible={false}
            onDismissed={completeModal}
            onRequestClose={(close) => choose(close, onKeepEditing)}
            accessibilityLabel={title}
            testID={QUIET_HOURS_DISCARD_DIALOG_TEST_ID}
            actions={(close) => (
                <View style={{ gap: 10, paddingTop: 8 }}>
                    <Button
                        variant="destructive"
                        testID={QUIET_HOURS_DISCARD_TEST_ID}
                        label={t("QUIET_HOURS_DISCARD_I18N.string")}
                        onPress={() => choose(close, onDiscard)}
                    />
                    <Button
                        variant="secondary"
                        testID={QUIET_HOURS_KEEP_EDITING_TEST_ID}
                        label={t("QUIET_HOURS_KEEP_EDITING_I18N.string")}
                        onPress={() => choose(close, onKeepEditing)}
                    />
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
                        {t("QUIET_HOURS_DISCARD_BODY_I18N.string")}
                    </Text>
                </View>
            )}
        </MorphModalPanel>
    );
}

/**
 * Opens the discard confirmation; one at a time. A request while any app
 * modal is open keeps editing (that modal owns Back and hides the tab bar,
 * so a leave cannot normally be requested then).
 */
export function useQuietHoursDiscardConfirmation(): {
    readonly confirmDiscard: (choice: QuietHoursDiscardChoice) => void;
} {
    const { openModal, isOpen } = useModal();
    const confirmDiscard = React.useCallback(
        (choice: QuietHoursDiscardChoice) => {
            if (isOpen) {
                choice.onKeepEditing();
                return;
            }
            openModal(<QuietHoursDiscardConfirm {...choice} />, {
                dismissible: false,
                initialFocusTestID: QUIET_HOURS_KEEP_EDITING_TEST_ID,
            });
        },
        [isOpen, openModal],
    );
    return { confirmDiscard };
}
