import { useTranslation } from "react-i18next";
import { Pressable, Text } from "react-native";

import { useAppearanceStyles } from "@/src/appearance/AppAppearance";
import type { RuntimeSettingsSnapshot } from "@/src/inproxy/runtimeSettings";
import { palette } from "@/src/styles";

/**
 * Settings' runtime-settings error line. A storage read failure says settings
 * could not be loaded and offers Try again, which re-reads storage (`reload`)
 * and never saves defaults over the stored values.
 */
export function RuntimeSettingsErrorBanner({
    error,
    onReload,
}: {
    readonly error: RuntimeSettingsSnapshot["error"];
    readonly onReload: () => void;
}) {
    const ss = useAppearanceStyles();
    const { t } = useTranslation();
    if (!error) return null;
    return (
        <>
            <Text
                accessibilityRole="alert"
                style={[ss.bodyFont, { color: palette.red }]}
            >
                {t(
                    error === "invalid"
                        ? "RUNTIME_SETTINGS_INVALID_I18N.string"
                        : error === "load-failed"
                          ? "RUNTIME_SETTINGS_LOAD_FAILED_I18N.string"
                          : "RUNTIME_SETTINGS_FAILED_I18N.string",
                )}
            </Text>
            {error === "load-failed" ? (
                <Pressable
                    testID="settings-runtime-reload"
                    accessibilityRole="button"
                    onPress={onReload}
                    style={[ss.padded]}
                >
                    <Text style={[ss.bodyFont, ss.blackText]}>
                        {t("TRY_AGAIN_I18N.string")}
                    </Text>
                </Pressable>
            ) : null}
        </>
    );
}
