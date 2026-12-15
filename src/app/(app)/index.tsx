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
import {
    InteractionManager,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    View,
    useWindowDimensions,
} from "react-native";
import {
    GestureHandlerRootView,
    type ScrollView,
} from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { formatExpiresAt } from "@/src/common/formatters";
import { ActionsArea } from "@/src/components/ActionsArea";
import { useConduitActions } from "@/src/components/ConduitActionsContext";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import {
    type GuidedFlowStep,
    useGuidedFlowPresence,
    useRemeasureHighlightTargets,
} from "@/src/components/guidedFlow";
import { CloudCard } from "@/src/components/home/CloudCard";
import { HomeAnchoredHintProvider } from "@/src/components/home/HomeAnchoredHintProvider";
import { HomeHeader, PairingButton } from "@/src/components/home/HomeHeader";
import { HomeLayout } from "@/src/components/home/HomeLayout";
import { HomeSky } from "@/src/components/home/HomeSky";
import { measureModalSource } from "@/src/components/home/MorphModalPanel";
import { PersonalPairingCard } from "@/src/components/home/PersonalPairingCard";
import { StationSwitch } from "@/src/components/home/StationSwitch";
import {
    ThisDeviceSection,
    useThisDeviceWaitingForPeers,
} from "@/src/components/home/ThisDeviceSection";
import {
    resolveCloudCapacity,
    resolveHomePersonalPairing,
} from "@/src/components/home/homeStationModel";
import {
    type HomeStationCardId,
    isCloudStationLive,
    resolveHomeOrbs,
} from "@/src/components/home/orb/homeOrbSemantics";
import { useHomeCards } from "@/src/components/home/useHomeCards";
import { useHomeMotionActive } from "@/src/components/home/useHomeMotionActive";
import {
    type StationSwitchFailure,
    useOptimisticStationSwitch,
} from "@/src/components/home/useOptimisticStationSwitch";
import { HomeTour } from "@/src/components/onboarding/HomeTour";
import { useFirstStationOnToast } from "@/src/components/onboarding/useFirstStationOnToast";
import { PERSONAL_PAIRING_FROM_HOME_HREF } from "@/src/components/pairing/pairingRoutes";
import { QUIET_HOURS_FROM_HOME_HREF } from "@/src/components/settings/settingsRoutes";
import { useToast } from "@/src/components/ui/Toast";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import {
    HostedCallToActionMode,
    resolveHostedCallToActionMode,
} from "@/src/hosted/experience/homeCallToAction";
import {
    useHostedExperienceInitialSessionResolved,
    useHostedExperienceLastAuthProvider,
    useHostedExperienceSnapshotBootstrapPending,
    useHostedExperienceState,
} from "@/src/hosted/experience/hooks";
import { isEntitlementAllowed } from "@/src/hosted/experience/stateMachine";
import { useHostedHomeWidgetData } from "@/src/hosted/homeStats";
import { supportsLocalConduitExperience } from "@/src/hosted/platform";
import { useInproxyContext } from "@/src/inproxy/context";
import {
    useInproxyCurrentCommonConnectedClients,
    useInproxyCurrentPersonalConnectedClients,
    useInproxyMustUpgrade,
    useInproxyStatus,
} from "@/src/inproxy/hooks";
import { useInproxyLastFailure } from "@/src/inproxy/proxyFailures";
import { RuntimeSettingsContext } from "@/src/inproxy/runtimeSettingsReact";
import { useNavigationClearance } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

const SWITCH_FAILURE_MESSAGE: Record<StationSwitchFailure, string> = {
    "start-failed": "HOME_STATION_START_FAILED_I18N.string",
    "stop-failed": "HOME_STATION_STOP_FAILED_I18N.string",
    "upgrade-required": "UPGRADE_REQUIRED_LOCAL_CONDUIT_I18N.string",
    preparing: "HOME_STATION_PREPARING_I18N.string",
};

const noSubscription = () => () => {};
const noSnapshot = () => null;

/**
 * This device's configured personal cap. Web has no local station and no
 * runtime settings owner (`context.web.tsx`), so it reads `null` there.
 */
function useLocalPersonalCap(): number | null {
    const owner = React.useContext(RuntimeSettingsContext);
    const snapshot = React.useSyncExternalStore(
        owner?.subscribe ?? noSubscription,
        owner?.getSnapshot ?? noSnapshot,
        owner?.getSnapshot ?? noSnapshot,
    );
    return snapshot?.baseline.maxPersonalClients ?? null;
}

