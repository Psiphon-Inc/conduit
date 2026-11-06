import {
    QueryClient,
    QueryClientProvider,
    useQueryClient,
} from "@tanstack/react-query";
import React from "react";
import { useTranslation } from "react-i18next";
import { View, useWindowDimensions } from "react-native";
import {
    GestureHandlerRootView,
    type ScrollView,
} from "react-native-gesture-handler";

import {
    AppAppearanceProvider,
    useAppAppearance,
} from "@/src/appearance/AppAppearance";
import { type AppSkinId } from "@/src/appearance/appSkins";
import { ActionsArea } from "@/src/components/ActionsArea";
import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import { PersonalPairingShareModal } from "@/src/components/PersonalPairingShareModal";
import {
    GuidedFlowPresenceProvider,
    HighlightTargetProvider,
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
    CLOUD_PERSONAL_PEER_CAP,
    resolveCloudCapacity,
    resolveGlobalPersonalPairing,
} from "@/src/components/home/homeStationModel";
import { resolveHomeOrbs } from "@/src/components/home/orb/homeOrbSemantics";
import { useHomeCards } from "@/src/components/home/useHomeCards";
import {
    type StationSwitchFailure,
    useOptimisticStationSwitch,
} from "@/src/components/home/useOptimisticStationSwitch";
import { FloatingBottomNav } from "@/src/components/nav/FloatingBottomNav";
import { HomeTour } from "@/src/components/onboarding/HomeTour";
import { BlurGlassScope } from "@/src/components/ui/BlurGlass";
import { ToastProvider, useToast } from "@/src/components/ui/Toast";
import {
    QUERYKEY_CONDUIT_NAME,
    QUERYKEY_INPROXY_ACTIVITY_STATS_READY,
    QUERYKEY_INPROXY_CURRENT_ANNOUNCING_WORKERS,
    QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_CURRENT_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_STATUS,
} from "@/src/constants";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";
import { HostedPromotionProvider } from "@/src/hosted-promotion/HostedPromotion";
import { InproxyProvider } from "@/src/inproxy/context";
import {
    INPROXY_LAST_FAILURE_QUERY_KEY,
    useInproxyLastFailure,
} from "@/src/inproxy/proxyFailures";
import { InproxyRuntimeSettings } from "@/src/inproxy/runtimeSettings";
import {
    RuntimeSettingsContext,
    useInproxyRuntimeSettings,
} from "@/src/inproxy/runtimeSettingsReact";
import type { InproxyStatusEnum } from "@/src/inproxy/types";
import { getDefaultInproxyParameters } from "@/src/inproxy/utils";
import {
    NavigationClearanceProvider,
    useNavigationClearance,
    usePublishNavigationClearance,
} from "@/src/layout/NavigationClearance";

/**
 * Visual-lab Home state matrix (`/orb-lab?scenario=home-states`). Renders the
 * real Home header, switch, station cards, Home cards, pairing modal and
 * restart confirmation against an in-memory fixture station, because web has
 * no local station. Fixture counts are lab-only; the app never shows them.
 *
 * Query parameters: `homeStation=off|on`, `homeFailure=native` (native start
 * failure report → immediate rollback), `homeFailure=stall` (no report →
 * 1.5s deadline backstop), `homeFailure=late` (success after the deadline →
 * reconciles to LIVE), `homeCloud=none|owned|signed-out`,
 * `homePromotion=visible|dismissed` (a stored dismissal; web ignores it),
 * `homeExpanded=this-device|cloud|none`,
 * `homeSettings=1`, `homeQuietHours=1`, `homeRunningHint=1`,
 * `homeLoadFailed=1`, `homePeers=<n>` (running fixture's connected peers,
 * default 22 = 18 Public + 4 Personal; `0` releases restart without a prompt,
 * and shows the waiting state: the running fixture always announces).
 * The orbs use the real `HomeOrbs`/`resolveHomeOrbs` with the fixture
 * counts (Cloud owned: 52 Public + 35 Personal); orb taps focus the cards.
 * Each connected peer is a connection light at its orbs (clamped to 12 per
 * orb; `homePeers=3` shows 3): lab stills pin the light clock at the frame
 * Reduce Motion shows, `play=1` flies them.
 * With Cloud owned, the expanded Cloud card ends with the real
 * `StatsSyncStatusRow` as on Home (fixed fixture time);
 * `homeSync=updated|syncing` (default `updated`).
 * `homeTour=1` runs the Home tour (all four steps, the same
 * `HomeTour` as Home, persisting nothing) over this fixture, so the web
 * verifier can check the local-station steps web Home doesn't have. As on
 * Home, the tour first resets the fixture to the first-launch layout
 * (`useHomeCards`), so `homeSettings=1` (or `homeExpanded`) with
 * `homeTour=1` starts the tour from a Home that had cards left open.
 */
