import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import {
    GestureHandlerRootView,
    ScrollView,
} from "react-native-gesture-handler";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { type AppSkinId } from "@/src/appearance/appSkins";
import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { useRestartConsentPrompt } from "@/src/components/home/HomeRestartConfirmation";
import { QuietHoursPage } from "@/src/components/quietHours/QuietHoursPage";
import { useDiagnosticsAction } from "@/src/components/settings/DiagnosticsConfirmModal";
import {
    SettingsGroup,
    SettingsRow,
    SettingsTitle,
} from "@/src/components/settings/SettingsRows";
import { SettingsBackdrop } from "@/src/components/settings/SettingsScreenFrame";
import { ThisDeviceSettingsGroup } from "@/src/components/settings/ThisDeviceSettingsGroup";
import { ToastProvider } from "@/src/components/ui/Toast";
import { useLabTimePicker } from "@/src/components/visual-lab/LabTimePicker";
import {
    APP_MAX_CONTENT_WIDTH,
    QUERYKEY_INPROXY_ACTIVITY_STATS_READY,
    QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_CURRENT_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_STATUS,
} from "@/src/constants";
import { InproxyProvider } from "@/src/inproxy/context";
import { InproxyRuntimeSettings } from "@/src/inproxy/runtimeSettings";
import { RuntimeSettingsContext } from "@/src/inproxy/runtimeSettingsReact";
import type { DiagnosticsSendResult } from "@/src/inproxy/types";
import { getDefaultInproxyParameters } from "@/src/inproxy/utils";
import { NavigationClearanceProvider } from "@/src/layout/NavigationClearance";

/** Lab-only scenario id; rendered by VisualLabScreen outside the orb registry. */
export const SETTINGS_STATES_SCENARIO_ID = "settings-states";

type DiagnosticsOutcome = DiagnosticsSendResult | "hang";

const search = () =>
    new URLSearchParams(
        typeof window === "undefined" ? "" : window.location.search,
    );

interface SettingsStationParams {
    readonly running: boolean;
    /** Local connected peers the fixture reports (running only). */
    readonly peers: number;
    readonly quietHours: boolean;
    readonly page: "settings" | "quiet-hours";
}

/**
 * `settingsStation=on|off` (default off), `settingsPeers=<n>` (running
 * fixture's connected peers, default 3), `settingsQuietHours=1` (a stored
 * schedule) and `settingsPage=quiet-hours` (open the Quiet hours page).
 */
function readStationParams(): SettingsStationParams {
    const params = search();
    const peers = Number(params.get("settingsPeers") ?? "3");
    return {
        running: params.get("settingsStation") === "on",
        peers: Number.isFinite(peers) && peers >= 0 ? Math.floor(peers) : 3,
        quietHours: params.get("settingsQuietHours") === "1",
        page:
            params.get("settingsPage") === "quiet-hours"
                ? "quiet-hours"
                : "settings",
    };
}

