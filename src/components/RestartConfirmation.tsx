import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";

import {
    useAppAppearance,
    useAppearanceStyles,
} from "@/src/appearance/AppAppearance";
import { palette } from "@/src/styles";

/** Reusable restart consent; pending work blocks duplicate confirmation and cancellation. */
export function RestartConfirmation({
    onConfirm,
    onCancel,
    pending = false,
}: {
    onConfirm: () => void;
    onCancel: () => void;
    pending?: boolean;
}) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    return (
        <View style={[ss.flex]}>
            <View
                style={[
                    ss.flex,
                    ss.column,
                    ss.alignCenter,
                    ss.justifyCenter,
                    ss.doubleGap,
                    ss.doublePadded,
                ]}
            >
                <Text style={[ss.blackText, ss.bodyFont]}>
                    {t(
                        "SETTINGS_CHANGE_WILL_RESTART_CONDUIT_DESCRIPTION_I18N.string",
                    )}
                </Text>
                <Text style={[ss.blackText, ss.bodyFont]}>
                    {t("CONFIRM_CHANGES_I18N.string")}
                </Text>
                <View style={[ss.row]}>
                    <Pressable
                        testID="runtime-settings-confirm"
                        disabled={pending}
                        accessibilityState={{
                            disabled: pending,
                            busy: pending,
                        }}
                        style={[
                            ss.padded,
                            ss.rounded10,
                            { backgroundColor: skin.background },
                        ]}
                        onPress={onConfirm}
                    >
                        <Text style={[ss.blackText, ss.bodyFont]}>
                            {t("CONFIRM_I18N.string")}
                        </Text>
                    </Pressable>
                    <Pressable
                        testID="runtime-settings-cancel"
                        disabled={pending}
                        accessibilityState={{ disabled: pending }}
                        style={[
                            ss.padded,
                            ss.rounded10,
                            { backgroundColor: palette.grey },
                        ]}
                        onPress={onCancel}
                    >
                        <Text style={[ss.bodyFont, { color: palette.white }]}>
                            {t("CANCEL_I18N.string")}
                        </Text>
                    </Pressable>
                </View>
            </View>
        </View>
    );
}
