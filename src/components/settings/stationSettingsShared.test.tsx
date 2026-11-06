import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRef } from "react";
import { AppState, Platform, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { ConduitSettings } from "@/src/components/ConduitSettings";
import { EditableNumberSlider } from "@/src/components/EditableNumberSlider";
import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { StationSettings } from "@/src/components/home/StationSettings";
import { ThisDeviceSection } from "@/src/components/home/ThisDeviceSection";
import {
    consumeHomeTourReplay,
    useHomeTourReplayRequested,
} from "@/src/components/onboarding/homeTourReplay";
import { ThisDeviceSettingsGroup } from "@/src/components/settings/ThisDeviceSettingsGroup";
import {
    HOME_HREF,
    QUIET_HOURS_FROM_HOME_HREF,
    QUIET_HOURS_HREF,
    WELCOME_SCREENS_REPLAY_HREF,
} from "@/src/components/settings/settingsRoutes";
import { ToastProvider } from "@/src/components/ui/Toast";
import {
    QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
    QUERYKEY_INPROXY_KEYPAIR,
} from "@/src/constants";
import i18nService from "@/src/i18n/i18n";
import translation from "@/src/i18n/locales/en/translation.json";
import { InproxyProvider } from "@/src/inproxy/context";
import type { ConduitModuleAPI } from "@/src/inproxy/module";
import { useInproxyRuntimeSettings } from "@/src/inproxy/runtimeSettingsReact";
import type { InproxyEvent, InproxyParameters } from "@/src/inproxy/types";
import { getZeroedInproxyActivityStats } from "@/src/inproxy/utils";

// Settings' gesture-handler root/ScrollView need the native module; render
// plain views (sliders keep their real gesture detectors).
jest.mock("react-native-gesture-handler", () => {
    const actual = jest.requireActual("react-native-gesture-handler");
    const { ScrollView, View } = jest.requireActual("react-native");
    return { ...actual, GestureHandlerRootView: View, ScrollView };
});

const mockPush = jest.fn();
const mockDismissTo = jest.fn();
jest.mock("expo-router", () => ({
    router: {
        canGoBack: jest.fn(() => true),
        back: jest.fn(),
        replace: jest.fn(),
    },
    useRouter: () => ({ push: mockPush, dismissTo: mockDismissTo }),
    usePathname: () => "/settings",
    useFocusEffect: () => {},
}));
jest.mock("expo-router/react-navigation", () => ({
    useIsFocused: () => true,
}));
jest.mock("@/src/components/ConduitActionsContext", () => ({
    useConduitActions: () => ({
        isPersonalPairingPreparing: false,
        isPersonalPairingShareReady: true,
    }),
}));
jest.mock("@/src/components/nav/useRyveAction", () => ({
    useRyveAction: () => ({ onOpenRyve: jest.fn() }),
}));
jest.mock("@/src/hosted/experience/hooks", () => ({
    useHostedExperienceInitialSessionResolved: () => true,
    useHostedExperienceSnapshotBootstrapPending: () => false,
    useHostedExperienceState: () => ({ authPhase: "signed-out" }),
    useHostedExperienceActions: () => ({ updateAccountAlias: jest.fn() }),
}));
jest.mock("@/src/sound", () => ({
    playSound: jest.fn(),
    setSoundEnabled: jest.fn(),
    useSoundEnabled: () => true,
}));

beforeAll(() => i18nService.initI18n());
beforeEach(() => mockPush.mockClear());

const texts = (renderer: ReactTestRenderer) =>
    renderer.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join(""));
const byTestID = (root: ReactTestRenderer["root"], testID: string) =>
    root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function",
    );
const sliderIn = (root: ReactTestRenderer["root"], testID: string) =>
    root
        .findAllByType(EditableNumberSlider)
        .find((node) => node.props.testID === testID);

function activityStats(connected: number) {
    const zeroed = getZeroedInproxyActivityStats();
    return {
        ...zeroed,
        currentConnectedClients: connected,
        segments: {
            ...zeroed.segments,
            common: {
                ...zeroed.segments.common,
                currentConnectedClients: connected,
            },
        },
    };
}

function recordingNative() {
    const listeners = new Set<(event: InproxyEvent) => void>();
    const dispatched: InproxyParameters[] = [];
    const module: ConduitModuleAPI = {
        paramsChanged: async (params) => {
            dispatched.push(params);
        },
        toggleInProxy: async () => {},
        sendFeedback: async () => null,
        emitCurrentInproxyState: () => {},
        addInproxyEventListener: (listener) => {
            listeners.add(listener);
            return { remove: () => listeners.delete(listener) };
        },
        addIpcEventListener: () => ({ remove: () => {} }),
        logInfo: () => {},
        logWarn: () => {},
        logError: () => {},
    };
    const emit = (event: InproxyEvent) =>
        listeners.forEach((listener) => listener(event));
    return {
        module,
        dispatched,
        status: (status: "RUNNING" | "STOPPED") =>
            emit({
                type: "proxyState",
                data: {
                    status,
                    networkState: status === "RUNNING" ? "HAS_INTERNET" : null,
                },
            }),
        peers: (connected: number) =>
            emit({
                type: "inProxyActivityStats",
                data: activityStats(connected),
            }),
    };
}