export function HomeStatesPreview({
    initialSkin,
    frozen = true,
}: {
    readonly initialSkin: AppSkinId;
    /** `play=1` runs the orbs' idle motion under the blurred nav (frame-pacing proxy). */
    readonly frozen?: boolean;
}) {
    const params = React.useMemo(readParams, []);
    const [client] = React.useState(() => {
        const created = new QueryClient({
            defaultOptions: {
                queries: {
                    retry: false,
                    gcTime: Infinity,
                    staleTime: Infinity,
                },
            },
        });
        const running = params.station === "on";
        created.setQueryData([QUERYKEY_CONDUIT_NAME], "Dave’s Conduit");
        created.setQueryData(
            [QUERYKEY_INPROXY_STATUS],
            running ? "RUNNING" : "STOPPED",
        );
        created.setQueryData([QUERYKEY_INPROXY_ACTIVITY_STATS_READY], running);
        created.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_ANNOUNCING_WORKERS],
            running ? LAB_ANNOUNCING_WORKERS : 0,
        );
        const personal = running ? Math.min(4, params.peers) : 0;
        created.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS],
            running ? params.peers - personal : 0,
        );
        created.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS],
            personal,
        );
        created.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_CONNECTED_CLIENTS],
            running ? params.peers : 0,
        );
        return created;
    });
    const [skinStorage] = React.useState(() => {
        let value: string = initialSkin;
        return {
            getItem: async () => value,
            setItem: async (_key: string, next: string) => {
                value = next;
            },
        };
    });
    const [promotionStorage] = React.useState(() => ({
        getItem: async () =>
            params.promotion === "dismissed" ? String(Date.now()) : null,
        setItem: async () => {},
    }));
    const [owner] = React.useState(() => {
        const base = {
            ...getDefaultInproxyParameters(),
            maxClients: params.station === "on" ? 25 : 2,
            maxPersonalClients: 5,
            personalCompartmentId:
                "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g",
            ...(params.quietHours
                ? {
                      reducedStartTime: "22:00",
                      reducedEndTime: "06:30",
                      reducedMaxClients: 1,
                      reducedLimitUpstreamBytesPerSecond: 1_000_000,
                      reducedLimitDownstreamBytesPerSecond: 1_000_000,
                  }
                : {}),
        };
        const created = new InproxyRuntimeSettings(base, {
            async select(_next, guard) {
                const permission = guard.check();
                if (permission !== "current") return permission;
                guard.persisted();
                guard.dispatching();
                await new Promise((resolve) => setTimeout(resolve, 500));
                return "dispatched";
            },
        });
        // Running hint: storage holds newer values than the running baseline.
        if (params.runningHint)
            created.replaceBaseline({ ...base, maxClients: 6 });
        created.replaceBaseline(base, { persisted: !params.runningHint });
        if (params.loadFailed) created.storageLoadFailed();
        created.observe(params.station === "on" ? "RUNNING" : "STOPPED", null);
        created.observeConnectedPeers(
            params.station === "on" ? params.peers : null,
        );
        return created;
    });
    React.useEffect(() => () => client.clear(), [client]);
    return (
        <QueryClientProvider client={client}>
            <AppAppearanceProvider storage={skinStorage}>
                <NavigationClearanceProvider>
                    <ToastProvider>
                        <HostedPromotionProvider storage={promotionStorage}>
                            <ModalProvider>
                                <InproxyProvider>
                                    <RuntimeSettingsContext.Provider
                                        value={owner}
                                    >
                                        <GestureHandlerRootView
                                            style={{ flex: 1 }}
                                        >
                                            <HighlightTargetProvider>
                                                <GuidedFlowPresenceProvider>
                                                    <HomeAnchoredHintProvider>
                                                        <HomeStatesContent
                                                            params={params}
                                                            owner={owner}
                                                            frozen={frozen}
                                                        />
                                                    </HomeAnchoredHintProvider>
                                                </GuidedFlowPresenceProvider>
                                            </HighlightTargetProvider>
                                        </GestureHandlerRootView>
                                        <ModalHost />
                                    </RuntimeSettingsContext.Provider>
                                </InproxyProvider>
                            </ModalProvider>
                        </HostedPromotionProvider>
                    </ToastProvider>
                </NavigationClearanceProvider>
            </AppAppearanceProvider>
        </QueryClientProvider>
    );
}

