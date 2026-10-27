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
    ActivityIndicator,
    InteractionManager,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    View,
    useWindowDimensions,
} from "react-native";
// Gesture-handler ScrollView so station sliders can block its scroll while dragging.
import {
    GestureHandlerRootView,
    ScrollView,
} from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { formatExpiresAt } from "@/src/common/formatters";
import { ActionsArea } from "@/src/components/ActionsArea";
import { useConduitActions } from "@/src/components/ConduitActionsContext";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { StatsSyncStatusRow } from "@/src/components/StatsSyncStatusRow";
import { CloudCard } from "@/src/components/home/CloudCard";
import { HomeHeader, PairingButton } from "@/src/components/home/HomeHeader";
import { HomeSky } from "@/src/components/home/HomeSky";
import { measureModalSource } from "@/src/components/home/MorphModalPanel";
import { useSingleOpenStationCard } from "@/src/components/home/StationCard";
import { StationSwitch } from "@/src/components/home/StationSwitch";
import { ThisDeviceSection } from "@/src/components/home/ThisDeviceSection";
import { resolveCloudCapacity } from "@/src/components/home/homeStationModel";
import { HomeOrbs } from "@/src/components/home/orb/HomeOrbs";
import {
    homeOrbScale,
    homeOrbStageHeight,
} from "@/src/components/home/orb/homeOrbGeometry";
import {
    type HomeStationCardId,
    isCloudStationLive,
    resolveHomeOrbs,
} from "@/src/components/home/orb/homeOrbSemantics";
import {
    type StationSwitchFailure,
    useOptimisticStationSwitch,
} from "@/src/components/home/useOptimisticStationSwitch";
import { useStationCardFocus } from "@/src/components/home/useStationCardFocus";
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
import { useNavigationClearance } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

/** Home cards sit 12 above the floating nav (clearance includes a 16 gap). */
const HOME_CARDS_NAV_GAP = 12;
const NAVIGATION_CONTENT_GAP = 16;

const SWITCH_FAILURE_MESSAGE: Record<StationSwitchFailure, string> = {
    "start-failed": "HOME_STATION_START_FAILED_I18N.string",
    "stop-failed": "HOME_STATION_STOP_FAILED_I18N.string",
    "upgrade-required": "UPGRADE_REQUIRED_LOCAL_CONDUIT_I18N.string",
    preparing: "HOME_STATION_PREPARING_I18N.string",
};

