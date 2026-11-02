import React from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    APP_APPEARANCE_LABELS,
    type AppAppearancePreference,
    AppAppearancePreferenceSchema,
} from "@/src/appearance/appearancePreference";
import { applyAppearanceChange } from "@/src/appearance/applyAppearanceChange";
import { AppearanceRadioRow } from "@/src/components/settings/AppearanceRadioRow";
import {
    SettingsCaption,
    SettingsGroup,
} from "@/src/components/settings/SettingsRows";
import { SETTINGS_HREF } from "@/src/components/settings/settingsRoutes";
import { ScreenHeader } from "@/src/components/ui/ScreenHeader";
import { useReducedMotionPreference } from "@/src/hooks";

/**
 * Settings › Appearance (Figma `1406:21180`): “‹ Settings”, title,
 * one glass card of radios Classic Light, Classic Dark, Match system. A
 * selection applies at once with the whole-app crossfade; no Save, no
 * carousel. The appearance provider owns persistence, hydration and live OS
 * following; a failed save stays applied and is reported here, and choosing
 * the same option again retries it.
 */
export function AppearancePage() {
    const { t } = useTranslation();
    const { preference, persistence, selectPreference } = useAppAppearance();
    const reducedMotion = useReducedMotionPreference();
    const select = React.useCallback(
        (next: AppAppearancePreference) => {
            if (next === preference) {
                // Same option: re-save only (retry), no visual change.
                selectPreference(next);
                return;
            }
            applyAppearanceChange(() => selectPreference(next), reducedMotion);
        },
        [preference, reducedMotion, selectPreference],
    );
    return (
        <>
            <ScreenHeader
                variant="subpage"
                title={t("SETTINGS_APPEARANCE_I18N.string")}
                titleTestID="appearance-title"
                back={{
                    label: t("SETTINGS_I18N.string"),
                    accessibilityLabel: t(
                        "SETTINGS_BACK_ACCESSIBILITY_I18N.string",
                    ),
                    fallbackHref: SETTINGS_HREF,
                    testID: "appearance-back",
                }}
            />
            <View style={{ gap: 12, paddingTop: 8 }}>
                <View
                    accessibilityRole="radiogroup"
                    accessibilityLabel={t("SETTINGS_APPEARANCE_I18N.string")}
                >
                    <SettingsGroup testID="appearance-options">
                        {AppAppearancePreferenceSchema.options.map(
                            (id, index) => (
                                <AppearanceRadioRow
                                    key={id}
                                    id={id}
                                    label={t(APP_APPEARANCE_LABELS[id])}
                                    checked={preference === id}
                                    divider={index > 0}
                                    onSelect={select}
                                />
                            ),
                        )}
                    </SettingsGroup>
                </View>
                <SettingsCaption
                    testID="appearance-save-error"
                    text={
                        persistence === "unavailable"
                            ? t("SKIN_SAVE_ERROR_I18N.string")
                            : null
                    }
                    error
                />
            </View>
        </>
    );
}
