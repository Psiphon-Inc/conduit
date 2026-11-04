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
import { useLocalSearchParams, useRouter } from "expo-router";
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
import { isE2E } from "@/src/common/e2e";
import { toErrorString } from "@/src/common/errors";
import { timedLog } from "@/src/common/utils";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { OnboardingScene } from "@/src/components/canvas/OnboardingScene";
import { HomeSky } from "@/src/components/home/HomeSky";
import { E2EEarlierInstallSeed } from "@/src/components/onboarding/E2EEarlierInstallSeed";
import { OnboardingOrb } from "@/src/components/onboarding/OnboardingOrb";
import { requestHomeTourReplay } from "@/src/components/onboarding/homeTourReplay";
import { resolveNotificationsStep } from "@/src/components/onboarding/notificationsStep";
import { acceptPrivacy } from "@/src/components/onboarding/onboardingState";
import { Button } from "@/src/components/ui/Button";
import { APP_MAX_CONTENT_WIDTH, PRIVACY_POLICY_URL } from "@/src/constants";
import {
    useNotificationsPermissions,
    useReducedMotionPreference,
} from "@/src/hooks";
import { loadAndroidPersonalCompartmentId } from "@/src/personalCompartmentId";

/** Pages in order; Stay up to date is left out when no prompt is needed. */
const PAGES = ["welcome", "explanation", "privacy", "notifications"] as const;
type OnboardingPage = (typeof PAGES)[number];

const PAGE_FADE_MS = 200;
const PAGE_REDUCED_FADE_MS = 150;

/**
 * First launch (Figma S1 `1469:6624` layout, keeping the 2.5 animated
 * pages): Welcome (the orb breaking its
 * chains) → explanation (a Psiphon user's connection passing through the
 * orb) → Your privacy (Accept and continue is required) → Stay up to date
 * (Turn on notifications / Not now; skipped when notifications need no
 * prompt) → Home, where the Home tour starts (`HomeTour`). Full-screen:
 * the bottom nav is hidden on this route (`navigationPolicy.ts`).
 * Persistence and resume rules: `components/onboarding/onboardingState.ts`.
 *
 * `?replay=1` (Settings › Support › More Info, `useReplayOnboarding`):
 * the same pages, pushed over Settings. Nothing is stored; the end returns
 * to Home and replays the Home tour (`homeTourReplay.ts`), and Back on
 * Welcome returns to Settings.
 */