let runtime: ReturnType<typeof useInproxyRuntimeSettings> | undefined;
function RuntimeProbe() {
    runtime = useInproxyRuntimeSettings();
    return null;
}

async function mountAndroid(children: React.ReactNode) {
    await AsyncStorage.clear();
    const platform = Platform.OS;
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: "android",
    });
    const appState = jest
        .spyOn(AppState, "addEventListener")
        .mockReturnValue({ remove: () => {} });
    const queryClient = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
        },
    });
    queryClient.setQueryData([QUERYKEY_INPROXY_KEYPAIR], {
        privateKey: new Uint8Array(32),
        publicKey: new Uint8Array(32),
    });
    queryClient.setQueryData(
        [QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID],
        "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g",
    );
    const native = recordingNative();
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={queryClient}>
                <ToastProvider>
                    <ModalProvider>
                        <InproxyProvider module={native.module}>
                            <RuntimeProbe />
                            {children}
                            <ModalHost />
                        </InproxyProvider>
                    </ModalProvider>
                </ToastProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("Station settings test did not mount");
    const mountedRenderer = renderer;
    return {
        native,
        renderer: mountedRenderer,
        hydration: native.dispatched.length,
        async settle(ms = 50) {
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, ms));
            });
        },
        async dispose() {
            await act(async () => mountedRenderer.unmount());
            queryClient.clear();
            appState.mockRestore();
            await AsyncStorage.clear();
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: platform,
            });
        },
    };
}

const consentShown = (renderer: ReactTestRenderer) =>
    renderer.root.findAll(
        (node) => node.props.testID === "home-restart-confirmation",
    ).length > 0;

test("Home and Settings render the same Station settings component with shared test IDs", async () => {
    const openedFrom: string[] = [];
    const h = await mountAndroid(
        <>
            <ThisDeviceSection
                expanded
                onToggle={() => {}}
                focused={false}
                onOpenQuietHours={() => openedFrom.push("home")}
                scrollRef={createRef()}
            />
            <ThisDeviceSettingsGroup
                scrollRef={createRef()}
                onOpenQuietHours={() => openedFrom.push("settings")}
            />
        </>,
    );
    try {
        const [homeSettings, settingsSettings] =
            h.renderer.root.findAllByType(StationSettings);
        expect(h.renderer.root.findAllByType(StationSettings)).toHaveLength(2);
        for (const instance of [homeSettings, settingsSettings]) {
            await act(async () =>
                byTestID(
                    instance,
                    "home-station-settings-toggle",
                )[0].props.onPress(),
            );
        }
        const combinedNote =
            translation.HOME_COMBINED_PEERS_NOTE_I18N.string.replace(
                "{{max}}",
                "30",
            );
        for (const instance of [homeSettings, settingsSettings]) {
            for (const testID of [
                "home-public-peers",
                "home-personal-peers",
                "home-speed-per-peer",
            ])
                expect(sliderIn(instance, testID)).toBeDefined();
            expect(
                byTestID(instance, "home-quiet-hours").length,
            ).toBeGreaterThan(0);
            expect(
                instance
                    .findAllByType(Text)
                    .some(
                        (node) =>
                            [node.props.children].flat().join("") ===
                            combinedNote,
                    ),
            ).toBe(true);
        }
        await act(async () =>
            byTestID(homeSettings, "home-quiet-hours")[0].props.onPress(),
        );
        await act(async () =>
            byTestID(settingsSettings, "home-quiet-hours")[0].props.onPress(),
        );
        expect(openedFrom).toEqual(["home", "settings"]);
        expect(texts(h.renderer).join(" ")).not.toMatch(
            /Reduced Usage Window/i,
        );
    } finally {
        await h.dispose();
    }
});

test("Settings › This Device auto-applies on release; restarts without a prompt at zero peers and asks with peers", async () => {
    const h = await mountAndroid(<ConduitSettings inline />);
    try {
        await act(async () =>
            byTestID(
                h.renderer.root,
                "home-station-settings-toggle",
            )[0].props.onPress(),
        );
        // Stopped: persists and dispatches without a prompt (unchanged rule).
        await act(async () => h.native.status("STOPPED"));
        await act(async () =>
            sliderIn(h.renderer.root, "home-public-peers")?.props.onCommit(4),
        );
        await h.settle();
        expect(h.native.dispatched).toHaveLength(h.hydration + 1);
        expect(consentShown(h.renderer)).toBe(false);

        // Running with zero connected peers: immediate apply, no modal.
        await act(async () => {
            h.native.status("RUNNING");
            h.native.peers(0);
        });
        await act(async () =>
            sliderIn(h.renderer.root, "home-public-peers")?.props.onCommit(6),
        );
        expect(consentShown(h.renderer)).toBe(false);
        await h.settle();
        expect(h.native.dispatched.at(-1)?.maxClients).toBe(6);
        expect(runtime?.state.baseline.maxClients).toBe(6);

        // Running with connected peers: the shared consent modal opens.
        await act(async () => h.native.peers(2));
        await act(async () =>
            sliderIn(h.renderer.root, "home-public-peers")?.props.onCommit(8),
        );
        expect(runtime?.state.phase).toBe("confirming");
        expect(consentShown(h.renderer)).toBe(true);
        const dispatchedBefore = h.native.dispatched.length;
        await act(async () =>
            byTestID(
                h.renderer.root,
                "runtime-settings-cancel",
            )[0].props.onPress(),
        );
        await h.settle(400);
        expect(h.native.dispatched).toHaveLength(dispatchedBefore);
        expect(runtime?.state.desired.maxClients).toBe(6);
    } finally {
        await h.dispose();
    }
});

