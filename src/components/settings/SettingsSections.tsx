import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Platform, Switch, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { APP_APPEARANCE_LABELS } from "@/src/appearance/appearancePreference";
import { getDisplayBuildVersion } from "@/src/buildInfo";
import { useRyveAction } from "@/src/components/nav/useRyveAction";
import { SettingsRow } from "@/src/components/settings/SettingsRows";
import {
    ACCOUNT_HREF,
    APPEARANCE_HREF,
    PERSONAL_PAIRING_HREF,
    STATION_NAME_HREF,
} from "@/src/components/settings/settingsRoutes";
import { PRIVACY_POLICY_URL } from "@/src/constants";
import { useConduitName } from "@/src/hooks";
import { playSound, setSoundEnabled, useSoundEnabled } from "@/src/sound";

/** General › Station name: shows the saved name or the “Conduit Station” fallback. */
export function StationNameRow() {
    const { t } = useTranslation();
    const router = useRouter();
    const { data: name } = useConduitName();
    const value =
        name && name.trim().length > 0
            ? name
            : t("CONDUIT_STATION_I18N.string");
    return (
        <SettingsRow
            testID="settings-station-name"
            icon="station-name"
            label={t("SETTINGS_STATION_NAME_I18N.string")}
            value={value}
            chevron
            onPress={() => router.push(STATION_NAME_HREF)}
        />
    );
}

/** General › Account (existing page). */
export function AccountRow() {
    const { t } = useTranslation();
    const router = useRouter();
    return (
        <SettingsRow
            testID="settings-account"
            icon="account"
            label={t("ACCOUNT_I18N.string")}
            chevron
            divider
            onPress={() => router.push(ACCOUNT_HREF)}
        />
    );
}

/**
 * General › Appearance shows the stored preference (not the resolved skin).
 * Keeps the `skin-picker` test ID that existing verifiers anchor on.
 */
export function AppearanceRow() {
    const { t } = useTranslation();
    const router = useRouter();
    const { preference } = useAppAppearance();
    return (
        <SettingsRow
            testID="skin-picker"
            icon="appearance"
            label={t("SETTINGS_APPEARANCE_I18N.string")}
            value={t(APP_APPEARANCE_LABELS[preference])}
            chevron
            divider
            onPress={() => router.push(APPEARANCE_HREF)}
        />
    );
}

/** General › Sound effects; the switch is the control, the row is static. */
export function SoundEffectsRow() {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const soundEnabled = useSoundEnabled();
    return (
        <SettingsRow
            icon="sound"
            label={t("SETTINGS_SOUND_EFFECTS_I18N.string")}
            divider
            trailing={
                <Switch
                    testID="settings-sound-toggle"
                    accessibilityLabel={t("SETTINGS_SOUND_EFFECTS_I18N.string")}
                    value={soundEnabled}
                    onValueChange={(enabled) => {
                        void setSoundEnabled(enabled);
                        // Audible sample of the new setting.
                        if (enabled) playSound("successConfirm");
                    }}
                    trackColor={{ true: skin.switchActiveTrack }}
                    thumbColor={skin.home.switchThumb}
                    // RN Web paints the on-thumb from its own prop (default teal).
                    {...(Platform.OS === "web"
                        ? { activeThumbColor: skin.home.switchThumb }
                        : null)}
                />
            }
        />
    );
}

/** Network › Personal Pairing → the Personal Pairing page. */
export function PersonalPairingRow({
    preparing,
    divider = false,
}: {
    readonly preparing: boolean;
    readonly divider?: boolean;
}) {
    const { t } = useTranslation();
    const router = useRouter();
    return (
        <SettingsRow
            testID="settings-personal-pairing"
            icon="personal-pairing"
            label={t("SETTINGS_PERSONAL_PAIRING_I18N.string")}
            secondary={
                preparing
                    ? t("PREPARING_PERSONAL_PAIRING_I18N.string")
                    : t("SETTINGS_PERSONAL_PAIRING_DESCRIPTION_I18N.string")
            }
            chevron
            divider={divider}
            onPress={() => router.push(PERSONAL_PAIRING_HREF)}
        />
    );
}

/** Network › Rewards: the one shared OAT/Ryve action (`useRyveAction`, owner). */
export function RewardsRow({
    divider = false,
}: {
    readonly divider?: boolean;
}) {
    const { t } = useTranslation();
    const { onOpenRyve } = useRyveAction();
    const row = useRef<View>(null);
    return (
        <SettingsRow
            ref={row}
            testID="settings-rewards"
            icon="rewards"
            label={t("REWARDS_I18N.string")}
            secondary={t("CLAIM_REWARDS_IN_RYVE_I18N.string")}
            chevron
            divider={divider}
            onPress={() => onOpenRyve(row.current)}
        />
    );
}

/** Legal rows open the existing external documents. */
export function LegalRows({
    termsOfUseUrl,
}: {
    readonly termsOfUseUrl: string;
}) {
    const { t } = useTranslation();
    return (
        <>
            <SettingsRow
                testID="settings-privacy"
                accessibilityRole="link"
                icon="privacy"
                label={t("PRIVACY_POLICY_I18N.string")}
                chevron
                onPress={() => void Linking.openURL(PRIVACY_POLICY_URL)}
            />
            <SettingsRow
                testID="settings-terms"
                accessibilityRole="link"
                icon="terms"
                label={t("TERMS_OF_USE_I18N.string")}
                chevron
                divider
                onPress={() => void Linking.openURL(termsOfUseUrl)}
            />
        </>
    );
}

/** App build version under the groups, in an opaque token colour. */
export function SettingsVersion() {
    const { skin } = useAppAppearance();
    return (
        <View style={{ alignItems: "flex-end", paddingHorizontal: 18 }}>
            <Text
                testID="settings-version"
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 14,
                    lineHeight: 20,
                    color: skin.home.secondaryText,
                }}
            >
                {getDisplayBuildVersion()}
            </Text>
        </View>
    );
}
