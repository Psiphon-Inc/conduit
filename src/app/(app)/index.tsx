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
    Platform,
    View,
    useWindowDimensions,
} from "react-native";
// Gesture-handler ScrollView so station sliders can block its scroll while dragging.
import {
    GestureHandlerRootView,
    ScrollView,
} from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useConduitKeyPair } from "@/src/auth/hooks";
import { isPerf } from "@/src/common/e2e";
import { formatExpiresAt } from "@/src/common/formatters";
import { ActionsArea } from "@/src/components/ActionsArea";
import { useConduitActions } from "@/src/components/ConduitActionsContext";
import { HostedConduitModal } from "@/src/components/HostedConduitModal";
import { LocalConduitModal } from "@/src/components/LocalConduitModal";
import { useModal } from "@/src/components/ModalStore";
import { SafeAreaView } from "@/src/components/SafeAreaView";
import { SkyBox, SkyBoxGradientState } from "@/src/components/SkyBox";
import { StatsSyncStatusRow } from "@/src/components/StatsSyncStatusRow";
import { CloudCard } from "@/src/components/home/CloudCard";
import { HomeHeader, PairingButton } from "@/src/components/home/HomeHeader";
import { measureModalSource } from "@/src/components/home/MorphModalPanel";
import { useSingleOpenStationCard } from "@/src/components/home/StationCard";
import { StationSwitch } from "@/src/components/home/StationSwitch";
import { ThisDeviceSection } from "@/src/components/home/ThisDeviceSection";
import { resolveCloudCapacity } from "@/src/components/home/homeStationModel";
import {
    type StationSwitchFailure,
    useOptimisticStationSwitch,
} from "@/src/components/home/useOptimisticStationSwitch";
import {
    OrbEvolutionLevel,
    OrbScene,
    OrbSceneActivityLane,
    OrbSceneHostedOrbPressEvent,
    OrbSceneProvisioningMarker,
    OrbVisualMode,
} from "@/src/components/orb-scene/OrbScene";
import {
    resolveEvolutionLevel,
    toOrbLevelFromCount,
} from "@/src/components/orb-scene/orbUtils";
import { QUIET_HOURS_FROM_HOME_HREF } from "@/src/components/settings/settingsRoutes";
import { useToast } from "@/src/components/ui/Toast";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import {
    resolveHostedConduitBytes,
    resolveHostedConduitConnectedCount,
} from "@/src/hosted/conduitDisplay";
import { readHostedRuntimeConfig } from "@/src/hosted/config";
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
import {
    OrbHostedTrack,
    deriveHostedProvisioningMarkers,
} from "@/src/hosted/homeOrbScene";
import { useHostedHomeWidgetData } from "@/src/hosted/homeStats";
import { supportsLocalConduitExperience } from "@/src/hosted/platform";
import { useInproxyContext } from "@/src/inproxy/context";
import {
    useInproxyCurrentConnectedClients,
    useInproxyMustUpgrade,
    useInproxyStatus,
    useInproxyTotalBytesTransferred,
} from "@/src/inproxy/hooks";
import { useInproxyLastFailure } from "@/src/inproxy/proxyFailures";
import { getProxyId } from "@/src/inproxy/utils";
import { useNavigationClearance } from "@/src/layout/NavigationClearance";
import { useNavigationScroll } from "@/src/layout/NavigationScroll";