test("Home's This Device releases a running zero-peer change without opening consent", async () => {
    const h = await mountAndroid(
        <ThisDeviceSection
            expanded
            onToggle={() => {}}
            focused
            onOpenQuietHours={() => {}}
            scrollRef={createRef()}
            initialSettingsOpen
        />,
    );
    try {
        await act(async () => {
            h.native.status("RUNNING");
            h.native.peers(0);
        });
        await act(async () =>
            sliderIn(h.renderer.root, "home-speed-per-peer")?.props.onCommit(5),
        );
        expect(consentShown(h.renderer)).toBe(false);
        await h.settle();
        expect(h.native.dispatched.at(-1)?.limitUpstreamBytesPerSecond).toBe(
            5_000_000,
        );
    } finally {
        await h.dispose();
    }
});

test("Settings' Quiet hours row pushes the Quiet hours route; Home's says it came from Home", async () => {
    const h = await mountAndroid(<ConduitSettings inline />);
    try {
        expect(h.renderer.root.findAllByType(StationSettings)).toHaveLength(1);
        expect(
            h.renderer.root.findAll(
                (node) => node.props.testID === "settings-save",
            ),
        ).toHaveLength(0);
        await act(async () =>
            byTestID(
                h.renderer.root,
                "home-station-settings-toggle",
            )[0].props.onPress(),
        );
        await act(async () =>
            byTestID(h.renderer.root, "home-quiet-hours")[0].props.onPress(),
        );
        expect(mockPush).toHaveBeenCalledWith(QUIET_HOURS_HREF);
        expect(String(QUIET_HOURS_FROM_HOME_HREF)).toBe(
            `${String(QUIET_HOURS_HREF)}?from=home`,
        );
        expect(texts(h.renderer).join(" ")).not.toMatch(
            /Reduced Usage Window/i,
        );
    } finally {
        await h.dispose();
    }
});

function supportRow(renderer: ReactTestRenderer, testID: string) {
    return byTestID(renderer.root, testID).find(
        (node) => typeof node.props.onPress === "function",
    )!;
}

function replayRequestedProbe(): () => boolean {
    let requested = false;
    function Probe() {
        requested = useHomeTourReplayRequested();
        return null;
    }
    act(() => {
        create(<Probe />);
    });
    return () => requested;
}

test("Support has Welcome screens and Home tour, and no More Info, on native", async () => {
    const h = await mountAndroid(<ConduitSettings inline />);
    try {
        expect(
            supportRow(h.renderer, "settings-welcome-screens").props.label,
        ).toBe(translation.SETTINGS_WELCOME_SCREENS_I18N.string);
        expect(supportRow(h.renderer, "settings-home-tour").props.label).toBe(
            translation.SETTINGS_HOME_TOUR_I18N.string,
        );
        expect(byTestID(h.renderer.root, "settings-more-info")).toHaveLength(0);
    } finally {
        await h.dispose();
    }
});

test("Welcome screens opens the first-launch pages over Settings, returning to Settings, with no tour request", async () => {
    consumeHomeTourReplay();
    mockDismissTo.mockClear();
    const h = await mountAndroid(<ConduitSettings inline />);
    try {
        const requested = replayRequestedProbe();
        await act(async () =>
            supportRow(h.renderer, "settings-welcome-screens").props.onPress(),
        );
        expect(mockPush).toHaveBeenCalledWith(WELCOME_SCREENS_REPLAY_HREF);
        expect(WELCOME_SCREENS_REPLAY_HREF).toBe(
            "/(app)/onboarding?replay=1&returnTo=settings",
        );
        expect(mockDismissTo).not.toHaveBeenCalled();
        expect(requested()).toBe(false);
    } finally {
        consumeHomeTourReplay();
        await h.dispose();
    }
});

test("Home tour requests a tour replay, then goes Home", async () => {
    consumeHomeTourReplay();
    mockDismissTo.mockClear();
    const h = await mountAndroid(<ConduitSettings inline />);
    try {
        const requested = replayRequestedProbe();
        await act(async () =>
            supportRow(h.renderer, "settings-home-tour").props.onPress(),
        );
        expect(mockDismissTo).toHaveBeenCalledWith(HOME_HREF);
        expect(HOME_HREF).toBe("/(app)");
        expect(mockPush).not.toHaveBeenCalled();
        // Pending until Home is focused and ready (HomeTour consumes it).
        expect(requested()).toBe(true);
    } finally {
        consumeHomeTourReplay();
        await h.dispose();
    }
});
