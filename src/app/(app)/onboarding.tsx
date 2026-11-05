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
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { isE2E } from "@/src/common/e2e";
import { toErrorString } from "@/src/common/errors";
import { timedLog } from "@/src/common/utils";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { HomeSky } from "@/src/components/home/HomeSky";
import { E2EEarlierInstallSeed } from "@/src/components/onboarding/E2EEarlierInstallSeed";
import {
    OnboardingArt,
    WelcomeArt,
} from "@/src/components/onboarding/OnboardingArt";
import {
    OnboardingPager,
    useSwipeTapGuard,
} from "@/src/components/onboarding/OnboardingPager";
import { requestHomeTourReplay } from "@/src/components/onboarding/homeTourReplay";
import { resolveNotificationsStep } from "@/src/components/onboarding/notificationsStep";
import { acceptPrivacy } from "@/src/components/onboarding/onboardingState";
import {
    type OnboardingPage,
    ONBOARDING_PAGES as PAGES,
    onboardingSwipeBounds,
} from "@/src/components/onboarding/onboardingSwipe";
import { Button } from "@/src/components/ui/Button";
import { APP_MAX_CONTENT_WIDTH, PRIVACY_POLICY_URL } from "@/src/constants";
import {
    useNotificationsPermissions,
    useReducedMotionPreference,
} from "@/src/hooks";
import { loadAndroidPersonalCompartmentId } from "@/src/personalCompartmentId";