/** In-memory station for the lab: dispatch “succeeds” after 500ms. */
function createFixtureOwner(params: SettingsStationParams) {
    const base = {
        ...getDefaultInproxyParameters(),
        maxClients: 10,
        maxPersonalClients: 5,
        personalCompartmentId: "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g",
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
    const owner = new InproxyRuntimeSettings(base, {
        async select(_next, guard) {
            const permission = guard.check();
            if (permission !== "current") return permission;
            guard.persisted();
            guard.dispatching();
            await new Promise((resolve) => setTimeout(resolve, 500));
            return "dispatched";
        },
    });
    owner.replaceBaseline(base);
    owner.observe(params.running ? "RUNNING" : "STOPPED", null);
    owner.observeConnectedPeers(params.running ? params.peers : null);
    return owner;
}

function readOutcome(): DiagnosticsOutcome {
    const value = search().get("diagnostics");
    const outcomes: readonly DiagnosticsOutcome[] = [
        "sent",
        "queued",
        "failed",
        "unavailable",
        "hang",
    ];
    return outcomes.find((outcome) => outcome === value) ?? "sent";
}

/**
 * Visual-lab Settings (`/orb-lab?scenario=settings-states`): the Android
 * Settings composition the browser route cannot show — Send Diagnostic as an
 * action row and This Device rendering the real shared `StationSettings`
 * (the Home component) against an in-memory fixture station — plus the
 * Quiet hours page its row opens (`QuietHoursPage`, lab picker panel). S12 confirm/Loading/toast are
 * driven by a fixture result; nothing is uploaded.
 * `diagnostics=sent|queued|failed|unavailable|hang` picks the result, which
 * arrives after 1.2s (the native observation would take as long as upload).
 */
function SettingsLabContent({
    initialPage,
}: {
    readonly initialPage: SettingsStationParams["page"];
}) {
    const { t } = useTranslation();
    const outcome = React.useMemo(readOutcome, []);
    const send = React.useCallback(async (): Promise<DiagnosticsSendResult> => {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        if (outcome === "hang") await new Promise(() => {});
        return outcome === "hang" ? "failed" : outcome;
    }, [outcome]);
    const openDiagnostics = useDiagnosticsAction(send);
    const row = React.useRef<View>(null);
    const scrollRef = React.useRef<ScrollView>(null);
    // Stands in for the `/(app)/quiet-hours` push the app performs.
    const [page, setPage] = React.useState(initialPage);
    useRestartConsentPrompt(page === "settings");
    const { pickTime, overlay } = useLabTimePicker();
    return (
        <View style={{ flex: 1 }}>
            <SettingsBackdrop />
            <ScrollView
                ref={scrollRef}
                contentContainerStyle={{
                    width: "100%",
                    maxWidth: APP_MAX_CONTENT_WIDTH,
                    alignSelf: "center",
                    paddingHorizontal: 16,
                    paddingTop: 8,
                    paddingBottom: 96,
                    gap: 20,
                }}
            >
                {page === "quiet-hours" ? (
                    <View testID="settings-lab">
                        <QuietHoursPage
                            from="settings"
                            focused
                            scrollRef={scrollRef}
                            pickTime={pickTime}
                            clock={{ locale: "en-US", hour12: false }}
                        />
                    </View>
                ) : (
                    <View testID="settings-lab" style={{ gap: 20 }}>
                        <SettingsTitle title={t("SETTINGS_I18N.string")} />
                        <ThisDeviceSettingsGroup
                            scrollRef={scrollRef}
                            onOpenQuietHours={() => setPage("quiet-hours")}
                        />
                        <SettingsGroup
                            heading={t("SETTINGS_SUPPORT_I18N.string")}
                        >
                            {/* Native Support rows (the lab doesn't
                                navigate). */}
                            <SettingsRow
                                testID="settings-welcome-screens"
                                icon="welcome-screens"
                                label={t(
                                    "SETTINGS_WELCOME_SCREENS_I18N.string",
                                )}
                                chevron
                                onPress={() => {}}
                            />
                            <SettingsRow
                                testID="settings-home-tour"
                                icon="home-tour"
                                label={t("SETTINGS_HOME_TOUR_I18N.string")}
                                chevron
                                divider
                                onPress={() => {}}
                            />
                            <SettingsRow
                                ref={row}
                                testID="settings-diagnostic"
                                icon="send"
                                label={t("SEND_DIAGNOSTIC_I18N.string")}
                                divider
                                onPress={() => openDiagnostics(row.current)}
                            />
                        </SettingsGroup>
                    </View>
                )}
            </ScrollView>
            {overlay}
        </View>
    );
}

/** Full-window lab stage with the shared screenshot readiness marker. */
export function SettingsStatesLab({
    skinId,
    ready,
}: {
    readonly skinId: AppSkinId;
    readonly ready: boolean;
}) {
    const params = React.useMemo(readStationParams, []);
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
        const peers = params.running ? params.peers : 0;
        created.setQueryData(
            [QUERYKEY_INPROXY_STATUS],
            params.running ? "RUNNING" : "STOPPED",
        );
        created.setQueryData(
            [QUERYKEY_INPROXY_ACTIVITY_STATS_READY],
            params.running,
        );
        created.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS],
            peers,
        );
        created.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS],
            0,
        );
        created.setQueryData(
            [QUERYKEY_INPROXY_CURRENT_CONNECTED_CLIENTS],
            peers,
        );
        return created;
    });
    const [owner] = React.useState(() => createFixtureOwner(params));
    React.useEffect(() => () => client.clear(), [client]);
    return (
        <AppSkinPreview skinId={skinId}>
            <div
                data-visualready={ready ? "true" : "false"}
                data-visualstage="native"
                style={{
                    width: "100vw",
                    height: "100vh",
                    position: "relative",
                    overflow: "hidden",
                    display: "flex",
                }}
            >
                <QueryClientProvider client={client}>
                    <NavigationClearanceProvider>
                        <ToastProvider>
                            <ModalProvider>
                                <InproxyProvider>
                                    <RuntimeSettingsContext.Provider
                                        value={owner}
                                    >
                                        <GestureHandlerRootView
                                            style={{ flex: 1 }}
                                        >
                                            <SettingsLabContent
                                                key={skinId}
                                                initialPage={params.page}
                                            />
                                        </GestureHandlerRootView>
                                        <ModalHost />
                                    </RuntimeSettingsContext.Provider>
                                </InproxyProvider>
                            </ModalProvider>
                        </ToastProvider>
                    </NavigationClearanceProvider>
                </QueryClientProvider>
            </div>
        </AppSkinPreview>
    );
}
