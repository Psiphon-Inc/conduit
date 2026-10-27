import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";

import {
    useAppAppearance,
    useAppearanceStyles,
} from "@/src/appearance/AppAppearance";
import { Button } from "@/src/components/ui/Button";
import { palette } from "@/src/styles";

/**
 * Reusable restart consent; pending work blocks duplicate confirmation and
 * cancellation. `screen` is the Settings full-screen form; `dialog` renders the
 * same consent inside a centred modal panel (Home release-to-apply controls).
 */
export function RestartConfirmation({
    onConfirm,
    onCancel,
    pending = false,
    layout = "screen",
}: {
    onConfirm: () => void;
    onCancel: () => void;
    pending?: boolean;
    layout?: "screen" | "dialog";
}) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    if (layout === "dialog") {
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
            </View>
        );
    }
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
