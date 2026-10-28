import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { createRef, useState } from "react";
import { AppState, Platform, Switch, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { EditableNumberSlider } from "@/src/components/EditableNumberSlider";
import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { ThisDeviceSection } from "@/src/components/home/ThisDeviceSection";
import { QuietHoursPage } from "@/src/components/quietHours/QuietHoursPage";
import {
    QUIET_HOURS_PUSH_MS,
    QUIET_HOURS_REDUCED_MOTION_MS,
    quietHoursScreenOptions,
} from "@/src/components/quietHours/QuietHoursScreen";
import { formatQuietHoursTime } from "@/src/components/quietHours/quietHoursClock";
import type {
    QuietHoursTimePicker,
    TimeOfDayPick,
} from "@/src/components/quietHours/systemTimePicker";
import { ToastProvider } from "@/src/components/ui/Toast";
import {
    QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
    QUERYKEY_INPROXY_KEYPAIR,
} from "@/src/constants";
import i18nService from "@/src/i18n/i18n";
import translation from "@/src/i18n/locales/en/translation.json";
import { InproxyProvider } from "@/src/inproxy/context";
import type { ConduitModuleAPI } from "@/src/inproxy/module";
import { localTimeToUtc, utcTimeToLocal } from "@/src/inproxy/reducedUsageTime";
import { useInproxyRuntimeSettings } from "@/src/inproxy/runtimeSettingsReact";
import type { InproxyEvent, InproxyParameters } from "@/src/inproxy/types";
import { getZeroedInproxyActivityStats } from "@/src/inproxy/utils";

jest.mock("react-native-gesture-handler", () => {
    const actual = jest.requireActual("react-native-gesture-handler");
    const { ScrollView, View } = jest.requireActual("react-native");
    return { ...actual, GestureHandlerRootView: View, ScrollView };
});
jest.mock("expo-router", () => ({
    router: {
        canGoBack: jest.fn(() => true),
        back: jest.fn(),
        replace: jest.fn(),
    },
    useRouter: () => ({ push: jest.fn() }),
    usePathname: () => "/quiet-hours",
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
jest.mock("@/src/sound", () => ({
    playSound: jest.fn(),
    setSoundEnabled: jest.fn(),
    useSoundEnabled: () => true,
}));

beforeAll(() => i18nService.initI18n());

const CLOCK_24 = { locale: "en-US", hour12: false } as const;

const texts = (renderer: ReactTestRenderer) =>
    renderer.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join(""));
const pressables = (root: ReactTestRenderer["root"], testID: string) =>
    root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function",
    );
/** The rendered Pressable (not the SettingsRow element) of a time row. */
const timeRow = (root: ReactTestRenderer["root"], testID: string) =>
    root.find(
        (node) =>
            node.props.testID === testID &&
            node.props.accessibilityRole === "button" &&
            typeof node.props.onPress === "function",
    );
const quietSwitch = (renderer: ReactTestRenderer) =>
    renderer.root
        .findAllByType(Switch)
        .find((node) => node.props.testID === "quiet-hours-switch");
const slider = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root
        .findAllByType(EditableNumberSlider)
        .find((node) => node.props.testID === testID);
const consentShown = (renderer: ReactTestRenderer) =>
    renderer.root.findAll(
        (node) => node.props.testID === "home-restart-confirmation",
    ).length > 0;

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
    let fail = false;
    const module: ConduitModuleAPI = {
        paramsChanged: async (params) => {
            if (fail) throw new Error("dispatch failed");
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
        failDispatch: (value: boolean) => {
            fail = value;
        },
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

/** A scripted stand-in for the system picker: each call takes the next answer. */
function scriptedPicker() {
    const answers: (TimeOfDayPick | null)[] = [];
    const requests: Parameters<QuietHoursTimePicker>[0][] = [];
    const pickTime: QuietHoursTimePicker = async (request) => {
        requests.push(request);
        return answers.shift() ?? null;
    };
    return { pickTime, answers, requests };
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
    if (!renderer) throw new Error("Quiet hours test did not mount");
    const mounted = renderer;
    return {
        native,
        renderer: mounted,
        hydration: native.dispatched.length,
        async settle(ms = 50) {
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, ms));
            });
        },
        async dispose() {
            await act(async () => mounted.unmount());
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

async function turnOn(h: Awaited<ReturnType<typeof mountAndroid>>) {
    await act(async () => quietSwitch(h.renderer)?.props.onValueChange(true));
    await h.settle();
}

test("Off: back row, title, switch and the helper verbatim; no schedule, sliders or Days row", async () => {
    const h = await mountAndroid(
        <QuietHoursPage
            from="home"
            focused
            scrollRef={createRef()}
            clock={CLOCK_24}
        />,
    );
    try {
        const all = texts(h.renderer);
        expect(all).toContain("Quiet hours");
        expect(all).toContain(
            "At times you choose, your station shares less: fewer peers and a lower speed. It keeps running, so people stay connected.",
        );
        expect(all.join(" ")).not.toMatch(/Days|Every day|Reduced Usage/i);
        expect(
            h.renderer.root.find(
                (node) =>
                    node.props.testID === "quiet-hours-back" &&
                    typeof node.props.onPress === "function",
            ).props.accessibilityLabel,
        ).toBe(translation.HOME_BACK_ACCESSIBILITY_I18N.string);
        expect(quietSwitch(h.renderer)?.props.value).toBe(false);
        expect(quietSwitch(h.renderer)?.props.accessibilityLabel).toBe(
            "Quiet hours",
        );
        expect(pressables(h.renderer.root, "quiet-hours-from")).toHaveLength(0);
        expect(slider(h.renderer, "quiet-hours-peers")).toBeUndefined();
    } finally {
        await h.dispose();
    }
});

test("turning on (stopped) applies all five fields; On shows SCHEDULE and DURING QUIET HOURS; off clears all five", async () => {
    const h = await mountAndroid(
        <QuietHoursPage
            from="settings"
            focused
            scrollRef={createRef()}
            clock={CLOCK_24}
        />,
    );
    try {
        await act(async () => h.native.status("STOPPED"));
        await turnOn(h);
        expect(h.native.dispatched).toHaveLength(h.hydration + 1);
        const on = h.native.dispatched.at(-1);
        expect(on).toMatchObject({
            // Default daytime schedule 09:00–17:00 local, stored as UTC.
            reducedStartTime: localTimeToUtc("09:00"),
            reducedEndTime: localTimeToUtc("17:00"),
            // Defaults: about half the normal Public peers (2) and speed (2 MB/s).
            reducedMaxClients: 1,
            reducedLimitUpstreamBytesPerSecond: 1_000_000,
            reducedLimitDownstreamBytesPerSecond: 1_000_000,
        });
        const all = texts(h.renderer);
        for (const text of [
            "Schedule",
            "From",
            "To",
            "During quiet hours",
            // Truthful to tunnel-core: the Personal peer count is not
            // reduced, the reduced speed applies to Personal peers too.
            "Personal peers keep their normal number. The lower speed applies to all peers.",
        ])
            expect(all).toContain(text);
        expect(all).not.toContain(
            translation.QUIET_HOURS_OFF_HELPER_I18N.string,
        );
        // Time rows: buttons announcing label and local value, with a hint.
        const from = timeRow(h.renderer.root, "quiet-hours-from");
        expect(from.props.accessibilityRole).toBe("button");
        expect(from.props.accessibilityLabel).toBe("From, 09:00");
        expect(from.props.accessibilityHint).toBe("Opens the time picker");
        expect(
            timeRow(h.renderer.root, "quiet-hours-to").props.accessibilityLabel,
        ).toBe("To, 17:00");
        expect(slider(h.renderer, "quiet-hours-peers")?.props).toMatchObject({
            layout: "stacked",
            min: 1,
            max: 2,
        });

        await act(async () =>
            quietSwitch(h.renderer)?.props.onValueChange(false),
        );
        await h.settle();
        const off = h.native.dispatched.at(-1);
        for (const key of [
            "reducedStartTime",
            "reducedEndTime",
            "reducedMaxClients",
            "reducedLimitUpstreamBytesPerSecond",
            "reducedLimitDownstreamBytesPerSecond",
        ] as const)
            expect(off?.[key]).toBeUndefined();
        expect(texts(h.renderer)).toContain(
            translation.QUIET_HOURS_OFF_HELPER_I18N.string,
        );
    } finally {
        await h.dispose();
    }
});

test("the switch asks before restarting only with connected peers; Cancel reverts to Off", async () => {
    const h = await mountAndroid(
        <QuietHoursPage
            from="settings"
            focused
            scrollRef={createRef()}
            clock={CLOCK_24}
        />,
    );
    try {
        await act(async () => {
            h.native.status("RUNNING");
            h.native.peers(3);
        });
        await act(async () =>
            quietSwitch(h.renderer)?.props.onValueChange(true),
        );
        expect(runtime?.state.phase).toBe("confirming");
        expect(consentShown(h.renderer)).toBe(true);
        await act(async () =>
            pressables(
                h.renderer.root,
                "runtime-settings-cancel",
            )[0].props.onPress(),
        );
        await h.settle(400);
        expect(h.native.dispatched).toHaveLength(h.hydration);
        expect(quietSwitch(h.renderer)?.props.value).toBe(false);

        await act(async () => h.native.peers(0));
        await act(async () =>
            quietSwitch(h.renderer)?.props.onValueChange(true),
        );
        expect(consentShown(h.renderer)).toBe(false);
        await h.settle();
        expect(h.native.dispatched).toHaveLength(h.hydration + 1);
        expect(quietSwitch(h.renderer)?.props.value).toBe(true);
    } finally {
        await h.dispose();
    }
});

test("From/To open the picker with the local value and apply the pick as UTC (minute precision, overnight)", async () => {
    const picker = scriptedPicker();
    const h = await mountAndroid(
        <QuietHoursPage
            from="home"
            focused
            scrollRef={createRef()}
            clock={CLOCK_24}
            pickTime={picker.pickTime}
        />,
    );
    try {
        await act(async () => h.native.status("STOPPED"));
        await turnOn(h);
        const afterOn = h.native.dispatched.length;

        picker.answers.push({ hours: 23, minutes: 17 });
        await act(async () =>
            pressables(h.renderer.root, "quiet-hours-from")[0].props.onPress(),
        );
        await h.settle();
        expect(picker.requests.at(-1)).toEqual({
            initial: { hours: 9, minutes: 0 },
            is24Hour: true,
        });
        expect(h.native.dispatched).toHaveLength(afterOn + 1);
        expect(h.native.dispatched.at(-1)?.reducedStartTime).toBe(
            localTimeToUtc("23:17"),
        );
        expect(
            timeRow(h.renderer.root, "quiet-hours-from").props
                .accessibilityLabel,
        ).toBe("From, 23:17");

        // 23:17–17:00 is overnight; 23:17–23:59 (start before end) is
        // daytime. Both are valid.
        picker.answers.push({ hours: 23, minutes: 59 });
        await act(async () =>
            pressables(h.renderer.root, "quiet-hours-to")[0].props.onPress(),
        );
        await h.settle();
        expect(h.native.dispatched.at(-1)?.reducedEndTime).toBe(
            localTimeToUtc("23:59"),
        );

        // Dismissed picker: nothing changes.
        const before = h.native.dispatched.length;
        picker.answers.push(null);
        await act(async () =>
            pressables(h.renderer.root, "quiet-hours-to")[0].props.onPress(),
        );
        await h.settle();
        expect(h.native.dispatched).toHaveLength(before);
    } finally {
        await h.dispose();
    }
});

test("a time pick on a running station with peers prompts; Cancel reverts the From row", async () => {
    const picker = scriptedPicker();
    const h = await mountAndroid(
        <QuietHoursPage
            from="home"
            focused
            scrollRef={createRef()}
            clock={CLOCK_24}
            pickTime={picker.pickTime}
        />,
    );
    try {
        await act(async () => h.native.status("STOPPED"));
        await turnOn(h);
        await act(async () => {
            h.native.status("RUNNING");
            h.native.peers(3);
        });
        const before = h.native.dispatched.length;
        picker.answers.push({ hours: 23, minutes: 17 });
        await act(async () =>
            timeRow(h.renderer.root, "quiet-hours-from").props.onPress(),
        );
        await h.settle();
        expect(runtime?.state.phase).toBe("confirming");
        expect(consentShown(h.renderer)).toBe(true);
        expect(
            timeRow(h.renderer.root, "quiet-hours-from").props
                .accessibilityLabel,
        ).toBe("From, 23:17");
        await act(async () =>
            pressables(
                h.renderer.root,
                "runtime-settings-cancel",
            )[0].props.onPress(),
        );
        await h.settle(400);
        expect(h.native.dispatched).toHaveLength(before);
        expect(
            timeRow(h.renderer.root, "quiet-hours-from").props
                .accessibilityLabel,
        ).toBe("From, 09:00");
        expect(runtime?.state.desired.reducedStartTime).toBe(
            localTimeToUtc("09:00"),
        );
    } finally {
        await h.dispose();
    }
});

test("a lost system dialog never blocks From/To: focus loss or backgrounding frees the rows", async () => {
    const requests: string[] = [];
    let answer: ((pick: TimeOfDayPick | null) => void) | null = null;
    // First dialog is lost (never settles); later ones answer on demand.
    const pickTime: QuietHoursTimePicker = (request) => {
        requests.push(`${request.initial.hours}:${request.initial.minutes}`);
        return requests.length === 1
            ? new Promise(() => {})
            : new Promise((resolve) => {
                  answer = resolve;
              });
    };
    let setFocused: (value: boolean) => void = () => {};
    function Host() {
        const [focused, update] = useState(true);
        setFocused = update;
        return (
            <QuietHoursPage
                from="home"
                focused={focused}
                scrollRef={createRef()}
                clock={CLOCK_24}
                pickTime={pickTime}
            />
        );
    }
    const h = await mountAndroid(<Host />);
    const press = async () =>
        act(async () =>
            timeRow(h.renderer.root, "quiet-hours-from").props.onPress(),
        );
    try {
        await act(async () => h.native.status("STOPPED"));
        await turnOn(h);
        await press();
        await press();
        expect(requests).toHaveLength(1); // still open: a second tap is ignored
        await act(async () => setFocused(false));
        await act(async () => setFocused(true));
        await press();
        expect(requests).toHaveLength(2); // focus loss freed the rows
        // Backgrounding frees them too.
        const listeners = jest
            .mocked(AppState.addEventListener)
            .mock.calls.filter(([event]) => event === "change")
            .map(([, listener]) => listener);
        await act(async () =>
            listeners.forEach((listener) => listener("background")),
        );
        await press();
        expect(requests).toHaveLength(3);
        // Only the latest dialog's answer applies.
        const before = h.native.dispatched.length;
        await act(async () => answer?.({ hours: 21, minutes: 5 }));
        await h.settle();
        expect(h.native.dispatched).toHaveLength(before + 1);
        expect(h.native.dispatched.at(-1)?.reducedStartTime).toBe(
            localTimeToUtc("21:05"),
        );
    } finally {
        await h.dispose();
    }
});

test("equal From and To is refused with an inline error and no release", async () => {
    const picker = scriptedPicker();
    const h = await mountAndroid(
        <QuietHoursPage
            from="home"
            focused
            scrollRef={createRef()}
            clock={CLOCK_24}
            pickTime={picker.pickTime}
        />,
    );
    try {
        await act(async () => h.native.status("STOPPED"));
        await turnOn(h);
        const before = h.native.dispatched.length;
        picker.answers.push({ hours: 17, minutes: 0 });
        await act(async () =>
            pressables(h.renderer.root, "quiet-hours-from")[0].props.onPress(),
        );
        await h.settle();
        expect(h.native.dispatched).toHaveLength(before);
        expect(texts(h.renderer)).toContain(
            "From and To can’t be the same time.",
        );
        expect(runtime?.state.error).toBeNull();
        // A valid pick clears it.
        picker.answers.push({ hours: 21, minutes: 30 });
        await act(async () =>
            pressables(h.renderer.root, "quiet-hours-from")[0].props.onPress(),
        );
        await h.settle();
        expect(texts(h.renderer)).not.toContain(
            "From and To can’t be the same time.",
        );
        expect(h.native.dispatched).toHaveLength(before + 1);
    } finally {
        await h.dispose();
    }
});

test("slider release applies reduced Public peers / one speed for both directions, within normal limits", async () => {
    const h = await mountAndroid(
        <QuietHoursPage
            from="home"
            focused
            scrollRef={createRef()}
            clock={CLOCK_24}
        />,
    );
    try {
        await act(async () => h.native.status("STOPPED"));
        await act(async () => {
            runtime?.owner.release({
                maxClients: 8,
                limitUpstreamBytesPerSecond: 6_000_000,
                limitDownstreamBytesPerSecond: 6_000_000,
            });
        });
        await h.settle();
        await turnOn(h);
        expect(slider(h.renderer, "quiet-hours-speed")?.props).toMatchObject({
            min: 1,
            max: 6,
            stagedValue: 3,
        });
        await act(async () =>
            slider(h.renderer, "quiet-hours-peers")?.props.onCommit(5),
        );
        await h.settle();
        expect(h.native.dispatched.at(-1)?.reducedMaxClients).toBe(5);
        await act(async () =>
            slider(h.renderer, "quiet-hours-speed")?.props.onCommit(99),
        );
        await h.settle();
        expect(h.native.dispatched.at(-1)).toMatchObject({
            reducedLimitUpstreamBytesPerSecond: 6_000_000,
            reducedLimitDownstreamBytesPerSecond: 6_000_000,
        });
    } finally {
        await h.dispose();
    }
});

test("an apply failure is shown with Try again, which re-releases", async () => {
    const h = await mountAndroid(
        <QuietHoursPage
            from="home"
            focused
            scrollRef={createRef()}
            clock={CLOCK_24}
        />,
    );
    try {
        await act(async () => h.native.status("STOPPED"));
        h.native.failDispatch(true);
        await turnOn(h);
        expect(runtime?.state.error).toBe("selection-failed");
        expect(texts(h.renderer)).toContain(
            translation.HOME_SETTINGS_APPLY_FAILED_I18N.string,
        );
        h.native.failDispatch(false);
        await act(async () =>
            pressables(
                h.renderer.root,
                "settings-runtime-retry",
            )[0].props.onPress(),
        );
        await h.settle();
        expect(runtime?.state.error).toBeNull();
        expect(h.native.dispatched.at(-1)?.reducedStartTime).toBeDefined();
    } finally {
        await h.dispose();
    }
});

test("leaving the page discards an unapplied preview", async () => {
    let hide: () => void = () => {};
    function Host() {
        const [shown, setShown] = useState(true);
        hide = () => setShown(false);
        return shown ? (
            <QuietHoursPage
                from="settings"
                focused
                scrollRef={createRef()}
                clock={CLOCK_24}
            />
        ) : null;
    }
    const h = await mountAndroid(<Host />);
    try {
        await act(async () => {
            runtime?.owner.stage({ maxClients: 9 });
        });
        expect(runtime?.state.dirty).toBe(true);
        await act(async () => hide());
        expect(runtime?.state).toMatchObject({ dirty: false, phase: "idle" });
        expect(h.native.dispatched).toHaveLength(h.hydration);
    } finally {
        await h.dispose();
    }
});

test("Home's Quiet hours row shows Off, then the actual local schedule", async () => {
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
    const value = () =>
        texts(h.renderer).find(
            (text) => text === "Off" || /\d.*–.*\d/.test(text),
        );
    try {
        expect(value()).toBe("Off");
        await act(async () => h.native.status("STOPPED"));
        await act(async () => {
            runtime?.owner.release({
                reducedStartTime: "21:45",
                reducedEndTime: "05:15",
                reducedMaxClients: 1,
                reducedLimitUpstreamBytesPerSecond: 1_000_000,
                reducedLimitDownstreamBytesPerSecond: 1_000_000,
            });
        });
        await h.settle();
        const clock = { locale: "en-US", hour12: false };
        // The test device clock: expo-localization's Jest default.
        const start = utcTimeToLocal("21:45") ?? "";
        const end = utcTimeToLocal("05:15") ?? "";
        const shown = value() ?? "";
        expect(shown).not.toBe("Off");
        expect([
            `${formatQuietHoursTime(start, clock)}–${formatQuietHoursTime(end, clock)}`,
            `${formatQuietHoursTime(start, { ...clock, hour12: true })}–${formatQuietHoursTime(end, { ...clock, hour12: true })}`,
        ]).toContain(shown);
    } finally {
        await h.dispose();
    }
});

test("push 300 ms slide; Reduce Motion 150 ms fade", () => {
    expect(quietHoursScreenOptions(false)).toEqual({
        animation: "slide_from_right",
        animationDuration: QUIET_HOURS_PUSH_MS,
    });
    expect(quietHoursScreenOptions(true)).toEqual({
        animation: "fade",
        animationDuration: QUIET_HOURS_REDUCED_MOTION_MS,
    });
    expect([QUIET_HOURS_PUSH_MS, QUIET_HOURS_REDUCED_MOTION_MS]).toEqual([
        300, 150,
    ]);
});