/**
 * First launch (Figma S1 `1469:6624`, each page's art in the illustration
 * panel: `OnboardingArt`): Welcome (what Conduit does) → Your privacy
 * (Accept and continue is required) → Stay up to date
 * (Turn on notifications / Not now; skipped when notifications need no
 * prompt) → Home, where the Home tour starts (`HomeTour`). Full-screen:
 * the bottom nav is hidden on this route (`navigationPolicy.ts`).
 * The pages also swipe (`OnboardingPager`), within the gates of
 * `onboardingSwipeBounds`: never forward past Your privacy before it is
 * accepted, never forward from Stay up to date.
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
    const pageCount = notificationsStep === "skip" ? 2 : 3;
    // The page count depends on the notification status, which resolves a
    // moment after mount: until then the pager's space is kept empty, so a
    // granted device never shows a fourth dot that then disappears. A failed
    // check counts as known (Stay up to date shows and asks).
    const pageCountKnown =
        permissions.data !== undefined || permissions.isError === true;
    const pageIndex = PAGES.indexOf(page);
    // A replay comes from an onboarded install: its privacy is accepted, so
    // it may swipe on past Your privacy; a first launch only once Accept and
    // continue was tapped.
    const [privacyAccepted, setPrivacyAccepted] = React.useState(replaying);
    const shownPages = PAGES.slice(0, Math.max(pageCount, pageIndex + 1));
    const swipeBounds = onboardingSwipeBounds({
        pages: shownPages,
        current: pageIndex,
        privacyAccepted,
        pageCountKnown,
    });
    const tapGuard = useSwipeTapGuard();
    const pagePosition = t("ONBOARDING_PAGE_POSITION_I18N.string", {
        current: pageIndex + 1,
        total: pageCount,
    });
    const titleRef = React.useRef<Text>(null);
    const [announcement, setAnnouncement] = React.useState("");
    const firstPage = React.useRef(true);
    React.useEffect(() => {
        // Screen readers start each page at its title, then hear where they
        // are ("Page 2 of 3"), however the page changed.
        if (Platform.OS !== "web" && titleRef.current)
            AccessibilityInfo.sendAccessibilityEvent(titleRef.current, "focus");
        if (firstPage.current) {
            firstPage.current = false;
            return;
        }
        if (Platform.OS === "web") setAnnouncement(pagePosition);
        else
            AccessibilityInfo.announceForAccessibilityWithOptions(
                pagePosition,
                { queue: true },
            );
        // Only page changes move focus and announce.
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
        // Tapped: from now on a swipe may pass Your privacy.
        setPrivacyAccepted(true);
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
        privacy: {
            title: t("ONBOARDING_PRIVACY_TITLE_I18N.string"),
            body: t("ONBOARDING_PRIVACY_BODY_I18N.string"),
        },
        notifications: {
            title: t("ONBOARDING_NOTIFICATIONS_TITLE_I18N.string"),
            body: t("ONBOARDING_NOTIFICATIONS_BODY_I18N.string"),
        },
    };

    /** A page's art, title and body (test IDs on the current page only). */
    function renderPage(index: number, active: boolean): React.ReactNode {
        const shown = PAGES[index];
        return (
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
                        backgroundColor: skin.firstRun.illustrationSurface,
                        alignItems: "center",
                        justifyContent: "center",
                        overflow: "hidden",
                    }}
                >
                    {shown === "welcome" ? (
                        <WelcomeArt
                            panelWidth={illustrationWidth}
                            panelHeight={illustrationHeight - 2}
                        />
                    ) : (
                        <OnboardingArt
                            kind={shown}
                            panelHeight={illustrationHeight}
                        />
                    )}
                </View>
                <Text
                    ref={active ? titleRef : undefined}
                    testID={active ? "onboarding-title" : undefined}
                    accessibilityRole="header"
                    style={[styles.title, { color: skin.home.text }]}
                >
                    {copy[shown].title}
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
                        testID={active ? "onboarding-body" : undefined}
                        style={[styles.body, { color: skin.home.text }]}
                    >
                        {copy[shown].body}
                    </Text>
                </View>
            </ScrollView>
        );
    }

    /**
     * A page's buttons (test IDs on the current page only). Presses that end
     * a swipe are ignored (`useSwipeTapGuard`).
     */
    function renderActions(index: number, active: boolean): React.ReactNode {
        const id = (testID: string) => (active ? testID : undefined);
        const shown = PAGES[index];
        if (shown === "welcome")
            return (
                <>
                    <Button
                        testID={id("onboarding-welcome-next")}
                        label={t("ONBOARDING_WELCOME_BUTTON_I18N.string")}
                        onPress={tapGuard.guard(() => setPage("privacy"))}
                    />
                    {/* Keeps the pager and Next where the later pages put
                        them (their second, text action). */}
                    <View style={styles.actionSpacer} />
                </>
            );
        if (shown === "privacy")
            return (
                <>
                    <Button
                        testID={id("onboarding-privacy-accept")}
                        label={t("ONBOARDING_PRIVACY_ACCEPT_I18N.string")}
                        loading={busy}
                        onPress={tapGuard.guard(() => void onAccept())}
                    />
                    <Button
                        testID={id("onboarding-privacy-policy")}
                        variant="text"
                        // APCA on the veiled sky (Figma's purple link
                        // measures Lc 54–66 there).
                        textColor={skin.home.text}
                        label={t("PRIVACY_POLICY_I18N.string")}
                        accessibilityLabel={t(
                            "LINK_TO_PRIVACY_POLICY_ACCESSIBILITY_I18N.string",
                        )}
                        onPress={tapGuard.guard(
                            () =>
                                void Linking.openURL(PRIVACY_POLICY_URL).catch(
                                    () => undefined,
                                ),
                        )}
                    />
                </>
            );
        return (
            <>
                <Button
                    testID={id("onboarding-notifications-enable")}
                    label={t("ONBOARDING_NOTIFICATIONS_ENABLE_I18N.string")}
                    loading={busy}
                    onPress={tapGuard.guard(() => void onEnableNotifications())}
                />
                <Button
                    testID={id("onboarding-notifications-not-now")}
                    variant="text"
                    textColor={skin.home.text}
                    label={t("ONBOARDING_NOTIFICATIONS_NOT_NOW_I18N.string")}
                    disabled={busy}
                    onPress={tapGuard.guard(goHome)}
                />
            </>
        );
    }

    return (
        <GestureHandlerRootView style={styles.fill}>
            <HomeSky />
            <View
                pointerEvents="none"
                style={[
                    StyleSheet.absoluteFill,
                    { backgroundColor: skin.firstRun.pageVeil },
                ]}
            />
            <SafeAreaView>
                <OnboardingPager
                    testID={`onboarding-${page}`}
                    pageCount={shownPages.length}
                    index={pageIndex}
                    bounds={swipeBounds}
                    swipeEnabled={!busy}
                    reducedMotion={reducedMotion}
                    onSwipeTo={(index) => setPage(PAGES[index])}
                    tapGuard={tapGuard}
                    dots={{
                        known: pageCountKnown,
                        count: pageCount,
                        accessibilityLabel: pagePosition,
                    }}
                    renderPage={renderPage}
                    renderActions={renderActions}
                />
            </SafeAreaView>
            {Platform.OS === "web" ? (
                // Web has no announcement API: a polite live region says
                // where a page change landed ("Page 2 of 3").
                <Text aria-live="polite" style={styles.liveRegion}>
                    {announcement}
                </Text>
            ) : null}
            {/* Fresh first launch only: a replay runs on an onboarded
                install, where rewriting storage mid-session is meaningless. */}
            {isE2E() && !replaying ? <E2EEarlierInstallSeed /> : null}
        </GestureHandlerRootView>
    );
}

const styles = StyleSheet.create({
    fill: {
        flex: 1,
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
    actionSpacer: {
        minHeight: 48,
    },
    /** Read by screen readers, never seen. */
    liveRegion: {
        position: "absolute",
        width: 1,
        height: 1,
        overflow: "hidden",
        opacity: 0,
    },
});
