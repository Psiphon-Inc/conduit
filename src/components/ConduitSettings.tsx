/*
 * Copyright (c) 2024, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import { useRouter } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";
import React from "react";
import { useTranslation } from "react-i18next";
import { Platform, View } from "react-native";
import {
    GestureHandlerRootView,
    ScrollView,
} from "react-native-gesture-handler";

import { useAppearanceStyles } from "@/src/appearance/AppAppearance";
import { useConduitActions } from "@/src/components/ConduitActionsContext";
import { useRestartConsentPrompt } from "@/src/components/home/HomeRestartConfirmation";
import {
    useReplayHomeTour,
    useReplayWelcomeScreens,
} from "@/src/components/onboarding/useSettingsReplays";
import { useDiagnosticsAction } from "@/src/components/settings/DiagnosticsConfirmModal";
import {
    SettingsGroup,
    SettingsRow,
    SettingsTitle,
} from "@/src/components/settings/SettingsRows";
import {
    AccountRow,
    AppearanceRow,
    ConduitCloudRow,
    LegalRows,
    PersonalPairingRow,
    RewardsRow,
    SettingsVersion,
    SoundEffectsRow,
    StationNameRow,
} from "@/src/components/settings/SettingsSections";
import { ThisDeviceSettingsGroup } from "@/src/components/settings/ThisDeviceSettingsGroup";
import { QUIET_HOURS_HREF } from "@/src/components/settings/settingsRoutes";
import { APPLE_STANDARD_EULA_URL, TERMS_OF_USE_URL } from "@/src/constants";
import { useInproxyContext } from "@/src/inproxy/context";
import { useNavigationScrollPadding } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

/** Restart consent for Settings' This Device edits while Settings is focused. */
function SettingsRestartConsent() {
    useRestartConsentPrompt(useIsFocused());
    return null;
}

// ---------------------------------------------------------------------------
// ConduitSettings — Settings tab (S12; Figma `1406:20860`)
// ---------------------------------------------------------------------------

/**
 * Settings tab root (native): General (Station name, Conduit Cloud → the
 * Dashboard's Cloud view or Cloud setup, Account, Appearance, Sound
 * effects), Network (Personal Pairing page, Rewards → shared
 * Ryve action), This Device (Android; Home's Station settings, Quiet hours
 * row → `/quiet-hours`), Support (Welcome screens → the first-launch pages,
 * back to Settings; Home tour → Home, replaying its tour; Send Diagnostic
 * action), Legal, version. Rows are 56/72 glass-card rows in opaque Home
 * tokens.
 */
export function ConduitSettings({ inline = false }: { inline?: boolean }) {
    const ss = useAppearanceStyles();
    const { t } = useTranslation();
    const router = useRouter();
    const replayWelcomeScreens = useReplayWelcomeScreens();
    const replayHomeTour = useReplayHomeTour();

    const { sendFeedback } = useInproxyContext();
    const showLocalConduitSettings = Platform.OS !== "ios";
    const showDiagnostics = Platform.OS !== "ios";
    const { isPersonalPairingPreparing, isPersonalPairingShareReady } =
        useConduitActions();
    const showPersonalPairingSettingsAction =
        Platform.OS !== "ios" || isPersonalPairingShareReady;
    const termsOfUseUrl =
        Platform.OS === "ios" ? APPLE_STANDARD_EULA_URL : TERMS_OF_USE_URL;
    const openDiagnostics = useDiagnosticsAction(sendFeedback);
    const diagnosticsRow = React.useRef<View>(null);

    const scrollRef = React.useRef<ScrollView>(null);
    const navigationScroll = useNavigationScroll(scrollRef, inline);
    const navigationPadding = useNavigationScrollPadding();

    return (
        <View style={[ss.flex]}>
            <GestureHandlerRootView>
                <ScrollView
                    {...navigationScroll}
                    contentContainerStyle={[
                        {
                            width: "100%",
                            flexGrow: 1,
                            paddingHorizontal: 16,
                            paddingTop: 8,
                            gap: 20,
                        },
                        inline ? navigationPadding : null,
                    ]}
                    ref={scrollRef}
                >
                    <SettingsTitle title={t("SETTINGS_I18N.string")} />

                    <SettingsGroup
                        heading={t("SETTINGS_GENERAL_I18N.string")}
                        testID="settings-general"
                    >
                        <StationNameRow />
                        <ConduitCloudRow />
                        <AccountRow />
                        <AppearanceRow />
                        <SoundEffectsRow />
                    </SettingsGroup>

                    <SettingsGroup
                        heading={t("SETTINGS_NETWORK_I18N.string")}
                        testID="settings-network"
                    >
                        {showPersonalPairingSettingsAction ? (
                            <PersonalPairingRow
                                preparing={isPersonalPairingPreparing}
                            />
                        ) : null}
                        <RewardsRow
                            divider={showPersonalPairingSettingsAction}
                        />
                    </SettingsGroup>

                    {showLocalConduitSettings ? (
                        <>
                            <ThisDeviceSettingsGroup
                                scrollRef={scrollRef}
                                onOpenQuietHours={() =>
                                    router.push(QUIET_HOURS_HREF)
                                }
                            />
                            <SettingsRestartConsent />
                        </>
                    ) : null}

                    <SettingsGroup
                        heading={t("SETTINGS_SUPPORT_I18N.string")}
                        testID="settings-support"
                    >
                        <SettingsRow
                            testID="settings-welcome-screens"
                            icon="welcome-screens"
                            label={t("SETTINGS_WELCOME_SCREENS_I18N.string")}
                            chevron
                            onPress={replayWelcomeScreens}
                        />
                        <SettingsRow
                            testID="settings-home-tour"
                            icon="home-tour"
                            label={t("SETTINGS_HOME_TOUR_I18N.string")}
                            chevron
                            divider
                            onPress={replayHomeTour}
                        />
                        {showDiagnostics ? (
                            <SettingsRow
                                ref={diagnosticsRow}
                                testID="settings-diagnostic"
                                icon="send"
                                label={t("SEND_DIAGNOSTIC_I18N.string")}
                                divider
                                onPress={() =>
                                    openDiagnostics(diagnosticsRow.current)
                                }
                            />
                        ) : null}
                    </SettingsGroup>

                    <SettingsGroup
                        heading={t("SETTINGS_LEGAL_I18N.string")}
                        testID="settings-legal"
                    >
                        <LegalRows termsOfUseUrl={termsOfUseUrl} />
                    </SettingsGroup>

                    <SettingsVersion />
                </ScrollView>
            </GestureHandlerRootView>
        </View>
    );
}
