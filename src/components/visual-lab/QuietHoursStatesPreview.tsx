import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { Pressable, Text, View } from "react-native";
import {
    GestureHandlerRootView,
    ScrollView,
} from "react-native-gesture-handler";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { type AppSkinId } from "@/src/appearance/appSkins";
import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { useQuietHoursDiscardConfirmation } from "@/src/components/quietHours/QuietHoursDiscardConfirm";
import { QuietHoursPage } from "@/src/components/quietHours/QuietHoursPage";
import {
    QUIET_HOURS_DEFAULT_LOCAL,
    type QuietHoursOrigin,
} from "@/src/components/quietHours/quietHoursModel";
import { SettingsBackdrop } from "@/src/components/settings/SettingsScreenFrame";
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
import { localTimeToUtc } from "@/src/inproxy/reducedUsageTime";
import { InproxyRuntimeSettings } from "@/src/inproxy/runtimeSettings";
import { RuntimeSettingsContext } from "@/src/inproxy/runtimeSettingsReact";
import { getDefaultInproxyParameters } from "@/src/inproxy/utils";
import { NavigationClearanceProvider } from "@/src/layout/NavigationClearance";

/** Lab-only scenario id; rendered by VisualLabScreen outside the orb registry. */
export const QUIET_HOURS_STATES_SCENARIO_ID = "quiet-hours-states";

interface QuietHoursLabParams {
    /**
     * Stored schedule: none, overnight 22:00–07:00 local, or the default
     * daytime 09:00–17:00 local (`QUIET_HOURS_DEFAULT_LOCAL`).
     */
    readonly schedule: "off" | "overnight" | "daytime";
    readonly running: boolean;
    readonly peers: number;
    readonly fail: boolean;
    readonly invalid: boolean;
    readonly from: QuietHoursOrigin;
    readonly hour12: boolean;
}

/**
 * `qhState=off|on|overnight|daytime` (on = the default daytime schedule), `qhStation=on|off`
 * (default on), `qhPeers=<n>` (default 0), `qhFail=1` (every dispatch fails),
 * `qhInvalid=1` (opens with an invalid draft), `qhFrom=home|settings`,
 * `qhClock=24|12`.
 */
function readParams(): QuietHoursLabParams {
    const params = new URLSearchParams(
        typeof window === "undefined" ? "" : window.location.search,
    );
    const state = params.get("qhState");
    const peers = Number(params.get("qhPeers") ?? "0");
    return {
        schedule:
            state === "overnight"
                ? "overnight"
                : state === "on" || state === "daytime"
                  ? "daytime"
                  : "off",
        running: params.get("qhStation") !== "off",
        peers: Number.isFinite(peers) && peers >= 0 ? Math.floor(peers) : 0,
        fail: params.get("qhFail") === "1",
        invalid: params.get("qhInvalid") === "1",
        from: params.get("qhFrom") === "settings" ? "settings" : "home",
        hour12: params.get("qhClock") === "12",
    };
}

/** In-memory station: dispatch “succeeds” after 500ms, or fails with `qhFail=1`. */
function createFixtureOwner(params: QuietHoursLabParams) {
    const local =
        params.schedule === "overnight"
            ? { start: "22:00", end: "07:00" }
            : params.schedule === "daytime"
              ? QUIET_HOURS_DEFAULT_LOCAL
              : null;
    const base = {
        ...getDefaultInproxyParameters(),
        maxClients: 10,
        maxPersonalClients: 5,
        limitUpstreamBytesPerSecond: 4_000_000,
        limitDownstreamBytesPerSecond: 4_000_000,
        personalCompartmentId: "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g",
        ...(local
            ? {
                  reducedStartTime: localTimeToUtc(local.start) ?? undefined,
                  reducedEndTime: localTimeToUtc(local.end) ?? undefined,
                  reducedMaxClients: 3,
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
            if (params.fail) throw new Error("lab dispatch failure");
            return "dispatched";
        },
    });
    owner.replaceBaseline(base);
    owner.observe(params.running ? "RUNNING" : "STOPPED", null);
    owner.observeConnectedPeers(params.running ? params.peers : null);
    // An edit the schema rejects (reduced Public peers above the normal cap).
    if (params.invalid) owner.release({ reducedMaxClients: 25 });
    return owner;
}

function QuietHoursLabContent({
    params,
}: {
    readonly params: QuietHoursLabParams;
}) {
    const scrollRef = React.useRef<ScrollView>(null);
    const { pickTime, overlay } = useLabTimePicker();
    const { confirmDiscard } = useQuietHoursDiscardConfirmation();
    const [staged, setStaged] = React.useState(false);
    // Each “visit” mounts a fresh page, as leaving and reopening the route does.
    const [visit, setVisit] = React.useState(0);
    const leave = () => {
        const reopen = () => setVisit((count) => count + 1);
        if (staged)
            confirmDiscard({ onDiscard: reopen, onKeepEditing: () => {} });
        else reopen();
    };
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
                }}
            >
                <View testID="quiet-hours-lab">
                    <QuietHoursPage
                        key={visit}
                        from={params.from}
                        focused
                        scrollRef={scrollRef}
                        pickTime={pickTime}
                        clock={{ locale: "en-US", hour12: params.hour12 }}
                        onStagedChange={setStaged}
                    />
                </View>
                <Pressable
                    testID="lab-quiet-hours-leave"
                    accessibilityRole="button"
                    onPress={leave}
                    style={{
                        alignSelf: "flex-start",
                        marginTop: 24,
                        padding: 8,
                        borderWidth: 1,
                        borderColor: "#1A0F30",
                        backgroundColor: "#FFFFFF",
                    }}
                >
                    <Text style={{ color: "#1A0F30", fontSize: 14 }}>
                        {`Lab: leave the page (visit ${visit + 1})`}
                    </Text>
                </Pressable>
            </ScrollView>
            {overlay}
        </View>
    );
}

/**
 * Visual-lab Quiet hours (`/orb-lab?scenario=quiet-hours-states`): the real
 * Android page (`QuietHoursPage`) against an in-memory station, which the web
 * route never offers. The lab's labelled picker panel stands in for the
 * system time dialog; nothing is scheduled. “Lab: leave the page” stands in
 * for the back row / Android Back / tab tap (the route's
 * `useQuietHoursLeaveGuard`): with staged changes it opens the same
 * “Discard changes?” confirmation; leaving remounts a fresh page.
 */
export function QuietHoursStatesLab({
    skinId,
    ready,
}: {
    readonly skinId: AppSkinId;
    readonly ready: boolean;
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
                                            <QuietHoursLabContent
                                                key={skinId}
                                                params={params}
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
