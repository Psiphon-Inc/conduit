import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { SettingsCaption } from "@/src/components/settings/SettingsRows";
import { Button } from "@/src/components/ui/Button";
import type { RuntimeSettingsSnapshot } from "@/src/inproxy/runtimeSettings";

/**
 * Settings › This Device runtime-settings failure, in the opaque APCA-checked
 * danger text (the older banner's `palette.red` does not reach Lc 75 on the
 * glass card). Same strings and `settings-runtime-reload` retry as
 * `RuntimeSettingsErrorBanner`; shown whether or not the section is expanded.
 */
export function RuntimeSettingsNotice({
    error,
    onReload,
}: {
    readonly error: RuntimeSettingsSnapshot["error"];
    readonly onReload: () => void;
}) {
    const { t } = useTranslation();
    if (!error) return null;
    return (
        <View style={{ gap: 8, paddingBottom: 8 }}>
            <SettingsCaption
                testID="settings-runtime-error"
                error
                text={t(
                    error === "invalid"
                        ? "RUNTIME_SETTINGS_INVALID_I18N.string"
                        : error === "load-failed"
                          ? "RUNTIME_SETTINGS_LOAD_FAILED_I18N.string"
                          : "RUNTIME_SETTINGS_FAILED_I18N.string",
                )}
            />
            {error === "load-failed" ? (
                <Button
                    testID="settings-runtime-reload"
                    variant="secondary"
                    label={t("TRY_AGAIN_I18N.string")}
                    onPress={onReload}
                />
            ) : null}
        </View>
    );
}
