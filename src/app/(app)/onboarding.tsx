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
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import React from "react";
import { useTranslation } from "react-i18next";
import {
    AccessibilityInfo,
    BackHandler,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    View,
    useWindowDimensions,
} from "react-native";
import Animated, {
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { toErrorString } from "@/src/common/errors";
import { timedLog } from "@/src/common/utils";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { HomeSky } from "@/src/components/home/HomeSky";
import { OnboardingOrb } from "@/src/components/onboarding/OnboardingOrb";
import { resolveNotificationsStep } from "@/src/components/onboarding/notificationsStep";
import { acceptPrivacy } from "@/src/components/onboarding/onboardingState";
import { Button } from "@/src/components/ui/Button";
import { APP_MAX_CONTENT_WIDTH, PRIVACY_POLICY_URL } from "@/src/constants";
import {
    useNotificationsPermissions,
    useReducedMotionPreference,
} from "@/src/hooks";
import { loadAndroidPersonalCompartmentId } from "@/src/personalCompartmentId";

type OnboardingPage = "privacy" | "notifications";

const PAGE_FADE_MS = 200;
const PAGE_REDUCED_FADE_MS = 150;

/**
 * first launch (Figma S1 `1469:6624`): Your privacy (Accept and
 * continue is required) → Stay up to date (Turn on notifications / Not now;
 * skipped when notifications need no prompt) → Home, where the Home tour
 * starts (`HomeTour`). Full-screen: the bottom nav is hidden on this route
 * (`navigationPolicy.ts`). Persistence and resume rules:
 * `components/onboarding/onboardingState.ts`.
 */
export default function OnboardingScreen() {
    const router = useRouter();
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const win = useWindowDimensions();
    const reducedMotion = useReducedMotionPreference();
    const permissions = useNotificationsPermissions();
    const [page, setPage] = React.useState<OnboardingPage>("privacy");
    const [busy, setBusy] = React.useState(false);
    const notificationsStep = resolveNotificationsStep(permissions.data);
    const pageCount = notificationsStep === "skip" ? 1 : 2;
    const titleRef = React.useRef<Text>(null);

    const opacity = useSharedValue(0);
    const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
    React.useEffect(() => {
        opacity.value = 0;
        opacity.value = withTiming(1, {
            duration: reducedMotion ? PAGE_REDUCED_FADE_MS : PAGE_FADE_MS,
        });
        // Screen readers start each page at its title.
        if (Platform.OS !== "web" && titleRef.current)
            AccessibilityInfo.sendAccessibilityEvent(titleRef.current, "focus");
        // Only page changes fade (Reduce Motion is read at that moment).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [page]);

    // Android Back: Stay up to date returns to Your privacy; on Your privacy
    // the system default applies (leave the app).
    React.useEffect(() => {
        if (page !== "notifications") return;
        const subscription = BackHandler.addEventListener(
            "hardwareBackPress",
            () => {
                setPage("privacy");
                return true;
            },
        );
        return () => subscription.remove();
    }, [page]);

    function goHome(): void {
        router.replace("/(app)");
    }

    async function onAccept(): Promise<void> {
        if (busy) return;
        setBusy(true);
        try {
            // `hasOnboarded` marks an install that ran before; the local
            // pairing ID derived on this first start must be settled first
            // (serialized identity load), so it is never counted as used.
            await loadAndroidPersonalCompartmentId().catch(() => null);
            await acceptPrivacy();
        } catch (error) {
            // Never trap the user here: continue; a later launch shows Your
            // privacy again if the acceptance was not stored.
            timedLog(
                `onboarding: privacy acceptance not stored: ${toErrorString(error)}`,
            );
        }
        const status =
            permissions.data ??
            (await permissions.refetch().catch(() => undefined))?.data;
        setBusy(false);
        if (resolveNotificationsStep(status) === "skip") goHome();
        else setPage("notifications");
    }

    async function onEnableNotifications(): Promise<void> {
        if (busy) return;
        setBusy(true);
        try {
            if (Platform.OS !== "web") {
                if (notificationsStep === "settings")
                    await Linking.openSettings();
                else await Notifications.requestPermissionsAsync();
            }
        } catch (error) {
            timedLog(
                `onboarding: notification permission: ${toErrorString(error)}`,
            );
        }
        void permissions.refetch().catch(() => undefined);
        setBusy(false);
        goHome();
    }

    const privacy = page === "privacy";
    const illustrationHeight = Math.round(
        Math.min(268, Math.max(132, win.height * 0.3)),
    );
    const pageIndex = privacy ? 0 : 1;

    return (
        <View style={styles.fill}>
            <HomeSky />
            <View
                pointerEvents="none"
                style={[
                    StyleSheet.absoluteFill,
                    { backgroundColor: skin.firstRun.pageVeil },
                ]}
            />
            <SafeAreaView>
                <Animated.View
                    testID={
                        privacy
                            ? "onboarding-privacy"
                            : "onboarding-notifications"
                    }
                    style={[styles.column, fadeStyle]}
                >
                    <ScrollView
                        style={styles.fill}
                        contentContainerStyle={styles.scrollContent}
                        showsVerticalScrollIndicator={false}
                    >
                        <View
                            accessible={false}
                            importantForAccessibility="no-hide-descendants"
                            aria-hidden={true}
                            style={{
                                height: illustrationHeight,
                                borderRadius: 28,
                                borderWidth: 1,
                                borderColor: skin.firstRun.illustrationBorder,
                                backgroundColor:
                                    skin.firstRun.illustrationSurface,
                                alignItems: "center",
                                justifyContent: "center",
                                overflow: "hidden",
                            }}
                        >
                            <OnboardingOrb
                                size={Math.round(
                                    Math.min(150, illustrationHeight * 0.56),
                                )}
                            />
                        </View>
                        <Text
                            ref={titleRef}
                            testID="onboarding-title"
                            accessibilityRole="header"
                            style={[styles.title, { color: skin.home.text }]}
                        >
                            {privacy
                                ? t("ONBOARDING_PRIVACY_TITLE_I18N.string")
                                : t(
                                      "ONBOARDING_NOTIFICATIONS_TITLE_I18N.string",
                                  )}
                        </Text>
                        <View
                            style={{
                                marginTop: 8,
                                padding: 16,
                                borderRadius: 24,
                                borderWidth: 0.5,
                                borderColor: skin.firstRun.bodyBorder,
                                backgroundColor: skin.firstRun.bodySurface,
                            }}
                        >
                            <Text
                                testID="onboarding-body"
                                style={[styles.body, { color: skin.home.text }]}
                            >
                                {privacy
                                    ? t("ONBOARDING_PRIVACY_BODY_I18N.string")
                                    : t(
                                          "ONBOARDING_NOTIFICATIONS_BODY_I18N.string",
                                      )}
                            </Text>
                        </View>
                    </ScrollView>
                    <View style={styles.footer}>
                        {pageCount > 1 ? (
                            <View
                                testID="onboarding-dots"
                                accessible={true}
                                accessibilityLabel={t(
                                    "ONBOARDING_PAGE_POSITION_I18N.string",
                                    {
                                        current: pageIndex + 1,
                                        total: pageCount,
                                    },
                                )}
                                style={styles.dots}
                            >
                                {[0, 1].map((index) => (
                                    <View
                                        key={index}
                                        style={[
                                            styles.dot,
                                            {
                                                backgroundColor:
                                                    index === pageIndex
                                                        ? skin.firstRun
                                                              .dotActive
                                                        : skin.firstRun.dotIdle,
                                            },
                                        ]}
                                    />
                                ))}
                            </View>
                        ) : null}
                        {privacy ? (
                            <>
                                <Button
                                    testID="onboarding-privacy-accept"
                                    label={t(
                                        "ONBOARDING_PRIVACY_ACCEPT_I18N.string",
                                    )}
                                    loading={busy}
                                    onPress={() => void onAccept()}
                                />
                                <Button
                                    testID="onboarding-privacy-policy"
                                    variant="text"
                                    // APCA on the veiled sky (Figma's purple
                                    // link measures Lc 54–66 there).
                                    textColor={skin.home.text}
                                    label={t("PRIVACY_POLICY_I18N.string")}
                                    accessibilityLabel={t(
                                        "LINK_TO_PRIVACY_POLICY_ACCESSIBILITY_I18N.string",
                                    )}
                                    onPress={() =>
                                        void Linking.openURL(
                                            PRIVACY_POLICY_URL,
                                        ).catch(() => undefined)
                                    }
                                />
                            </>
                        ) : (
                            <>
                                <Button
                                    testID="onboarding-notifications-enable"
                                    label={t(
                                        "ONBOARDING_NOTIFICATIONS_ENABLE_I18N.string",
                                    )}
                                    loading={busy}
                                    onPress={() => void onEnableNotifications()}
                                />
                                <Button
                                    testID="onboarding-notifications-not-now"
                                    variant="text"
                                    textColor={skin.home.text}
                                    label={t(
                                        "ONBOARDING_NOTIFICATIONS_NOT_NOW_I18N.string",
                                    )}
                                    disabled={busy}
                                    onPress={goHome}
                                />
                            </>
                        )}
                    </View>
                </Animated.View>
            </SafeAreaView>
        </View>
    );
}

const styles = StyleSheet.create({
    fill: {
        flex: 1,
    },
    column: {
        flex: 1,
        width: "100%",
        maxWidth: APP_MAX_CONTENT_WIDTH,
        alignSelf: "center",
        paddingHorizontal: 16,
    },
    scrollContent: {
        paddingTop: 36,
        paddingBottom: 16,
    },
    title: {
        marginTop: 24,
        fontFamily: "JuraRegular",
        fontSize: 28,
        lineHeight: 36,
    },
    body: {
        fontFamily: "JuraMedium",
        fontSize: 16,
        lineHeight: 24,
    },
    footer: {
        paddingTop: 16,
        paddingBottom: 8,
        gap: 4,
    },
    dots: {
        flexDirection: "row",
        gap: 8,
        alignSelf: "center",
        marginBottom: 12,
    },
    dot: {
        width: 8,
        height: 8,
        borderRadius: 4,
    },
});