export default function HomeScreen() {
    // “Hold to turn off” hints beside the switch and above the orb (none
    // while the Home tour shows).
    return (
        <HomeAnchoredHintProvider>
            <HomeScreenContent />
        </HomeAnchoredHintProvider>
    );
}

function HomeScreenContent() {
    const router = useRouter();
    const isFocused = useIsFocused();
    const win = useWindowDimensions();
    const insets = useSafeAreaInsets();
    const navigationClearance = useNavigationClearance();
    const state = useHostedExperienceState();
    const initialSessionResolved = useHostedExperienceInitialSessionResolved();
    const hostedSnapshotBootstrapPending =
        useHostedExperienceSnapshotBootstrapPending();
    const lastAuthProvider = useHostedExperienceLastAuthProvider();
    const { isPersonalPairingReady, toggleInproxy } = useInproxyContext();
    const localPersonalCap = useLocalPersonalCap();
    const { data: inproxyStatus } = useInproxyStatus();
    const { data: inproxyMustUpgrade } = useInproxyMustUpgrade();
    const lastInproxyFailure = useInproxyLastFailure();
    const { data: localPublicConnected } =
        useInproxyCurrentCommonConnectedClients();
    const { data: localPersonalConnected } =
        useInproxyCurrentPersonalConnectedClients();
    const { t, i18n } = useTranslation();
    const {
        openPersonalPairingModal,
        isPersonalPairingPreparing,
        isPersonalPairingShareReady,
        personalPairingNeedsReshare,
    } = useConduitActions();
    const { showToast } = useToast();
    const scrollRef = React.useRef<ScrollView>(null);
    const navigationScroll = useNavigationScroll(scrollRef);
    const pairingButtonRef = React.useRef<View>(null);
    const [heavyContentReady, setHeavyContentReady] = React.useState(false);

    const totalUsableWidth = Math.min(
        win.width - (insets.left + insets.right),
        APP_MAX_CONTENT_WIDTH,
    );

    React.useEffect(() => {
        if (!isFocused) {
            setHeavyContentReady(false);
            return;
        }

        let cancelled = false;
        let released = false;
        let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
        const releaseHeavyGate = () => {
            if (cancelled || released) {
                return;
            }
            released = true;
            if (fallbackTimer) {
                clearTimeout(fallbackTimer);
            }
            setHeavyContentReady(true);
        };
        const task = InteractionManager.runAfterInteractions(() => {
            releaseHeavyGate();
        });
        fallbackTimer = setTimeout(() => {
            releaseHeavyGate();
        }, 900);

        return () => {
            cancelled = true;
            task.cancel();
            if (fallbackTimer) {
                clearTimeout(fallbackTimer);
            }
        };
    }, [isFocused]);

    const conduits = state.conduitsSnapshot?.conduits ?? [];
    const hasHostedSession =
        state.authPhase === "authenticated" && state.session != null;
    const hasConduitsSnapshot = state.conduitsSnapshot != null;

    const entitlementAllowed = isEntitlementAllowed(state.entitlementSnapshot);
    const hostedCallToAction = resolveHostedCallToActionMode({
        initialSessionResolved,
        hasHostedSession,
        hasConduitsSnapshot,
        hostedSnapshotBootstrapPending:
            hostedSnapshotBootstrapPending &&
            hasHostedSession &&
            !hasConduitsSnapshot &&
            state.stationError == null,
        entitlementAllowed,
        entitlementSnapshot: state.entitlementSnapshot,
        stationPhase: state.stationPhase,
        conduits,
    });
    const { hasActiveHostedConduit, isHostedEntitlementResolving } =
        hostedCallToAction;
    const hostedCallToActionMode: HostedCallToActionMode =
        hostedCallToAction.mode;
    const hostedProvisioningReason =
        state.revenuecatPhase === "purchase_pending"
            ? "purchase_pending"
            : state.revenuecatPhase === "restore_pending"
              ? "restore_pending"
              : entitlementAllowed && state.stationPhase === "none"
                ? "station_none"
                : entitlementAllowed && state.stationPhase === "provisioning"
                  ? "station_provisioning"
                  : null;
    const showHostedProvisioningAction = hostedProvisioningReason != null;

    const showLocalExperience = supportsLocalConduitExperience();
    const shouldLoadHostedStats =
        initialSessionResolved && hasHostedSession && hasActiveHostedConduit;

    const {
        recent,
        isLoading: isMetricsLoading,
        updatedAt: hostedStatsUpdatedAt,
        isSyncing: isHostedStatsSyncing,
    } = useHostedHomeWidgetData(shouldLoadHostedStats);

    const personalConnected = recent?.personalActiveUsers ?? 0;
    const publicConnected = recent?.publicActiveUsers ?? 0;

    const localRunning = inproxyStatus === "RUNNING";
    // Orb motion (float, lights, ripple) and the switch and orb holds run
    // only while Home is focused and the app is in the foreground.
    const homeActive = useHomeMotionActive(isFocused);
    // One rule for the This Device card's waiting line and the orb ripple.
    const localWaitingForPeers = useThisDeviceWaitingForPeers();
    const stationSwitch = useOptimisticStationSwitch({
        status: inproxyStatus,
        toggle: toggleInproxy,
        failure: lastInproxyFailure,
        blockedReason: inproxyMustUpgrade
            ? "upgrade-required"
            : !isPersonalPairingReady
              ? "preparing"
              : null,
        onFailure: (failure) => showToast(t(SWITCH_FAILURE_MESSAGE[failure])),
    });
    // Orbs follow the optimistic LIVE/OFF state; rollback dims them again.
    const localPowered = showLocalExperience && stationSwitch.displayedOn;
    const showCloudCard =
        hasHostedSession && entitlementAllowed && hasActiveHostedConduit;
    const hostedStatusMetricsPending =
        showCloudCard && shouldLoadHostedStats && isMetricsLoading && !recent;
    const stationCardIds = React.useMemo(
        () => [
            ...(showLocalExperience ? ["this-device"] : []),
            ...(showCloudCard ? ["cloud"] : []),
        ],
        [showCloudCard, showLocalExperience],
    );
    const hasRecentHostedSignIn = !hasHostedSession && lastAuthProvider != null;
    const showRenew = state.entitlementSnapshot === "canceled_not_expired";
    // The Home card sits above the station cards in the feed, so an open
    // card never collides with it: cards keep their normal default. Only
    // the nav floats over the feed.
    const homeCards = useHomeCards({
        ids: stationCardIds,
        scrollRef,
        obscuredBottom: navigationClearance,
    });
    const stationCards = homeCards.cards;
    const cardFocus = homeCards.focus;
    const showPairingButton =
        showLocalExperience ||
        isPersonalPairingShareReady ||
        isPersonalPairingPreparing;

    // Home tour. It never calls the station owners itself; while it shows,
    // Home is hidden from assistive technology and only the spotlit control
    // takes touches (using it moves the tour on).
    const tourVisible = useGuidedFlowPresence().flowActive;
    const remeasureTourTargets = useRemeasureHighlightTargets();
    const remeasureFrame = React.useRef<number | null>(null);
    const cardReveal = cardFocus.reveal;
    const endCardReveal = cardFocus.endReveal;
    const handleTourStepWillChange = React.useCallback(
        (step: GuidedFlowStep) => {
            if (step.id !== "this-device") {
                endCardReveal();
                return;
            }
            // Scroll the card down to the bottom of the safe area (the nav
            // hides on that step), so its callout fits above it, and keep
            // it there while the step shows; the hole follows (remeasure on
            // scroll and feed layout, plus once after a non-animated or
            // settled scroll).
            cardReveal("this-device", insets.bottom);
            setTimeout(remeasureTourTargets, 450);
        },
        [cardReveal, endCardReveal, insets.bottom, remeasureTourTargets],
    );
    const handleTourActiveChange = React.useCallback(
        (active: boolean) => {
            if (!active) endCardReveal();
        },
        [endCardReveal],
    );
    useFirstStationOnToast({
        running: showLocalExperience && inproxyStatus === "RUNNING",
        suppressed: tourVisible,
    });

    // Real live counts only (connection lights are capped by `clampLights`,
    // never fabricated).
    const homeOrbs = resolveHomeOrbs({
        thisDevice: showLocalExperience
            ? {
                  live: localPowered,
                  waiting: localWaitingForPeers,
                  publicConnected: localRunning
                      ? (localPublicConnected ?? 0)
                      : 0,
                  personalConnected: localRunning
                      ? (localPersonalConnected ?? 0)
                      : 0,
              }
            : null,
        cloud: showCloudCard
            ? {
                  live: isCloudStationLive(conduits),
                  publicConnected,
                  personalConnected,
              }
            : null,
    });

    // “Tap to turn on” and the off main orb use the header switch's owner.
    const turnStationOn = () => stationSwitch.setOn(true);
    // Holding the live main orb turns it off, like holding the switch.
    const turnStationOff = () => stationSwitch.setOn(false);

    function openPairingModal(): void {
        // The PP button stays mounted so the modal can morph out of (and back into) it.
        void measureModalSource(pairingButtonRef.current).then((source) =>
            openPersonalPairingModal(source),
        );
    }

    function openQuietHours(): void {
        // Quiet hours page; pushed so Back returns Home.
        router.push(QUIET_HOURS_FROM_HOME_HREF);
    }

    function handleHostedPrimaryAction(): void {
        if (hostedCallToActionMode === "loading") {
            return;
        }

        if (hostedCallToActionMode === "preparing") {
            showToast(t("PREPARING_PERSONAL_PAIRING_I18N.string"));
            return;
        }

        if (hostedCallToActionMode === "share") {
            void openPairingModal();
            return;
        }

        router.push("/(app)/hosted-setup");
    }

    function onScroll(event: NativeSyntheticEvent<NativeScrollEvent>): void {
        cardFocus.onScroll(event);
        // A scroll moves the tour's This Device target without a layout
        // event: measure again (once per frame) so the spotlight follows.
        if (tourVisible && remeasureFrame.current === null) {
            remeasureFrame.current = requestAnimationFrame(() => {
                remeasureFrame.current = null;
                remeasureTourTargets();
            });
        }
    }

    // Global Personal Pairing card (`resolveHomePersonalPairing`): personal
    // connections of this device and of every account Cloud station (HCB's
    // account-wide `personal_active_users`) against their summed caps.
    const personalPairing = resolveHomePersonalPairing({
        pending: hostedStatusMetricsPending,
        thisDevice: showLocalExperience
            ? {
                  running: localRunning,
                  personalConnected: localPersonalConnected,
                  personalCap: localPersonalCap,
              }
            : null,
        cloud: showCloudCard
            ? {
                  personalActiveUsers: recent
                      ? recent.personalActiveUsers
                      : null,
                  conduits,
              }
            : null,
    });

    const stationCard = (id: HomeStationCardId, card: React.ReactNode) => (
        <View
            key={id}
            ref={cardFocus.cardRef(id)}
            onLayout={cardFocus.onCardLayout(id)}
        >
            {card}
        </View>
    );

    const homeLoading =
        (!showLocalExperience &&
            (!initialSessionResolved || isHostedEntitlementResolving)) ||
        !heavyContentReady;

    return (
        <GestureHandlerRootView style={{ flex: 1 }}>
            <View
                style={{ flex: 1 }}
                accessibilityElementsHidden={tourVisible}
                importantForAccessibility={
                    tourVisible ? "no-hide-descendants" : "auto"
                }
                aria-hidden={tourVisible ? true : undefined}
            >
                <HomeSky />
                <SafeAreaView includeBottomInset={false}>
                    <HomeLayout
                        testID="home-screen"
                        header={
                            <HomeHeader
                                stationSwitch={
                                    showLocalExperience ? (
                                        <StationSwitch
                                            value={stationSwitch.displayedOn}
                                            busy={stationSwitch.pending}
                                            onValueChange={stationSwitch.setOn}
                                            active={homeActive}
                                        />
                                    ) : null
                                }
                                pairingButton={
                                    showPairingButton ? (
                                        <PairingButton
                                            ref={pairingButtonRef}
                                            hasNotice={
                                                personalPairingNeedsReshare
                                            }
                                            onPress={openPairingModal}
                                        />
                                    ) : null
                                }
                            />
                        }
                        orbs={homeLoading ? null : homeOrbs}
                        loadingColor={
                            showLocalExperience ? "#6B7280" : "#8B5CF6"
                        }
                        stageWidth={totalUsableWidth}
                        orbsActive={homeActive}
                        onFocusStation={cardFocus.focus}
                        onTurnOn={
                            showLocalExperience ? turnStationOn : undefined
                        }
                        onTurnOff={
                            showLocalExperience ? turnStationOff : undefined
                        }
                        scrollRef={scrollRef}
                        scrollProps={navigationScroll}
                        onScroll={onScroll}
                        onScrollViewLayout={cardFocus.onScrollViewLayout}
                        stageAccessory={
                            !homeLoading && hasActiveHostedConduit ? (
                                <View
                                    testID="hosted-active"
                                    style={{ width: 1, height: 1 }}
                                    pointerEvents="none"
                                />
                            ) : null
                        }
                        onFeedLayout={(event) => {
                            cardFocus.onCardsLayout(event);
                            // A card above the tour's target that appears
                            // or grows moves the target without a layout
                            // event of its own.
                            if (tourVisible) remeasureTourTargets();
                        }}
                        feed={
                            <>
                                {/* Top slot: the Home card (Cloud CTA, sign-in,
                                restore, renew, provisioning, web hosting). */}
                                <ActionsArea
                                    hostedCallToActionMode={
                                        hostedCallToActionMode
                                    }
                                    hasRecentHostedSignIn={
                                        hasRecentHostedSignIn
                                    }
                                    showProvisioning={
                                        showHostedProvisioningAction
                                    }
                                    showRenew={showRenew}
                                    renewExpiresAt={formatExpiresAt(
                                        state.conduitsSnapshot?.entitlement
                                            ?.expires_at,
                                        i18n.language,
                                    )}
                                    onRenew={() =>
                                        router.push({
                                            pathname: "/(app)/hosted-setup",
                                            params: { intent: "renew" },
                                        })
                                    }
                                    onHostedCallToActionPress={
                                        handleHostedPrimaryAction
                                    }
                                />
                                {personalPairing ? (
                                    <PersonalPairingCard
                                        pool={personalPairing}
                                        onPress={() =>
                                            router.push(
                                                PERSONAL_PAIRING_FROM_HOME_HREF,
                                            )
                                        }
                                    />
                                ) : null}
                                {showLocalExperience
                                    ? stationCard(
                                          "this-device",
                                          <ThisDeviceSection
                                              expanded={
                                                  stationCards.openId ===
                                                  "this-device"
                                              }
                                              onToggle={() =>
                                                  stationCards.toggle(
                                                      "this-device",
                                                  )
                                              }
                                              focused={isFocused}
                                              onOpenQuietHours={openQuietHours}
                                              scrollRef={scrollRef}
                                              settingsOpen={
                                                  homeCards.stationSettingsOpen
                                              }
                                              onSettingsOpenChange={
                                                  homeCards.setStationSettingsOpen
                                              }
                                              emphasis={cardFocus.emphasisFor(
                                                  "this-device",
                                              )}
                                              onTurnOn={
                                                  stationSwitch.displayedOn
                                                      ? undefined
                                                      : turnStationOn
                                              }
                                          />,
                                      )
                                    : null}
                                {showCloudCard
                                    ? stationCard(
                                          "cloud",
                                          <CloudCard
                                              expanded={
                                                  stationCards.openId ===
                                                  "cloud"
                                              }
                                              onToggle={() =>
                                                  stationCards.toggle("cloud")
                                              }
                                              capacity={resolveCloudCapacity({
                                                  publicConnected,
                                                  personalConnected,
                                              })}
                                              metricsPending={
                                                  hostedStatusMetricsPending
                                              }
                                              emphasis={cardFocus.emphasisFor(
                                                  "cloud",
                                              )}
                                              sync={
                                                  shouldLoadHostedStats ||
                                                  hostedStatsUpdatedAt
                                                      ? {
                                                            updatedAt:
                                                                hostedStatsUpdatedAt,
                                                            isSyncing:
                                                                isHostedStatsSyncing,
                                                        }
                                                      : null
                                              }
                                          />,
                                      )
                                    : null}
                            </>
                        }
                        navigationClearance={navigationClearance}
                    />
                </SafeAreaView>
            </View>
            <HomeTour
                enabled={isFocused && !homeLoading}
                includeLocalStation={showLocalExperience}
                // Every start (automatic or replay) begins from the
                // first-launch layout at the top, whatever was left open:
                // no card covers the fixed main orb, and This Device fits
                // step 3 with its callout.
                onWillStart={homeCards.resetForTour}
                onStepWillChange={handleTourStepWillChange}
                onActiveChange={handleTourActiveChange}
            />
        </GestureHandlerRootView>
    );
}
