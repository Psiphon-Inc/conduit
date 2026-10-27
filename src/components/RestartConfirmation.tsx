import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { Button } from "@/src/components/ui/Button";

/**
 * Restart consent title and explanation for the shared centred modal panel
 * (`HomeRestartConfirmation`, used by Home, Settings and Quiet hours since
 * ). Its buttons are `RestartConfirmationDialogActions` in the panel's
 * pinned `actions`; pending work blocks duplicate confirmation/cancellation.
 * (The former Settings full-screen `layout="screen"` form was removed in .)
 */
export function RestartConfirmation(_props: { readonly layout: "dialog" }) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    return (
        <View style={{ gap: 16 }}>
            <Text
                accessibilityRole="header"
                style={{
                    fontFamily: "JuraBold",
                    fontSize: 18,
                    lineHeight: 23,
                    color: skin.home.text,
                }}
            >
                {t("CONFIRM_CHANGES_I18N.string")}
            </Text>
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 14,
                    lineHeight: 20,
                    color: skin.home.text,
                }}
            >
                {t(
                    "SETTINGS_CHANGE_WILL_RESTART_CONDUIT_DESCRIPTION_I18N.string",
                )}
            </Text>
        </View>
    );
}

/** Dialog Cancel/Confirm row for a modal panel's pinned `actions` slot. */
export function RestartConfirmationDialogActions({
    onConfirm,
    onCancel,
    pending = false,
}: {
    onConfirm: () => void;
    onCancel: () => void;
    pending?: boolean;
}) {
    const { t } = useTranslation();
    return (
        <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}>
                <Button
                    testID="runtime-settings-cancel"
                    variant="secondary"
                    label={t("CANCEL_I18N.string")}
                    disabled={pending}
                    onPress={onCancel}
                />
            </View>
            <View style={{ flex: 1 }}>
                <Button
                    testID="runtime-settings-confirm"
                    label={t("CONFIRM_I18N.string")}
                    loading={pending}
                    onPress={onConfirm}
                />
            </View>
        </View>
    );
}