interface HomeLabParams {
    readonly station: "off" | "on";
    readonly failure: "none" | "native" | "stall" | "late";
    readonly cloud: "none" | "owned" | "signed-out";
    readonly promotion: "visible" | "dismissed";
    readonly expanded: "this-device" | "cloud" | "none" | null;
    readonly settings: boolean;
    readonly quietHours: boolean;
    readonly runningHint: boolean;
    readonly loadFailed: boolean;
    readonly peers: number;
    readonly sync: "updated" | "syncing";
    readonly tour: boolean;
}

function readParams(): HomeLabParams {
    const search = new URLSearchParams(
        typeof window === "undefined" ? "" : window.location.search,
    );
    const pick = <T extends string>(key: string, values: readonly T[], d: T) =>
        values.find((value) => value === search.get(key)) ?? d;
    const expanded = search.get("homeExpanded");
    return {
        station: pick("homeStation", ["off", "on"] as const, "off"),
        failure: pick(
            "homeFailure",
            ["none", "native", "stall", "late"] as const,
            "none",
        ),
        cloud: pick(
            "homeCloud",
            ["none", "owned", "signed-out"] as const,
            "none",
        ),
        promotion: pick(
            "homePromotion",
            ["visible", "dismissed"] as const,
            "visible",
        ),
        expanded:
            expanded === "this-device" ||
            expanded === "cloud" ||
            expanded === "none"
                ? expanded
                : null,
        settings: search.get("homeSettings") === "1",
        quietHours: search.get("homeQuietHours") === "1",
        runningHint: search.get("homeRunningHint") === "1",
        loadFailed: search.get("homeLoadFailed") === "1",
        peers: (() => {
            const value = Number(search.get("homePeers") ?? "22");
            return Number.isFinite(value) && value >= 0
                ? Math.floor(value)
                : 22;
        })(),
        sync: pick("homeSync", ["updated", "syncing"] as const, "updated"),
        tour: search.get("homeTour") === "1",
    };
}

/** Workers the running fixture announces with (spare capacity). */
const LAB_ANNOUNCING_WORKERS = 2;

const FAILURE_MESSAGES: Record<StationSwitchFailure, string> = {
    "start-failed": "HOME_STATION_START_FAILED_I18N.string",
    "stop-failed": "HOME_STATION_STOP_FAILED_I18N.string",
    "upgrade-required": "UPGRADE_REQUIRED_LOCAL_CONDUIT_I18N.string",
    preparing: "HOME_STATION_PREPARING_I18N.string",
};