/** Orb stage between the 56px header and the station cards. */
const ORB_STAGE_MIN_HEIGHT = 220;
const ORB_STAGE_MAX_HEIGHT = 340;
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
    const runtimeConfig = React.useMemo(readHostedRuntimeConfig, []);
    const conduitKeyPair = useConduitKeyPair();
    const state = useHostedExperienceState();
    const initialSessionResolved = useHostedExperienceInitialSessionResolved();
    const hostedSnapshotBootstrapPending =
        useHostedExperienceSnapshotBootstrapPending();
    const lastAuthProvider = useHostedExperienceLastAuthProvider();
    const { isPersonalPairingReady, toggleInproxy } = useInproxyContext();
    const { data: inproxyStatus } = useInproxyStatus();
    const { data: inproxyMustUpgrade } = useInproxyMustUpgrade();
    const lastInproxyFailure = useInproxyLastFailure();
    const { data: localConnectedPeers } = useInproxyCurrentConnectedClients();
    const { data: localTotalBytesTransferred } =
        useInproxyTotalBytesTransferred();
    const { t, i18n } = useTranslation();
    const { openModal, closeModal, isOpen: bgBlur } = useModal();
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
    const [orbHint, setOrbHint] = React.useState<string | null>(null);
    const [selectedHostedConduitId, setSelectedHostedConduitId] =
        React.useState<string | null>(null);
    const [preferredMainConduitId, setPreferredMainConduitId] = React.useState<
        string | null
    >(null);
    const [heavyContentReady, setHeavyContentReady] = React.useState(false);
    const orbHintTimeoutRef = React.useRef<ReturnType<
        typeof setTimeout
    > | null>(null);

    const totalUsableHeight = Math.max(
        0,
        win.height - insets.top - navigationClearance,
    );
    const totalUsableWidth = Math.min(
        win.width - (insets.left + insets.right),
        APP_MAX_CONTENT_WIDTH,
    );
    const orbSceneHeight = Math.max(
        ORB_STAGE_MIN_HEIGHT,
        Math.min(ORB_STAGE_MAX_HEIGHT, totalUsableHeight * 0.36),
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
    const isIosNoSubscriptionState =
        Platform.OS === "ios" && !entitlementAllowed;
    const shouldLoadHostedStats =
        initialSessionResolved && hasHostedSession && hasActiveHostedConduit;

    const {
        summary,
        recent,
        isLoading: isMetricsLoading,
        updatedAt: hostedStatsUpdatedAt,
        isSyncing: isHostedStatsSyncing,
    } = useHostedHomeWidgetData(shouldLoadHostedStats);

    const personalConnected = recent?.personalActiveUsers ?? 0;
    const publicConnected = recent?.publicActiveUsers ?? 0;

    const entitlementRecord =
        (state.conduitsSnapshot?.entitlement as Record<
            string,
            unknown
        > | null) ?? null;
    const rawEvolutionLevel = entitlementRecord?.["evolution_level"];
    const remoteEvolutionLevel = resolveEvolutionLevel(rawEvolutionLevel);
    const hostedConduitsForScene = React.useMemo(
        () =>
            entitlementAllowed
                ? conduits
                      .filter(
                          (conduit) =>
                              conduit.status === "active" ||
                              conduit.status === "provisioning",
                      )
                      .sort((a, b) => {
                          // Public first (small orb, index 0),
                          // personal second (large orb, index 1).
                          const scopeRank = (
                              scope: "personal" | "public" | undefined,
                          ) => {
                              if (scope === "public") {
                                  return 0;
                              }
                              if (scope === "personal") {
                                  return 1;
                              }
                              return 2;
                          };

                          const rankDiff =
                              scopeRank(a.traffic_scope) -
                              scopeRank(b.traffic_scope);
                          if (rankDiff !== 0) {
                              return rankDiff;
                          }

                          return a.conduit_id.localeCompare(b.conduit_id);
                      })
                      .slice(0, 2)
                : [],
        [conduits, entitlementAllowed],
    );

    const showHostedSummary =
        entitlementAllowed && hostedConduitsForScene.length > 0;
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
    // Orbs and sky follow the optimistic LIVE/OFF state; rollback dims them again.
    const localPowered = showLocalExperience && stationSwitch.displayedOn;
    const hostedStatusMetricsPending =
        showHostedSummary &&
        shouldLoadHostedStats &&
        isMetricsLoading &&
        !recent;
    const localSceneConnectedPeers = localRunning ? localConnectedPeers : 0;
    const localProxyId = React.useMemo(() => {
        if (!conduitKeyPair.data?.publicKey) {
            return null;
        }

        return getProxyId(conduitKeyPair.data);
    }, [conduitKeyPair.data]);
    const showCloudCard =
        hasHostedSession && entitlementAllowed && hasActiveHostedConduit;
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

    const skyBoxGradientState: SkyBoxGradientState = entitlementAllowed
        ? localPowered
            ? 3
            : 2
        : localPowered
          ? 1
          : 0;

    const hostedTracks = React.useMemo<OrbHostedTrack[]>(
        () =>
            hostedConduitsForScene.map((conduit) => {
                const scope = conduit.traffic_scope ?? "personal";
                const connectedCount =
                    scope === "public" ? publicConnected : personalConnected;
                return {
                    id: conduit.conduit_id,
                    connectedCount,
                    conduitStatus: conduit.status,
                    hostStatus: conduit.host_state?.status,
                };
            }),
        [hostedConduitsForScene, personalConnected, publicConnected],
    );
    const usePerfStressScene =
        isPerf() && process.env.EXPO_PUBLIC_PERF_STRESS_SCENE === "1";
    const useDevSimulatedSceneData =
        __DEV__ && runtimeConfig.devSimulatedDataEnabled;
    const useSimulatedSceneData =
        useDevSimulatedSceneData || usePerfStressScene;
    const [simulatedHostedTick, setSimulatedHostedTick] = React.useState(0);
    React.useEffect(() => {
        if (!useDevSimulatedSceneData || usePerfStressScene) {
            return;
        }
        const interval = setInterval(() => {
            setSimulatedHostedTick((tick) => tick + 1);
        }, 1400);
        return () => {
            clearInterval(interval);
        };
    }, [useDevSimulatedSceneData, usePerfStressScene]);
    const simulatedHostedTracks = React.useMemo<OrbHostedTrack[]>(() => {
        if (!useSimulatedSceneData) {
            return [];
        }

        if (usePerfStressScene) {
            return [
                {
                    id: "perf-hosted-active",
                    connectedCount: 12,
                    conduitStatus: "active",
                },
                {
                    id: "perf-hosted-idle",
                    connectedCount: 0,
                    conduitStatus: "active",
                },
            ];
        }

        const cycleA = [2, 3, 1, 4, 2];
        const cycleB = [1, 0, 2, 1, 3];
        const indexA = simulatedHostedTick % cycleA.length;
        const indexB = (simulatedHostedTick + 2) % cycleB.length;

        return [
            {
                id: "dev-sim-hosted-primary",
                connectedCount: cycleA[indexA],
                conduitStatus: "active",
            },
            {
                id: "dev-sim-hosted-secondary",
                connectedCount: cycleB[indexB],
                conduitStatus: "active",
            },
        ];
    }, [simulatedHostedTick, usePerfStressScene, useSimulatedSceneData]);
    const orbSceneHostedTracks = isIosNoSubscriptionState
        ? []
        : useSimulatedSceneData
          ? simulatedHostedTracks
          : hostedTracks;

    const orbSlotMap = React.useMemo(() => {
        if (
            !preferredMainConduitId ||
            showLocalExperience ||
            orbSceneHostedTracks.length < 2
        ) {
            return undefined;
        }
        const idx = orbSceneHostedTracks.findIndex(
            (t) => t.id === preferredMainConduitId,
        );
        if (idx < 0 || idx === orbSceneHostedTracks.length - 1) {
            return undefined;
        }
        const map = orbSceneHostedTracks.map((_, i) => i);
        const lastIdx = orbSceneHostedTracks.length - 1;
        map[idx] = lastIdx;
        map[lastIdx] = idx;
        return map;
    }, [preferredMainConduitId, orbSceneHostedTracks, showLocalExperience]);
    const derivedConduitOrbCount =
        (showLocalExperience ? 1 : 0) + orbSceneHostedTracks.length;
    const derivedOrbEvolutionLevel = toOrbLevelFromCount(
        derivedConduitOrbCount,
    );
    const maxSceneEvolutionLevel: OrbEvolutionLevel = showLocalExperience
        ? 3
        : 2;
    const baseOrbEvolutionLevel: OrbEvolutionLevel = showLocalExperience
        ? toOrbLevelFromCount(derivedConduitOrbCount)
        : entitlementAllowed
          ? (remoteEvolutionLevel ?? derivedOrbEvolutionLevel)
          : 0;
    const orbEvolutionLevel = Math.min(
        baseOrbEvolutionLevel,
        maxSceneEvolutionLevel,
    ) as OrbEvolutionLevel;

    const orbActivityLanes = React.useMemo(() => {
        if (isIosNoSubscriptionState) {
            return [];
        }

        const lanes: OrbSceneActivityLane[] = [];

        if (showLocalExperience) {
            if (orbEvolutionLevel === 1) {
                lanes.push({
                    id: "local",
                    orbIndex: 0,
                    connectedCount: localSceneConnectedPeers,
                    exitXRatio: 0.5,
                    exitYRatio: 0.0,
                });
                return lanes;
            }

            if (orbEvolutionLevel === 2) {
                if (orbSceneHostedTracks[0]) {
                    lanes.push({
                        id: orbSceneHostedTracks[0].id,
                        orbIndex: 0,
                        connectedCount: orbSceneHostedTracks[0].connectedCount,
                        exitXRatio: 0.46,
                        exitYRatio: 0.22,
                    });
                }
                lanes.push({
                    id: "local",
                    orbIndex: 1,
                    connectedCount: localSceneConnectedPeers,
                    exitXRatio: 0.5,
                    exitYRatio: 0.075,
                });
                return lanes;
            }

            if (orbEvolutionLevel >= 3) {
                if (orbSceneHostedTracks[0]) {
                    lanes.push({
                        id: orbSceneHostedTracks[0].id,
                        orbIndex: 0,
                        connectedCount: orbSceneHostedTracks[0].connectedCount,
                        exitXRatio: 0.43,
                        exitYRatio: 0.22,
                    });
                }
                lanes.push({
                    id: "local",
                    orbIndex: 1,
                    connectedCount: localSceneConnectedPeers,
                    exitXRatio: 0.5,
                    exitYRatio: 0.075,
                });
                if (orbSceneHostedTracks[1]) {
                    lanes.push({
                        id: orbSceneHostedTracks[1].id,
                        orbIndex: 2,
                        connectedCount: orbSceneHostedTracks[1].connectedCount,
                        exitXRatio: 0.57,
                        exitYRatio: 0.18,
                    });
                }
            }

            return lanes;
        }

        orbSceneHostedTracks.forEach((track, index) => {
            lanes.push({
                id: track.id,
                orbIndex: index,
                connectedCount: track.connectedCount,
                exitXRatio:
                    orbEvolutionLevel <= 1
                        ? 0.5
                        : index === 0
                          ? 0.46
                          : index === 1
                            ? 0.54
                            : 0.58,
                exitYRatio:
                    orbEvolutionLevel <= 1
                        ? 0.22
                        : index === 0
                          ? 0.22
                          : index === 1
                            ? 0.2
                            : 0.18,
            });
        });

        return lanes;
    }, [
        isIosNoSubscriptionState,
        orbSceneHostedTracks,
        localSceneConnectedPeers,
        orbEvolutionLevel,
        showLocalExperience,
    ]);

    const hostedConduitByOrbIndex = React.useMemo(() => {
        const mapping = new Map<
            number,
            (typeof hostedConduitsForScene)[number]
        >();
        if (showLocalExperience) {
            if (orbEvolutionLevel >= 2 && hostedConduitsForScene[0]) {
                mapping.set(0, hostedConduitsForScene[0]);
            }
            if (orbEvolutionLevel >= 3 && hostedConduitsForScene[1]) {
                mapping.set(2, hostedConduitsForScene[1]);
            }
            return mapping;
        }

        hostedConduitsForScene.forEach((conduit, index) => {
            mapping.set(index, conduit);
        });
        return mapping;
    }, [hostedConduitsForScene, orbEvolutionLevel, showLocalExperience]);
    const selectedHostedOrbIndex = React.useMemo(() => {
        if (!selectedHostedConduitId) {
            return null;
        }
        const lane = orbActivityLanes.find(
            (entry) => entry.id === selectedHostedConduitId,
        );
        return lane?.orbIndex ?? null;
    }, [orbActivityLanes, selectedHostedConduitId]);
    const provisioningMarkers = React.useMemo<OrbSceneProvisioningMarker[]>(
        () =>
            deriveHostedProvisioningMarkers(
                orbSceneHostedTracks,
                orbActivityLanes,
            ),
        [orbActivityLanes, orbSceneHostedTracks],
    );

    const orbVisualModes = React.useMemo(() => {
        if (isIosNoSubscriptionState) {
            return ["off", "off", "off"] as OrbVisualMode[];
        }

        const modes: OrbVisualMode[] = ["off", "off", "off"];
        const hostedMode = (connectedCount: number): OrbVisualMode => {
            return connectedCount > 0 ? "in_use" : "announcing";
        };

        if (showLocalExperience) {
            const localMode: OrbVisualMode = localPowered
                ? localRunning && localConnectedPeers > 0
                    ? "in_use"
                    : "announcing"
                : "off";

            if (orbEvolutionLevel === 1) {
                modes[0] = localMode;
                return modes;
            }

            if (orbEvolutionLevel === 2) {
                if (orbSceneHostedTracks[0]) {
                    modes[0] = hostedMode(
                        orbSceneHostedTracks[0].connectedCount,
                    );
                }
                modes[1] = localMode;
                return modes;
            }

            if (orbEvolutionLevel >= 3) {
                if (orbSceneHostedTracks[0]) {
                    modes[0] = hostedMode(
                        orbSceneHostedTracks[0].connectedCount,
                    );
                }
                modes[1] = localMode;
                if (orbSceneHostedTracks[1]) {
                    modes[2] = hostedMode(
                        orbSceneHostedTracks[1].connectedCount,
                    );
                }
            }
            return modes;
        }

        orbSceneHostedTracks.forEach((track, index) => {
            if (index > 2) {
                return;
            }
            modes[index] = hostedMode(track.connectedCount);
        });

        return modes;
    }, [
        isIosNoSubscriptionState,
        orbSceneHostedTracks,
        localConnectedPeers,
        localPowered,
        localRunning,
        orbEvolutionLevel,
        showLocalExperience,
    ]);

    const localOrbIndex: number | null = showLocalExperience
        ? orbEvolutionLevel === 1
            ? 0
            : orbEvolutionLevel >= 2
              ? 1
              : null
        : null;

    const orbTapAction =
        showLocalExperience || orbEvolutionLevel === 0
            ? handleOrbPress
            : undefined;
    const orbLongPressAction =
        showLocalExperience && localRunning ? handleOrbLongPress : undefined;
    const statusOpacity =
        showLocalExperience && !localRunning && !entitlementAllowed ? 0 : 1;

    const showDefaultOrbHint: string | null =
        orbHint == null
            ? isIosNoSubscriptionState
                ? null
                : showLocalExperience && !localPowered
                  ? t("TAP_TO_TURN_ON_I18N.string")
                  : !showLocalExperience && isMetricsLoading
                    ? t("SYNCING_HOSTED_USAGE_METRICS_I18N.string")
                    : null
            : orbHint;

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

    function clearOrbHintTimeout() {
        if (orbHintTimeoutRef.current) {
            clearTimeout(orbHintTimeoutRef.current);
            orbHintTimeoutRef.current = null;
        }
    }

    function showOrbHint(message: string) {
        clearOrbHintTimeout();
        setOrbHint(message);
        orbHintTimeoutRef.current = setTimeout(() => {
            setOrbHint(null);
        }, 2600);
    }

    React.useEffect(() => {
        return () => {
            clearOrbHintTimeout();
        };
    }, []);

    function dismissHostedModal() {
        closeModal();
        setSelectedHostedConduitId(null);
    }

    React.useEffect(() => {
        if (!selectedHostedConduitId) {
            return;
        }
        const stillExists = conduits.some(
            (conduit) => conduit.conduit_id === selectedHostedConduitId,
        );
        if (!stillExists) {
            dismissHostedModal();
        }
    }, [conduits, selectedHostedConduitId]);

    function handleHostedPrimaryAction(): void {
        dismissHostedModal();
        if (hostedCallToActionMode === "loading") {
            return;
        }

        if (hostedCallToActionMode === "preparing") {
            showOrbHint(t("PREPARING_PERSONAL_PAIRING_I18N.string"));
            return;
        }

        if (hostedCallToActionMode === "share") {
            void openPairingModal();
            return;
        }

        router.push("/(app)/hosted-setup");
    }

    function handleOrbPress(): void {
        dismissHostedModal();
        if (!showLocalExperience) {
            handleHostedPrimaryAction();
            return;
        }

        if (inproxyMustUpgrade) {
            showOrbHint(t("UPGRADE_REQUIRED_LOCAL_CONDUIT_I18N.string"));
            return;
        }

        if (!isPersonalPairingReady) {
            showOrbHint(t("PREPARING_I18N.string"));
            return;
        }

        if (inproxyStatus === "RUNNING") {
            openModal(
                <LocalConduitModal
                    connectedCount={localConnectedPeers ?? 0}
                    bytesTransferred={localTotalBytesTransferred ?? 0}
                    proxyId={localProxyId}
                    onClose={dismissHostedModal}
                    onTurnOff={() => {
                        dismissHostedModal();
                        stationSwitch.setOn(false);
                    }}
                />,
            );
            return;
        }

        stationSwitch.setOn(true);
    }

    function handleOrbLongPress(): void {
        dismissHostedModal();
        if (!showLocalExperience) {
            handleHostedPrimaryAction();
            return;
        }

        if (inproxyMustUpgrade) {
            showOrbHint(t("UPGRADE_REQUIRED_LOCAL_CONDUIT_I18N.string"));
            return;
        }

        if (!isPersonalPairingReady) {
            showOrbHint(t("PREPARING_I18N.string"));
            return;
        }

        if (inproxyStatus === "RUNNING") {
            clearOrbHintTimeout();
            setOrbHint(null);
            stationSwitch.setOn(false);
            return;
        }
    }

    function handleHostedOrbPress(event: OrbSceneHostedOrbPressEvent): void {
        const conduit = hostedConduitByOrbIndex.get(event.orbIndex);
        if (!conduit) {
            return;
        }
        setSelectedHostedConduitId(conduit.conduit_id);
        const connectedCount = resolveHostedConduitConnectedCount(
            conduit.traffic_scope,
            personalConnected,
            publicConnected,
        );
        const bytesTransferred = resolveHostedConduitBytes(
            conduit.traffic_scope,
            summary?.personal.bytesTransferred ?? 0,
            summary?.public.bytesTransferred ?? 0,
        );
        // The big center slot is the last index in the non-local layout.
        // Only offer "set as main" when the tapped orb is a satellite.
        const isAlreadyMain =
            showLocalExperience ||
            orbSceneHostedTracks.length < 2 ||
            (orbSlotMap
                ? orbSlotMap[event.orbIndex] === orbSceneHostedTracks.length - 1
                : event.orbIndex === orbSceneHostedTracks.length - 1);

        openModal(
            <HostedConduitModal
                conduit={conduit}
                connectedCount={connectedCount}
                bytesTransferred={bytesTransferred}
                onClose={dismissHostedModal}
                onSetAsMain={
                    isAlreadyMain
                        ? undefined
                        : () => {
                              setPreferredMainConduitId(conduit.conduit_id);
                              dismissHostedModal();
                          }
                }
            />,
        );
    }

    const homeCardsBottom =
        navigationClearance - NAVIGATION_CONTENT_GAP + HOME_CARDS_NAV_GAP;
    const scrollPaddingBottom =
        homeCardsHeight > 0
            ? homeCardsBottom + homeCardsHeight + NAVIGATION_CONTENT_GAP
            : navigationClearance;

    return (
        <GestureHandlerRootView style={{ flex: 1 }}>
            <SkyBox gradientState={skyBoxGradientState} />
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
                        contentContainerStyle={{
                            paddingBottom: scrollPaddingBottom,
                        }}
                        showsVerticalScrollIndicator={false}
                    >
                        {!showLocalExperience &&
                        (!initialSessionResolved ||
                            isHostedEntitlementResolving) ? (
                            <View
                                style={{
                                    width: totalUsableWidth,
                                    height: orbSceneHeight,
                                    justifyContent: "center",
                                    alignItems: "center",
                                }}
                            >
                                <ActivityIndicator
                                    size="small"
                                    color="#8B5CF6"
                                />
                            </View>
                        ) : !heavyContentReady ? (
                            <View
                                style={{
                                    width: totalUsableWidth,
                                    height: orbSceneHeight,
                                    justifyContent: "center",
                                    alignItems: "center",
                                }}
                            >
                                <ActivityIndicator
                                    size="small"
                                    color="#6B7280"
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
                                <OrbScene
                                    width={totalUsableWidth}
                                    height={orbSceneHeight}
                                    applyBlur={bgBlur}
                                    maxVisibleOrbs={showLocalExperience ? 3 : 2}
                                    evolutionLevel={orbEvolutionLevel}
                                    themeLevel={skyBoxGradientState}
                                    pressHint={showDefaultOrbHint}
                                    activityLanes={orbActivityLanes}
                                    provisioningMarkers={provisioningMarkers}
                                    orbModes={orbVisualModes}
                                    localOrbIndex={localOrbIndex}
                                    highlightedOrbIndex={selectedHostedOrbIndex}
                                    onPress={orbTapAction}
                                    onHostedOrbPress={handleHostedOrbPress}
                                    onLongPress={orbLongPressAction}
                                    statusOpacity={statusOpacity}
                                    orbRadiusScale={1}
                                    statusTopRatio={0.72}
                                    pressDisabled={
                                        !showLocalExperience &&
                                        isHostedEntitlementResolving
                                    }
                                    accessibilityLabel={
                                        showLocalExperience
                                            ? t(
                                                  "LOCAL_CONDUIT_SCENE_ACCESSIBILITY_I18N.string",
                                              )
                                            : t(
                                                  "HOSTED_CONDUIT_SCENE_ACCESSIBILITY_I18N.string",
                                              )
                                    }
                                    testID="orb-primary"
                                    orbSlotMap={orbSlotMap}
                                />
                            </>
                        )}
                        <View
                            testID="home-station-cards"
                            style={{ paddingHorizontal: 16, gap: 12 }}
                        >
                            {showLocalExperience ? (
                                <ThisDeviceSection
                                    expanded={
                                        stationCards.openId === "this-device"
                                    }
                                    onToggle={() =>
                                        stationCards.toggle("this-device")
                                    }
                                    focused={isFocused}
                                    onOpenQuietHours={openQuietHours}
                                    scrollRef={scrollRef}
                                />
                            ) : null}
                            {showCloudCard ? (
                                <CloudCard
                                    expanded={stationCards.openId === "cloud"}
                                    onToggle={() =>
                                        stationCards.toggle("cloud")
                                    }
                                    capacity={resolveCloudCapacity({
                                        publicConnected,
                                        personalConnected,
                                    })}
                                    metricsPending={hostedStatusMetricsPending}
                                />
                            ) : null}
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
