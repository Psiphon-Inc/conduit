import { Image as ExpoImage } from "expo-image";
import * as Linking from "expo-linking";
import { useRouter } from "expo-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, Switch, Text, View } from "react-native";

import {
    useAppAppearance,
    useAppearanceStyles,
} from "@/src/appearance/AppAppearance";
import { SkinPicker } from "@/src/appearance/SkinPicker";
import { useConduitActions } from "@/src/components/ConduitActionsContext";
import { EditableConduitAlias } from "@/src/components/EditableConduitAlias";
import { GitHash } from "@/src/components/GitHash";
import { Icon } from "@/src/components/Icon";
import { useModal } from "@/src/components/ModalStore";
import {
    AddToHomeScreenSettingsIcon,
    WebAddToHomeScreenModal,
    useIsIOSWebDevice,
    useIsWebAppStandalone,
} from "@/src/components/WebAddToHomeScreenPrompt.web";
import {
    LEARN_MORE_URL,
    PRIVACY_POLICY_URL,
    TERMS_OF_USE_URL,
} from "@/src/constants";
import { useConduitName } from "@/src/hooks";
import { useHostedExperienceState } from "@/src/hosted/experience/hooks";
import { isEntitlementAllowed } from "@/src/hosted/experience/stateMachine";
import { useNavigationScrollPadding } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";
import { playSound, setSoundEnabled, useSoundEnabled } from "@/src/sound";