function HomeStatesContent({
    params,
    owner,
    frozen,
}: {
    readonly params: HomeLabParams;
    readonly owner: InproxyRuntimeSettings;
    readonly frozen: boolean;
}) {
    const { t } = useTranslation();
    const { skin } = useAppAppearance();
    const client = useQueryClient();
    const { showToast } = useToast();
    const { openModal, isOpen } = useModal();
    const win = useWindowDimensions();
    const clearance = useNavigationClearance();
    const publish = usePublishNavigationClearance();
    const [navHeight, setNavHeight] = React.useState(56);
    const scrollRef = React.useRef<ScrollView>(null);
    const pairingRef = React.useRef<View>(null);
    React.useEffect(() => publish(navHeight + 24), [navHeight, publish]);
    const [status, setStatus] = React.useState<InproxyStatusEnum>(
        params.station === "on" ? "RUNNING" : "STOPPED",
    );
    const lastFailure = useInproxyLastFailure();
    const failureSequence = React.useRef(0);
    const report = (next: InproxyStatusEnum) => {
        const running = next === "RUNNING";
        client.setQueryData([QUERYKEY_INPROXY_STATUS], next);
        client.setQueryData([QUERYKEY_INPROXY_ACTIVITY_STATS_READY], running);
        client.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_ANNOUNCING_WORKERS],
            running ? LAB_ANNOUNCING_WORKERS : 0,
        );
        // The fixture's live counts follow the reported state, so the
        // This Device tiles, the orbs and the Personal Pairing card agree.
        const personal = running ? Math.min(4, params.peers) : 0;
        client.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS],
            running ? params.peers - personal : 0,
        );
        client.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS],
            personal,
        );
        client.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_CONNECTED_CLIENTS],
            running ? params.peers : 0,
        );
        owner.observe(next);
        owner.observeConnectedPeers(running ? params.peers : null);
        setStatus(next);
    };
    const station = useOptimisticStationSwitch({
        status,
        failure: lastFailure,
        deadlineMs: 1500,
        onFailure: (failure) => showToast(t(FAILURE_MESSAGES[failure])),
        toggle: async () => {
            const next = status === "RUNNING" ? "STOPPED" : "RUNNING";
            if (params.failure === "stall") return;
            if (params.failure === "native" && next === "RUNNING") {
                setTimeout(
                    () =>
                        client.setQueryData(INPROXY_LAST_FAILURE_QUERY_KEY, {
                            action: "inProxyStartFailed",
                            sequence: ++failureSequence.current,
                        }),
                    300,
                );
                return;
            }
            setTimeout(
                () => report(next),
                params.failure === "late" ? 2500 : 300,
            );
        },
    });
    const ids = ["this-device", ...(params.cloud === "owned" ? ["cloud"] : [])];
    const actionsMode = params.cloud === "owned" ? "share" : "setup";
    const homeCards = useHomeCards({
        ids,
        scrollRef,
        obscuredBottom: clearance,
        initialStationSettingsOpen: params.settings,
    });
    const cards = homeCards.cards;
    const initialExpansion = React.useRef(false);
    React.useEffect(() => {
        if (initialExpansion.current) return;
        initialExpansion.current = true;
        if (params.expanded === "cloud" || params.expanded === "this-device")
            cards.open(params.expanded);
        else if (params.expanded === "none" && cards.openId)
            cards.toggle(cards.openId);
    }, [cards, params.expanded]);
    const powered = station.displayedOn;
    const cardFocus = homeCards.focus;
    const remeasureTourTargets = useRemeasureHighlightTargets();
    const running = status === "RUNNING";
    const personalPeers = running ? Math.min(4, params.peers) : 0;
    const { state: runtimeSettings } = useInproxyRuntimeSettings();
    // Same sums as Home: this device's personal peers + the Cloud fixture's.
    const personalPairing = resolveGlobalPersonalPairing({
        sources: [
            {
                connected: personalPeers,
                cap: runtimeSettings.baseline.maxPersonalClients,
            },
            ...(params.cloud === "owned"
                ? [{ connected: 35, cap: CLOUD_PERSONAL_PEER_CAP }]
                : []),
        ],
    });
    // Home's rule for the waiting line and the orb ripple.
    const waitingForPeers = useThisDeviceWaitingForPeers();
    const orbs = resolveHomeOrbs({
        thisDevice: {
            live: powered,
            waiting: waitingForPeers,
            publicConnected: running ? params.peers - personalPeers : 0,
            personalConnected: personalPeers,
        },
        cloud:
            params.cloud === "owned"
                ? { live: true, publicConnected: 52, personalConnected: 35 }
                : null,
    });
    const navigation = (
        <View
            pointerEvents={isOpen ? "none" : "box-none"}
            // As AppBottomNav: inert beneath the modal scrim, not hidden.
            aria-hidden={isOpen ? true : undefined}
            accessibilityElementsHidden={isOpen}
            importantForAccessibility={isOpen ? "no-hide-descendants" : "auto"}
            style={{
                position: "absolute",
                bottom: 8,
                left: 0,
                right: 0,
                backgroundColor: "transparent",
            }}
        >
            <FloatingBottomNav
                activeTab="home"
                onLayout={(event) =>
                    setNavHeight(event.nativeEvent.layout.height)
                }
                onSelectTab={() => scrollRef.current?.scrollTo({ y: 0 })}
                onOpenRyve={() => showToast("Open Ryve action invoked")}
            />
        </View>
    );
    return (
        <View
            testID="home-lab"
            style={{ flex: 1, minHeight: win.height, overflow: "hidden" }}
        >
            <BlurGlassScope overlay={navigation}>
                <HomeSky />
                <HomeLayout
                    header={
                        <HomeHeader
                            stationSwitch={
                                <StationSwitch
                                    value={station.displayedOn}
                                    busy={station.pending}
                                    onValueChange={station.setOn}
                                />
                            }
                            pairingButton={
                                <PairingButton
                                    ref={pairingRef}
                                    onPress={() =>
                                        void measureModalSource(
                                            pairingRef.current,
                                        ).then((source) =>
                                            openModal(
                                                <PersonalPairingShareModal
                                                    source={source}
                                                    personalCompartmentId="jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g"
                                                    wrapperBaseUrl={null}
                                                />,
                                            ),
                                        )
                                    }
                                />
                            }
                        />
                    }
                    orbs={orbs}
                    stageWidth={Math.min(win.width, APP_MAX_CONTENT_WIDTH)}
                    frozen={frozen}
                    onFocusStation={cardFocus.focus}
                    onTurnOn={() => station.setOn(true)}
                    onTurnOff={() => station.setOn(false)}
                    scrollRef={scrollRef}
                    onScroll={(event) => {
                        cardFocus.onScroll(event);
                        if (params.tour) remeasureTourTargets();
                    }}
                    onScrollViewLayout={cardFocus.onScrollViewLayout}
                    onFeedLayout={(event) => {
                        cardFocus.onCardsLayout(event);
                        if (params.tour) remeasureTourTargets();
                    }}
                    feed={
                        <>
                            <ActionsArea
                                hostedCallToActionMode={actionsMode}
                                hasRecentHostedSignIn={
                                    params.cloud === "signed-out"
                                }
                                onHostedCallToActionPress={() =>
                                    showToast("Lab: opens Conduit Cloud setup")
                                }
                            />
                            {personalPairing ? (
                                <PersonalPairingCard
                                    pool={personalPairing}
                                    onPress={() =>
                                        showToast(
                                            "Lab: opens the Personal Pairing page",
                                        )
                                    }
                                />
                            ) : null}
                            <View
                                ref={cardFocus.cardRef("this-device")}
                                onLayout={cardFocus.onCardLayout("this-device")}
                            >
                                <ThisDeviceSection
                                    expanded={cards.openId === "this-device"}
                                    onToggle={() => cards.toggle("this-device")}
                                    focused
                                    onOpenQuietHours={() =>
                                        showToast(
                                            "Lab: opens the Quiet hours page",
                                        )
                                    }
                                    scrollRef={scrollRef}
                                    settingsOpen={homeCards.stationSettingsOpen}
                                    onSettingsOpenChange={
                                        homeCards.setStationSettingsOpen
                                    }
                                    emphasis={cardFocus.emphasisFor(
                                        "this-device",
                                    )}
                                    onTurnOn={
                                        station.displayedOn
                                            ? undefined
                                            : () => station.setOn(true)
                                    }
                                />
                            </View>
                            {params.cloud === "owned" ? (
                                <View
                                    ref={cardFocus.cardRef("cloud")}
                                    onLayout={cardFocus.onCardLayout("cloud")}
                                >
                                    <CloudCard
                                        expanded={cards.openId === "cloud"}
                                        onToggle={() => cards.toggle("cloud")}
                                        capacity={resolveCloudCapacity({
                                            publicConnected: 52,
                                            personalConnected: 35,
                                        })}
                                        metricsPending={false}
                                        emphasis={cardFocus.emphasisFor(
                                            "cloud",
                                        )}
                                        sync={{
                                            updatedAt: "2026-10-27T13:28:00Z",
                                            isSyncing:
                                                params.sync === "syncing",
                                        }}
                                    />
                                </View>
                            ) : null}
                        </>
                    }
                    navigationClearance={clearance}
                />
            </BlurGlassScope>
            <HomeTour
                mode="lab"
                enabled={params.tour}
                includeLocalStation
                // As Home: the tour starts from the first-launch layout
                // (`homeSettings=1` with `homeTour=1` checks that).
                onWillStart={homeCards.resetForTour}
                onActiveChange={(active) => {
                    if (!active) cardFocus.endReveal();
                }}
                onStepWillChange={(step) => {
                    if (step.id !== "this-device") {
                        cardFocus.endReveal();
                        return;
                    }
                    // The lab has no safe-area insets.
                    cardFocus.reveal("this-device", 0);
                    setTimeout(remeasureTourTargets, 450);
                }}
            />
            <View
                testID="home-lab-skin"
                accessibilityLabel={skin.id}
                style={{ width: 0, height: 0 }}
            />
        </View>
    );
}
