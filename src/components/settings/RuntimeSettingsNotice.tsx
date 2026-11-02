import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { SettingsCaption } from "@/src/components/settings/SettingsRows";
import { Button } from "@/src/components/ui/Button";
import type { RuntimeSettingsSnapshot } from "@/src/inproxy/runtimeSettings";

/**
 * Runtime-settings failure on a page without a Save button (Quiet hours), in
 * the opaque APCA-checked danger text (the older banner's `palette.red` does
 * not reach Lc 75 on the glass card). Same wording as Home's This Device
 * notice. Try again: `settings-runtime-reload` re-reads storage after a failed
 * load; `settings-runtime-retry` (when `onRetry` is given) re-releases the
 * last change after an apply failure.
 */
export function RuntimeSettingsNotice({
    error,
    onReload,
    onRetry,
}: {
    readonly error: RuntimeSettingsSnapshot["error"];
    readonly onReload: () => void;
    readonly onRetry?: () => void;
}) {
    const { t } = useTranslation();
    if (!error) return null;
    const applyFailed =
        error === "selection-failed" || error === "restart-failed";
    return (
        <View style={{ gap: 8, paddingBottom: 8 }}>
            <SettingsCaption
                testID="settings-runtime-error"
                error
                text={t(
                    error === "invalid"
                        ? "HOME_SETTINGS_INVALID_I18N.string"
                        : error === "load-failed"
                          ? "RUNTIME_SETTINGS_LOAD_FAILED_I18N.string"
                          : "HOME_SETTINGS_APPLY_FAILED_I18N.string",
                )}
            />
            {error === "load-failed" ? (
                <Button
                    testID="settings-runtime-reload"
                    variant="secondary"
                    label={t("TRY_AGAIN_I18N.string")}
                    onPress={onReload}
                />
            ) : applyFailed && onRetry ? (
                <Button
                    testID="settings-runtime-retry"
                    variant="secondary"
                    label={t("TRY_AGAIN_I18N.string")}
                    onPress={onRetry}
                />
            ) : null}
        </View>
    );
}
