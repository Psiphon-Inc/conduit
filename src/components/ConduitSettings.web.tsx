import * as Linking from "expo-linking";
import React from "react";
import { useTranslation } from "react-i18next";
import { ScrollView } from "react-native";

import { useConduitActions } from "@/src/components/ConduitActionsContext";
import { useModal } from "@/src/components/ModalStore";
import {
    AddToHomeScreenSettingsIcon,
    WebAddToHomeScreenModal,
    useIsIOSWebDevice,
    useIsWebAppStandalone,
} from "@/src/components/WebAddToHomeScreenPrompt.web";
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
import { LEARN_MORE_URL, TERMS_OF_USE_URL } from "@/src/constants";
import { useHostedExperienceState } from "@/src/hosted/experience/hooks";
import { isEntitlementAllowed } from "@/src/hosted/experience/stateMachine";
import { useNavigationScrollPadding } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

/**
 * Settings tab root (web): same groups and rows as native. Web has no local
 * station, so there is no This Device section, and native diagnostics are
 * unavailable: the Send Diagnostic row says so and never simulates an
 * upload. Support has one More Info row that opens the Learn more page:
 * native's Welcome screens and Home tour rows replay first-launch pages and
 * a tour web never shows (they describe this device as a station).
 */
export function ConduitSettings({ inline = false }: { inline?: boolean }) {
    const { t } = useTranslation();
    const { openModal } = useModal();
    const hostedState = useHostedExperienceState();
    const isIOSWebDevice = useIsIOSWebDevice();
    const isStandalone = useIsWebAppStandalone();
    const { isPersonalPairingPreparing } = useConduitActions();
    const showPersonalPairingSettingsAction = isEntitlementAllowed(
        hostedState.entitlementSnapshot,
    );
    const showAddToHomeScreenAction = isIOSWebDevice && !isStandalone;
    const scrollRef = React.useRef<ScrollView>(null);
    const navigationScroll = useNavigationScroll(scrollRef, inline);
    const navigationPadding = useNavigationScrollPadding();

    return (
        <ScrollView
            ref={scrollRef}
            {...navigationScroll}
            contentContainerStyle={{
                flexGrow: 1,
                paddingHorizontal: 16,
                paddingTop: 8,
                paddingBottom: inline ? navigationPadding.paddingBottom : 12,
                gap: 20,
            }}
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
                {showAddToHomeScreenAction ? (
                    <SettingsRow
                        testID="settings-add-to-home-screen"
                        leading={<AddToHomeScreenSettingsIcon />}
                        label={t("ADD_CONDUIT_TO_HOME_SCREEN_I18N.string")}
                        secondary={t(
                            "ADD_TO_HOME_SCREEN_SETTINGS_DESCRIPTION_I18N.string",
                        )}
                        chevron
                        divider
                        onPress={() => openModal(<WebAddToHomeScreenModal />)}
                    />
                ) : null}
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
                <RewardsRow divider={showPersonalPairingSettingsAction} />
            </SettingsGroup>

            <SettingsGroup
                heading={t("SETTINGS_SUPPORT_I18N.string")}
                testID="settings-support"
            >
                <SettingsRow
                    testID="settings-more-info"
                    accessibilityRole="link"
                    icon="more-info"
                    label={t("MORE_INFO_I18N.string")}
                    chevron
                    onPress={() => void Linking.openURL(LEARN_MORE_URL)}
                />
                <SettingsRow
                    testID="settings-diagnostic-unavailable"
                    icon="send"
                    label={t("SEND_DIAGNOSTIC_I18N.string")}
                    secondary={t("DIAGNOSTICS_WEB_UNAVAILABLE_I18N.string")}
                    divider
                />
            </SettingsGroup>

            <SettingsGroup
                heading={t("SETTINGS_LEGAL_I18N.string")}
                testID="settings-legal"
            >
                <LegalRows termsOfUseUrl={TERMS_OF_USE_URL} />
            </SettingsGroup>

            <SettingsVersion />
        </ScrollView>
    );
}
