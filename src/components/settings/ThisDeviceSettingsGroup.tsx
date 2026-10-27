import React from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";

import {
    StationSettings,
    useStationSettingsModel,
} from "@/src/components/home/StationSettings";
import { SettingsGroup } from "@/src/components/settings/SettingsRows";

/**
 * Settings › This Device (Android): the same `StationSettings` component
 * Home's This Device card renders — grouped sliders, Speed per peer, Quiet
 * hours row, next-start hint and runtime notice — in a Settings glass card.
 * Auto-applies on release through the shared owner; no Save button.
 */
export function ThisDeviceSettingsGroup({
    scrollRef,
    onOpenQuietHours,
}: {
    readonly scrollRef: React.RefObject<any>;
    readonly onOpenQuietHours: () => void;
}) {
    const { t } = useTranslation();
    const model = useStationSettingsModel();
    return (
        <SettingsGroup
            heading={t("HOME_THIS_DEVICE_I18N.string")}
            testID="settings-local-station"
        >
            <View style={{ paddingHorizontal: 5, paddingVertical: 6 }}>
                <StationSettings
                    controls={model.controls}
                    quietHours={model.quietHours}
                    onOpenQuietHours={onOpenQuietHours}
                    notice={model.notice}
                    onRetry={model.onRetry}
                    scrollRef={scrollRef}
                    leadingDivider={false}
                />
            </View>
        </SettingsGroup>
    );
}