export default function OnboardingScreen() {
    const router = useRouter();
    const replaying =
        useLocalSearchParams<{ replay?: string }>().replay === "1";
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const win = useWindowDimensions();
    const reducedMotion = useReducedMotionPreference();
    const permissions = useNotificationsPermissions();
    const [page, setPage] = React.useState<OnboardingPage>("welcome");
    const [busy, setBusy] = React.useState(false);
    const notificationsStep = resolveNotificationsStep(permissions.data);
    const pageCount = notificationsStep === "skip" ? 3 : 4;
    // The page count depends on the notification status, which resolves a
    // moment after mount: until then the pager's space is kept empty, so a
    // granted device never shows a fourth dot that then disappears. A failed
    // check counts as known (Stay up to date shows and asks).
    const pageCountKnown =
        permissions.data !== undefined || permissions.isError === true;
    const pageIndex = PAGES.indexOf(page);
    const titleRef = React.useRef<Text>(null);
    // The 2.5 scene follows the page: 0 Welcome, 1 explanation.
    const sceneView = useSharedValue(0);
    React.useEffect(() => {
        if (page === "welcome") sceneView.value = 0;
        else if (page === "explanation") sceneView.value = 1;
    }, [page, sceneView]);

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

    // Android Back returns to the previous page; on Welcome the system
    // default applies (leave the app), or a replay returns to Settings.
    React.useEffect(() => {
        if (pageIndex <= 0 && !replaying) return;
        const subscription = BackHandler.addEventListener(
            "hardwareBackPress",
            () => {
                if (pageIndex > 0) setPage(PAGES[pageIndex - 1]);
                else if (router.canGoBack()) router.back();
                else router.replace("/(app)");
                return true;
            },
        );
        return () => subscription.remove();
    }, [pageIndex, replaying, router]);

    function goHome(): void {
        if (replaying) {
            requestHomeTourReplay();
            router.dismissTo("/(app)");
        } else router.replace("/(app)");
    }

    async function onAccept(): Promise<void> {
        if (busy) return;
        setBusy(true);
        // A replay comes from an onboarded install and stores nothing. An
        // install onboarded by an earlier version has a migrated record
        // without `privacyAcceptedAt` (or, if that migration failed, none):
        // storing the acceptance here would give it a first-launch record
        // and with it the automatic tour and the first-on toast.
        if (!replaying) {
            try {
                // `hasOnboarded` marks an install that ran before; the local
                // pairing ID derived on this first start must be settled
                // first (serialized identity load), so it is never counted
                // as used.
                await loadAndroidPersonalCompartmentId().catch(() => null);
                await acceptPrivacy();
            } catch (error) {
                // Never trap the user here: continue; a later launch shows
                // Your privacy again if the acceptance was not stored.
                timedLog(
                    `onboarding: privacy acceptance not stored: ${toErrorString(error)}`,
                );
            }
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
    const animated = page === "welcome" || page === "explanation";
    const illustrationHeight = Math.round(
        Math.min(268, Math.max(132, win.height * 0.3)),
    );
    const illustrationWidth =
        Math.min(win.width, APP_MAX_CONTENT_WIDTH) - 2 * 16 - 2;
    const isIOS = Platform.OS === "ios";
    const copy: Record<OnboardingPage, { title: string; body: string }> = {
        welcome: {
            title: t("ONBOARDING_WELCOME_HEADER_I18N.string"),
            body: isIOS
                ? t("ONBOARDING_WELCOME_BODY_IOS_I18N.string")
                : t("ONBOARDING_WELCOME_BODY_I18N.string"),
        },
        explanation: {
            title: t("ONBOARDING_INFO_1_HEADER_I18N.string"),
            body: isIOS
                ? t("ONBOARDING_INFO_1_BODY_IOS_I18N.string")
                : t("ONBOARDING_INFO_1_BODY_I18N.string"),
        },
        privacy: {
            title: t("ONBOARDING_PRIVACY_TITLE_I18N.string"),
            body: t("ONBOARDING_PRIVACY_BODY_I18N.string"),
        },
        notifications: {
            title: t("ONBOARDING_NOTIFICATIONS_TITLE_I18N.string"),
            body: t("ONBOARDING_NOTIFICATIONS_BODY_I18N.string"),
        },
    };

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
                    testID={`onboarding-${page}`}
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
                            {animated ? (
                                // Stays mounted across Welcome ↔ explanation,
                                // so the chains break (or mend) in place.
                                <OnboardingScene
                                    currentView={sceneView}
                                    sceneWidth={illustrationWidth}
                                    sceneHeight={illustrationHeight - 2}
                                    reducedMotion={reducedMotion}
                                />
                            ) : (
                                <OnboardingOrb
                                    size={Math.round(
                                        Math.min(
                                            150,
                                            illustrationHeight * 0.56,
                                        ),
                                    )}
                                />
                            )}
                        </View>
                        <Text
                            ref={titleRef}
                            testID="onboarding-title"
                            accessibilityRole="header"
                            style={[styles.title, { color: skin.home.text }]}
                        >
                            {copy[page].title}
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
                                {copy[page].body}
                            </Text>
                        </View>
                    </ScrollView>
                    <View style={styles.footer}>
                        {!pageCountKnown ? (
                            <View
                                testID="onboarding-dots-pending"
                                accessible={false}
                                importantForAccessibility="no-hide-descendants"
                                aria-hidden={true}
                                style={[styles.dots, styles.dotsPending]}
                            />
                        ) : pageCount > 1 ? (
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
                                {PAGES.slice(0, pageCount).map((_, index) => (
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
                        {animated ? (
                            <>
                                <Button
                                    testID={`onboarding-${page}-next`}
                                    label={
                                        page === "welcome"
                                            ? t(
                                                  "ONBOARDING_WELCOME_BUTTON_I18N.string",
                                              )
                                            : t(
                                                  "ONBOARDING_INFO_1_BUTTON_I18N.string",
                                              )
                                    }
                                    onPress={() =>
                                        setPage(
                                            page === "welcome"
                                                ? "explanation"
                                                : "privacy",
                                        )
                                    }
                                />
                                {/* Keeps the pager and Next where pages 3–4
                                    put them (their second, text action). */}
                                <View style={styles.actionSpacer} />
                            </>
                        ) : privacy ? (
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
            {/* Fresh first launch only: a replay runs on an onboarded
                install, where rewriting storage mid-session is meaningless. */}
            {isE2E() && !replaying ? <E2EEarlierInstallSeed /> : null}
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
    /** Same footprint as the dots row while the page count is unknown. */
    dotsPending: {
        height: 8,
    },
    actionSpacer: {
        minHeight: 48,
    },
});