export default function HomeScreen() {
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
    } = useConduitActions();
    const { showToast } = useToast();
    const scrollRef = React.useRef<ScrollView>(null);
    const navigationScroll = useNavigationScroll(scrollRef);
    const pairingButtonRef = React.useRef<View>(null);
    const [homeCardsHeight, setHomeCardsHeight] = React.useState(0);
    const [heavyContentReady, setHeavyContentReady] = React.useState(false);

    const totalUsableWidth = Math.min(
        win.width - (insets.left + insets.right),
        APP_MAX_CONTENT_WIDTH,
    );
    const orbStageHeight = homeOrbStageHeight(homeOrbScale(totalUsableWidth));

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
    const stationCards = useSingleOpenStationCard(stationCardIds);
    const showPairingButton =
        showLocalExperience ||
        isPersonalPairingShareReady ||
        isPersonalPairingPreparing;

    const homeCardsBottom =
        navigationClearance - NAVIGATION_CONTENT_GAP + HOME_CARDS_NAV_GAP;
    const scrollPaddingBottom =
        homeCardsHeight > 0
            ? homeCardsBottom + homeCardsHeight + NAVIGATION_CONTENT_GAP
            : navigationClearance;
    const cardFocus = useStationCardFocus({
        open: stationCards.open,
        scrollRef,
        obscuredBottom: scrollPaddingBottom,
    });

    // Real live counts only (peer marks are capped, never fabricated).
    const homeOrbs = resolveHomeOrbs({
        thisDevice: showLocalExperience
            ? {
                  live: localPowered,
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

    function openPairingModal(): void {
        // The PP button stays mounted so the modal can morph out of (and back into) it.
        void measureModalSource(pairingButtonRef.current).then((source) =>
            openPersonalPairingModal(source),
        );
    }

    function openQuietHours(): void {
        // Interim Quiet hours page (rebuilds it); pushed so Back returns Home.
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
        navigationScroll.onScroll?.(event);
        cardFocus.onScroll(event);
    }

    const stationCard = (id: HomeStationCardId, card: React.ReactNode) => (
        <View key={id} onLayout={cardFocus.onCardLayout(id)}>
            {card}
        </View>
    );

    return (
        <GestureHandlerRootView style={{ flex: 1 }}>
            <HomeSky />
            <SafeAreaView includeBottomInset={false}>
                <View
                    testID="home-screen"
                    style={{
                        flex: 1,
                        width: "100%",
                        maxWidth: APP_MAX_CONTENT_WIDTH,
                        alignSelf: "center",
                    }}
                >
                    <HomeHeader
                        stationSwitch={
                            showLocalExperience ? (
                                <StationSwitch
                                    value={stationSwitch.displayedOn}
                                    busy={stationSwitch.pending}
                                    onValueChange={stationSwitch.setOn}
                                />
                            ) : null
                        }
                        pairingButton={
                            showPairingButton ? (
                                <PairingButton
                                    ref={pairingButtonRef}
                                    onPress={openPairingModal}
                                />
                            ) : null
                        }
                    />
                    <ScrollView
                        ref={scrollRef}
                        {...navigationScroll}
                        onScroll={onScroll}
                        onLayout={cardFocus.onScrollViewLayout}
                        contentContainerStyle={{
                            paddingBottom: scrollPaddingBottom,
                        }}
                        showsVerticalScrollIndicator={false}
                    >
                        {(!showLocalExperience &&
                            (!initialSessionResolved ||
                                isHostedEntitlementResolving)) ||
                        !heavyContentReady ? (
                            <View
                                style={{
                                    width: totalUsableWidth,
                                    height: orbStageHeight,
                                    justifyContent: "center",
                                    alignItems: "center",
                                }}
                            >
                                <ActivityIndicator
                                    size="small"
                                    color={
                                        showLocalExperience
                                            ? "#6B7280"
                                            : "#8B5CF6"
                                    }
                                />
                            </View>
                        ) : (
                            <>
                                {hasActiveHostedConduit ? (
                                    <View
                                        testID="hosted-active"
                                        style={{ width: 1, height: 1 }}
                                        pointerEvents="none"
                                    />
                                ) : null}
                                <HomeOrbs
                                    orbs={homeOrbs}
                                    width={totalUsableWidth}
                                    active={isFocused}
                                    onFocusStation={cardFocus.focus}
                                />
                            </>
                        )}
                        <View
                            testID="home-station-cards"
                            onLayout={cardFocus.onCardsLayout}
                            style={{ paddingHorizontal: 16, gap: 12 }}
                        >
                            {showLocalExperience
                                ? stationCard(
                                      "this-device",
                                      <ThisDeviceSection
                                          expanded={
                                              stationCards.openId ===
                                              "this-device"
                                          }
                                          onToggle={() =>
                                              stationCards.toggle("this-device")
                                          }
                                          focused={isFocused}
                                          onOpenQuietHours={openQuietHours}
                                          scrollRef={scrollRef}
                                          emphasis={cardFocus.emphasisFor(
                                              "this-device",
                                          )}
                                      />,
                                  )
                                : null}
                            {showCloudCard
                                ? stationCard(
                                      "cloud",
                                      <CloudCard
                                          expanded={
                                              stationCards.openId === "cloud"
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
                                      />,
                                  )
                                : null}
                            {shouldLoadHostedStats || hostedStatsUpdatedAt ? (
                                <StatsSyncStatusRow
                                    updatedAt={hostedStatsUpdatedAt}
                                    isSyncing={isHostedStatsSyncing}
                                />
                            ) : null}
                        </View>
                    </ScrollView>
                    <View
                        pointerEvents="box-none"
                        onLayout={(event) =>
                            setHomeCardsHeight(event.nativeEvent.layout.height)
                        }
                        style={{
                            position: "absolute",
                            left: 16,
                            right: 16,
                            bottom: homeCardsBottom,
                        }}
                    >
                        <ActionsArea
                            hostedCallToActionMode={hostedCallToActionMode}
                            hasRecentHostedSignIn={
                                !hasHostedSession && lastAuthProvider != null
                            }
                            showProvisioning={showHostedProvisioningAction}
                            showRenew={
                                state.entitlementSnapshot ===
                                "canceled_not_expired"
                            }
                            renewExpiresAt={formatExpiresAt(
                                state.conduitsSnapshot?.entitlement?.expires_at,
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
                    </View>
                </View>
            </SafeAreaView>
        </GestureHandlerRootView>
    );
}