export function ConduitSettings({ inline = false }: { inline?: boolean }) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const router = useRouter();
    const { t } = useTranslation();
    const { openModal } = useModal();
    const { data: conduitName } = useConduitName();
    const hostedState = useHostedExperienceState();
    const isIOSWebDevice = useIsIOSWebDevice();
    const isStandalone = useIsWebAppStandalone();
    const {
        openPersonalPairingModal,
        openRyveClaimModal,
        isPersonalPairingPreparing,
        hostedRyveClaim,
    } = useConduitActions();
    const showPersonalPairingSettingsAction = isEntitlementAllowed(
        hostedState.entitlementSnapshot,
    );
    const showAddToHomeScreenAction = isIOSWebDevice && !isStandalone;
    const soundEnabled = useSoundEnabled();
    const scrollRef = React.useRef<ScrollView>(null);
    const navigationScroll = useNavigationScroll(scrollRef, inline);
    const navigationPadding = useNavigationScrollPadding();

    function onSoundEnabledToggle(enabled: boolean) {
        void setSoundEnabled(enabled);
        if (enabled) {
            // Audible sample of the new setting.
            playSound("successConfirm");
        }
    }

    function renderSettingsAction({
        icon,
        label,
        subtitle,
        onPress,
    }: {
        icon: React.ReactNode;
        label: string;
        subtitle?: string;
        onPress: () => void;
    }) {
        return (
            <Pressable
                onPress={onPress}
                style={{
                    minHeight: 60,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 16,
                    borderBottomWidth: 1,
                    borderBottomColor: skin.border,
                    paddingVertical: 8,
                }}
            >
                <View
                    style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                        flex: 1,
                    }}
                >
                    {icon}
                    <View style={{ flex: 1, gap: 4 }}>
                        <Text style={[ss.bodyFont, ss.blackText]}>{label}</Text>
                        {subtitle ? (
                            <Text
                                style={[
                                    ss.tinyFont,
                                    ss.blackText,
                                    { opacity: 0.6 },
                                ]}
                            >
                                {subtitle}
                            </Text>
                        ) : null}
                    </View>
                </View>
                <Icon name="chevron-right" color={skin.accent} size={16} />
            </Pressable>
        );
    }

    return (
        <ScrollView
            ref={scrollRef}
            {...navigationScroll}
            contentContainerStyle={{
                flexGrow: 1,
                paddingHorizontal: 20,
                paddingTop: 12,
                paddingBottom: inline ? navigationPadding.paddingBottom : 12,
                gap: 18,
            }}
        >
            <View style={{ gap: 10 }}>
                <Text style={[ss.bodyFont, ss.blackText]}>Hosted Conduit</Text>
                <EditableConduitAlias />
            </View>

            <View>
                {showAddToHomeScreenAction
                    ? renderSettingsAction({
                          icon: <AddToHomeScreenSettingsIcon />,
                          label: t("ADD_CONDUIT_TO_HOME_SCREEN_I18N.string"),
                          subtitle: t(
                              "ADD_TO_HOME_SCREEN_SETTINGS_DESCRIPTION_I18N.string",
                          ),
                          onPress: () => openModal(<WebAddToHomeScreenModal />),
                      })
                    : null}

                {showPersonalPairingSettingsAction
                    ? renderSettingsAction({
                          icon: (
                              <ExpoImage
                                  source={require("@/assets/images/icons/p2p_24px.svg")}
                                  tintColor={skin.text}
                                  style={{ width: 20, height: 20 }}
                                  contentFit="contain"
                              />
                          ),
                          label: t("SETTINGS_PERSONAL_PAIRING_I18N.string"),
                          subtitle: isPersonalPairingPreparing
                              ? t("PREPARING_PERSONAL_PAIRING_I18N.string")
                              : t(
                                    "SETTINGS_PERSONAL_PAIRING_DESCRIPTION_I18N.string",
                                ),
                          onPress: () => openPersonalPairingModal(),
                      })
                    : null}

                {hostedRyveClaim
                    ? renderSettingsAction({
                          icon: (
                              <ExpoImage
                                  source={require("@/assets/images/icons/ryve.svg")}
                                  tintColor={skin.text}
                                  style={{ width: 20, height: 20 }}
                                  contentFit="contain"
                              />
                          ),
                          label: t("REWARDS_I18N.string"),
                          subtitle: t("CLAIM_REWARDS_IN_RYVE_I18N.string"),
                          onPress: () =>
                              openRyveClaimModal(hostedRyveClaim, conduitName),
                      })
                    : null}

                {renderSettingsAction({
                    icon: (
                        <ExpoImage
                            source={require("@/assets/images/icons/account.svg")}
                            tintColor={skin.text}
                            style={{ width: 20, height: 20 }}
                            contentFit="contain"
                        />
                    ),
                    label: t("ACCOUNT_I18N.string"),
                    subtitle: t("ACCOUNT_SETTINGS_DESCRIPTION_I18N.string"),
                    onPress: () => router.push("/(app)/account"),
                })}

                {/* Sound effects toggle */}
                <SkinPicker />
                <View
                    style={{
                        minHeight: 60,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 16,
                        borderBottomWidth: 1,
                        borderBottomColor: skin.border,
                        paddingVertical: 8,
                    }}
                >
                    <View
                        style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 10,
                            flex: 1,
                        }}
                    >
                        <Icon name="speaker" color={skin.text} size={20} />
                        <Text style={[ss.bodyFont, ss.blackText]}>
                            {t("SETTINGS_SOUND_EFFECTS_I18N.string")}
                        </Text>
                    </View>
                    <Switch
                        value={soundEnabled}
                        onValueChange={onSoundEnabledToggle}
                    />
                </View>

                {renderSettingsAction({
                    icon: <Icon name="question" color={skin.text} size={20} />,
                    label: t("MORE_INFO_I18N.string"),
                    onPress: () => void Linking.openURL(LEARN_MORE_URL),
                })}

                {renderSettingsAction({
                    icon: <Icon name="shield" color={skin.text} size={20} />,
                    label: t("PRIVACY_POLICY_I18N.string"),
                    onPress: () => void Linking.openURL(PRIVACY_POLICY_URL),
                })}

                {renderSettingsAction({
                    icon: <Icon name="notepad" color={skin.text} size={20} />,
                    label: t("TERMS_OF_USE_I18N.string"),
                    onPress: () => void Linking.openURL(TERMS_OF_USE_URL),
                })}
            </View>

            <View style={{ gap: 8 }}>
                <GitHash />
            </View>
        </ScrollView>
    );
}
