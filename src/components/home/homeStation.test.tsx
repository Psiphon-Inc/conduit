import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRef } from "react";
import {
    AccessibilityInfo,
    AppState,
    Platform,
    Text,
    View,
} from "react-native";
import {
    type ReactTestInstance,
    type ReactTestRenderer,
    act,
    create,
} from "react-test-renderer";

import { APP_SKINS } from "@/src/appearance/appSkins";
import { EditableNumberSlider } from "@/src/components/EditableNumberSlider";
import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import {
    HOME_HEADER_WEB_HIT_INSET,
    PairingButton,
    homeHeaderFocusRing,
    homeHeaderHitInset,
} from "@/src/components/home/HomeHeader";
import { useSingleOpenStationCard } from "@/src/components/home/StationCard";
import {
    STATION_SWITCH_HOLD_MS,
    StationSwitch,
} from "@/src/components/home/StationSwitch";
import { ThisDeviceCard } from "@/src/components/home/ThisDeviceCard";
import {
    ThisDeviceSection,
    resolveThisDeviceNotice,
    useThisDeviceWaitingForPeers,
} from "@/src/components/home/ThisDeviceSection";
import { resolveThisDeviceCapacity } from "@/src/components/home/homeStationModel";
import { useOptimisticStationSwitch } from "@/src/components/home/useOptimisticStationSwitch";
import { AnchoredHintProvider } from "@/src/components/ui/AnchoredHint";
import { ToastProvider } from "@/src/components/ui/Toast";
import {
    QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID,
    QUERYKEY_INPROXY_KEYPAIR,
} from "@/src/constants";
import i18nService from "@/src/i18n/i18n";
import translation from "@/src/i18n/locales/en/translation.json";
import { InproxyProvider, useInproxyContext } from "@/src/inproxy/context";
import { useInproxyCurrentAnnouncingWorkers } from "@/src/inproxy/hooks";
import type { ConduitModuleAPI } from "@/src/inproxy/module";
import { useInproxyLastFailure } from "@/src/inproxy/proxyFailures";
import type { RuntimeSettingsSnapshot } from "@/src/inproxy/runtimeSettings";
import { useInproxyRuntimeSettings } from "@/src/inproxy/runtimeSettingsReact";
import type { InproxyEvent, InproxyParameters } from "@/src/inproxy/types";
import {
    getDefaultInproxyParameters,
    getZeroedInproxyActivityStats,
} from "@/src/inproxy/utils";

beforeAll(() => i18nService.initI18n());

function texts(renderer: ReactTestRenderer): string[] {
    return renderer.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join(""));
}

/**
 * “Hold to turn off” hints shown so far: the anchored hint host announces
 * each one to screen readers on iOS/Android.
 */
function spyHoldHints(): { count: () => number; restore: () => void } {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    return {
        count: () =>
            announce.mock.calls.filter(
                ([message]) =>
                    message === translation.HOME_HOLD_TO_TURN_OFF_I18N.string,
            ).length,
        restore: () => announce.mockRestore(),
    };
}

const hintBubbles = (renderer: ReactTestRenderer) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === "home-station-switch-hint" &&
            typeof node.type === "string",
    );

const pressable = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function",
    )[0];

test("the LIVE/OFF switch exposes switch semantics and requests the opposite value", async () => {
    const requests: boolean[] = [];
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <StationSwitch
                value={false}
                onValueChange={(next) => requests.push(next)}
            />,
        );
    });
    if (!renderer) throw new Error("switch did not mount");
    const control = pressable(renderer, "home-station-switch");
    expect(control?.props.accessibilityRole).toBe("switch");
    expect(control?.props.accessibilityState).toMatchObject({ checked: false });
    expect(texts(renderer)).toContain(translation.HOME_STATION_OFF_I18N.string);
    await act(async () => control?.props.onPress());
    expect(requests).toEqual([true]);
    await act(async () => {
        renderer?.update(
            <StationSwitch value={true} onValueChange={() => {}} />,
        );
    });
    expect(texts(renderer)).toContain(
        translation.HOME_STATION_LIVE_I18N.string,
    );
    await act(async () => renderer?.unmount());
});

test("LIVE switch: tap while on only hints beside it, a 1 s hold turns off, early release and re-entry restart the hold", async () => {
    jest.useFakeTimers();
    const requests: boolean[] = [];
    const hints = spyHoldHints();
    const view = (value: boolean) => (
        <AnchoredHintProvider>
            <StationSwitch
                value={value}
                onValueChange={(next) => requests.push(next)}
            />
        </AnchoredHintProvider>
    );
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = create(view(true));
        });
        if (!renderer) throw new Error("switch did not mount");
        const control = () => pressable(renderer!, "home-station-switch");
        const holdBar = () =>
            renderer!.root.findAll(
                (node) => node.props.testID === "home-station-switch-hold",
            );
        const advance = async (ms: number) =>
            act(async () => {
                jest.advanceTimersByTime(ms);
            });
        expect(control().props.accessibilityHint).toBe(
            translation.HOME_HOLD_TO_TURN_OFF_I18N.string,
        );
        // Quick tap while on: the anchored hint, nothing else.
        await act(async () => {
            control().props.onPressIn();
            control().props.onPressOut();
            control().props.onPress();
        });
        expect(hints.count()).toBe(1);
        expect(hintBubbles(renderer).length).toBeGreaterThan(0);
        expect(requests).toEqual([]);
        // Early release: the fill shows while held, then cancels.
        await act(async () => control().props.onPressIn());
        expect(holdBar().length).toBeGreaterThan(0);
        // Fills the whole pill, behind its label and track.
        expect(holdBar()[0].props.style).toMatchObject({
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            borderRadius: 999,
            overflow: "hidden",
        });
        await advance(STATION_SWITCH_HOLD_MS - 100);
        await act(async () => control().props.onPressOut());
        expect(holdBar()).toHaveLength(0);
        await advance(500);
        expect(requests).toEqual([]);
        // Leaving and re-entering the press area restarts the hold: off
        // only fires a full hold after the re-entry, with the bar.
        await act(async () => control().props.onPressIn());
        await advance(600);
        await act(async () => control().props.onPressOut());
        await act(async () => control().props.onPressIn());
        await advance(600);
        expect(requests).toEqual([]);
        expect(holdBar().length).toBeGreaterThan(0);
        await advance(STATION_SWITCH_HOLD_MS - 600);
        expect(requests).toEqual([false]);
        expect(holdBar()).toHaveLength(0);
        // The long press itself never turns off (the timer above does).
        await act(async () => control().props.onLongPress());
        expect(requests).toEqual([false]);
        // Off: a single tap (or any press) turns it on; no hint, no bar.
        await act(async () => renderer?.update(view(false)));
        expect(control().props.accessibilityHint).toBeUndefined();
        await act(async () => {
            control().props.onPressIn();
            control().props.onPress();
        });
        expect(holdBar()).toHaveLength(0);
        expect(requests).toEqual([false, true]);
        // Nothing hinted while off.
        expect(hints.count()).toBe(1);
    } finally {
        await act(async () => renderer?.unmount());
        hints.restore();
        jest.useRealTimers();
    }
});

test("LIVE switch: a completed hold is never bounced back ON by Pressable's own long press", async () => {
    jest.useFakeTimers();
    const requests: boolean[] = [];
    const view = (value: boolean) => (
        <StationSwitch
            value={value}
            onValueChange={(next) => requests.push(next)}
        />
    );
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = create(view(true));
        });
        const control = () => pressable(renderer!, "home-station-switch");
        await act(async () => control().props.onPressIn());
        await act(async () => {
            jest.advanceTimersByTime(STATION_SWITCH_HOLD_MS);
        });
        expect(requests).toEqual([false]);
        // The optimistic OFF re-renders, then Pressable's same-delay long
        // press arrives: it must not turn the station back on.
        await act(async () => renderer?.update(view(false)));
        await act(async () => control().props.onLongPress());
        await act(async () => control().props.onPressOut());
        expect(requests).toEqual([false]);
        // A long press that starts while OFF still turns on.
        await act(async () => {
            control().props.onPressIn();
            control().props.onLongPress();
            control().props.onPressOut();
        });
        expect(requests).toEqual([false, true]);
        // The hold reads the latest props: disabled mid-hold → nothing.
        await act(async () => renderer?.update(view(true)));
        await act(async () => control().props.onPressIn());
        await act(async () =>
            renderer?.update(
                <StationSwitch
                    value
                    disabled
                    onValueChange={(next) => requests.push(next)}
                />,
            ),
        );
        await act(async () => {
            jest.advanceTimersByTime(STATION_SWITCH_HOLD_MS);
        });
        expect(requests).toEqual([false, true]);
    } finally {
        await act(async () => renderer?.unmount());
        jest.useRealTimers();
    }
});

test("LIVE switch: a hold completed after re-entering the press area is not reversed by the release's onPress", async () => {
    jest.useFakeTimers();
    const requests: boolean[] = [];
    const view = (value: boolean) => (
        <StationSwitch
            value={value}
            onValueChange={(next) => requests.push(next)}
        />
    );
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = create(view(true));
        });
        const control = () => pressable(renderer!, "home-station-switch");
        // Leave the press area before 1 s (Pressable's one long press is
        // then lost), re-enter: our hold restarts and completes.
        await act(async () => control().props.onPressIn());
        await act(async () => {
            jest.advanceTimersByTime(900);
        });
        await act(async () => control().props.onPressOut());
        await act(async () => control().props.onPressIn());
        await act(async () => {
            jest.advanceTimersByTime(STATION_SWITCH_HOLD_MS);
        });
        expect(requests).toEqual([false]);
        await act(async () => renderer?.update(view(false)));
        // Release inside: Pressable sends onPress (never LONG_PRESS_IN).
        await act(async () => {
            control().props.onPressOut();
            control().props.onPress();
        });
        expect(requests).toEqual([false]);
        // A fresh tap while OFF still turns on.
        await act(async () => {
            control().props.onPressIn();
            control().props.onPressOut();
            control().props.onPress();
        });
        expect(requests).toEqual([false, true]);
        // A tap that began ON never turns on at release, even if the switch
        // reads OFF by then.
        await act(async () => renderer?.update(view(true)));
        await act(async () => control().props.onPressIn());
        await act(async () => renderer?.update(view(false)));
        await act(async () => {
            control().props.onPressOut();
            control().props.onPress();
        });
        expect(requests).toEqual([false, true]);
    } finally {
        await act(async () => renderer?.unmount());
        jest.useRealTimers();
    }
});

test("LIVE switch: after a hold settled by Pressable's long press, the next tap while OFF turns on", async () => {
    jest.useFakeTimers();
    const requests: boolean[] = [];
    const view = (value: boolean) => (
        <StationSwitch
            value={value}
            onValueChange={(next) => requests.push(next)}
        />
    );
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = create(view(true));
        });
        const control = () => pressable(renderer!, "home-station-switch");
        // Pressable's long press may also land first (still ON).
        await act(async () => control().props.onPressIn());
        await act(async () => control().props.onLongPress());
        await act(async () => {
            jest.advanceTimersByTime(STATION_SWITCH_HOLD_MS);
        });
        expect(requests).toEqual([false]);
        await act(async () => renderer?.update(view(false)));
        // Release after a long press: no onPress.
        await act(async () => control().props.onPressOut());
        await act(async () => {
            control().props.onPressIn();
            control().props.onPressOut();
            control().props.onPress();
        });
        expect(requests).toEqual([false, true]);
    } finally {
        await act(async () => renderer?.unmount());
        jest.useRealTimers();
    }
});

test("LIVE switch: a completed hold released outside the press area never swallows the next OFF tap", async () => {
    jest.useFakeTimers();
    const requests: boolean[] = [];
    const view = (value: boolean) => (
        <StationSwitch
            value={value}
            onValueChange={(next) => requests.push(next)}
        />
    );
    const touchEnd = (remaining: number) => ({
        nativeEvent: { touches: Array.from({ length: remaining }, () => ({})) },
    });
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = create(view(true));
        });
        const control = () => pressable(renderer!, "home-station-switch");
        // Leave and re-enter (Pressable's long press is lost), then a second
        // finger lifts mid-hold: that does not end the gesture.
        await act(async () => control().props.onPressIn());
        await act(async () => {
            jest.advanceTimersByTime(900);
        });
        await act(async () => control().props.onPressOut());
        await act(async () => control().props.onPressIn());
        await act(async () => control().props.onTouchEnd(touchEnd(1)));
        await act(async () => {
            jest.advanceTimersByTime(STATION_SWITCH_HOLD_MS);
        });
        expect(requests).toEqual([false]);
        await act(async () => renderer?.update(view(false)));
        // A release inside still sends onPress after the release: no bounce.
        await act(async () => {
            control().props.onPressOut();
            control().props.onPress();
            control().props.onTouchEnd(touchEnd(0));
        });
        expect(requests).toEqual([false]);

        // Now a completed hold released outside: Pressable sends no onPress,
        // only the touch end arrives.
        await act(async () => renderer?.update(view(true)));
        await act(async () => control().props.onPressIn());
        await act(async () => {
            jest.advanceTimersByTime(STATION_SWITCH_HOLD_MS);
        });
        expect(requests).toEqual([false, false]);
        await act(async () => control().props.onPressOut());
        await act(async () => control().props.onTouchEnd(touchEnd(0)));
        await act(async () => renderer?.update(view(false)));
        await act(async () => {
            control().props.onPressIn();
            control().props.onPressOut();
            control().props.onPress();
        });
        expect(requests).toEqual([false, false, true]);
    } finally {
        await act(async () => renderer?.unmount());
        jest.useRealTimers();
    }
});

test("LIVE switch on web: every press-in is a new gesture; the click after a completed hold doesn't turn it back on", async () => {
    jest.useFakeTimers();
    const os = Platform.OS;
    Object.defineProperty(Platform, "OS", { configurable: true, value: "web" });
    const requests: boolean[] = [];
    const view = (value: boolean) => (
        <StationSwitch
            value={value}
            onValueChange={(next) => requests.push(next)}
        />
    );
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = create(view(true));
        });
        const control = () => pressable(renderer!, "home-station-switch");
        // No touch-end settle on web (react-native-web's onPress is the
        // later DOM click).
        expect(control().props.onTouchEnd).toBeUndefined();
        await act(async () => control().props.onPressIn());
        await act(async () => {
            jest.advanceTimersByTime(STATION_SWITCH_HOLD_MS);
        });
        expect(requests).toEqual([false]);
        await act(async () => renderer?.update(view(false)));
        await act(async () => {
            control().props.onPressOut();
            control().props.onPress();
        });
        expect(requests).toEqual([false]);
        // A completed hold released outside sends no click; the next
        // press-in starts over and its tap turns on.
        await act(async () => renderer?.update(view(true)));
        await act(async () => control().props.onPressIn());
        await act(async () => {
            jest.advanceTimersByTime(STATION_SWITCH_HOLD_MS);
        });
        await act(async () => control().props.onPressOut());
        await act(async () => renderer?.update(view(false)));
        await act(async () => {
            control().props.onPressIn();
            control().props.onPressOut();
            control().props.onPress();
        });
        expect(requests).toEqual([false, false, true]);
    } finally {
        await act(async () => renderer?.unmount());
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: os,
        });
        jest.useRealTimers();
    }
});

test("LIVE switch with Reduce Motion: the bar is full at once, off only after the full hold, early release cancels", async () => {
    jest.useFakeTimers();
    const reduce = jest
        .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
        .mockResolvedValue(true);
    const requests: boolean[] = [];
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = create(
                <StationSwitch
                    value
                    onValueChange={(next) => requests.push(next)}
                />,
            );
        });
        const control = () => pressable(renderer!, "home-station-switch");
        const fill = () => {
            const bar = renderer!.root.findAll(
                (node) =>
                    node.props.testID === "home-station-switch-hold" &&
                    typeof node.type === "string",
            )[0];
            const inner = bar.children[0] as ReactTestInstance;
            const style = [inner.props.style].flat() as {
                transform?: { scaleX?: number }[];
            }[];
            return style.find((entry) => entry?.transform)?.transform?.[0]
                ?.scaleX;
        };
        await act(async () => control().props.onPressIn());
        // Full at once (no animation), but nothing turns off yet.
        expect(JSON.parse(JSON.stringify(fill()))).toBe(1);
        await act(async () => {
            jest.advanceTimersByTime(STATION_SWITCH_HOLD_MS - 1);
        });
        expect(requests).toEqual([]);
        await act(async () => control().props.onPressOut());
        await act(async () => {
            jest.advanceTimersByTime(STATION_SWITCH_HOLD_MS);
        });
        expect(requests).toEqual([]);
        await act(async () => control().props.onPressIn());
        await act(async () => {
            jest.advanceTimersByTime(STATION_SWITCH_HOLD_MS);
        });
        expect(requests).toEqual([false]);
    } finally {
        await act(async () => renderer?.unmount());
        // Not mockRestore: the jest-expo mock would lose its promise.
        reduce.mockResolvedValue(false);
        jest.useRealTimers();
    }
});

test("LIVE switch with a screen reader: hint says double-tap, activate turns off once, no hold hint", async () => {
    const screenReader = jest
        .spyOn(AccessibilityInfo, "isScreenReaderEnabled")
        .mockResolvedValue(true);
    const requests: boolean[] = [];
    const hints = spyHoldHints();
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = create(
                <AnchoredHintProvider>
                    <StationSwitch
                        value
                        onValueChange={(next) => requests.push(next)}
                    />
                </AnchoredHintProvider>,
            );
        });
        if (!renderer) throw new Error("switch did not mount");
        const control = () => pressable(renderer!, "home-station-switch");
        expect(control().props.accessibilityHint).toBe(
            translation.HOME_DOUBLE_TAP_TO_TURN_OFF_I18N.string,
        );
        // Activate (the double-tap); a click the platform may add right
        // after it neither toggles again nor hints.
        await act(async () => {
            control().props.onAccessibilityAction({
                nativeEvent: { actionName: "activate" },
            });
            control().props.onPressIn();
            control().props.onPress();
        });
        expect(requests).toEqual([false]);
        expect(hints.count()).toBe(0);
        expect(hintBubbles(renderer)).toHaveLength(0);
        expect(
            renderer.root.findAll(
                (node) => node.props.testID === "home-station-switch-hold",
            ),
        ).toHaveLength(0);
    } finally {
        await act(async () => renderer?.unmount());
        hints.restore();
        screenReader.mockRestore();
    }
});

test("LIVE switch on web ignores react-native-web's always-true screen reader report", async () => {
    const screenReader = jest
        .spyOn(AccessibilityInfo, "isScreenReaderEnabled")
        .mockResolvedValue(true);
    const os = Platform.OS;
    Object.defineProperty(Platform, "OS", { configurable: true, value: "web" });
    const requests: boolean[] = [];
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = create(
                <AnchoredHintProvider>
                    <StationSwitch
                        value
                        onValueChange={(next) => requests.push(next)}
                    />
                </AnchoredHintProvider>,
            );
        });
        const control = pressable(renderer!, "home-station-switch");
        expect(control.props.accessibilityHint).toBe(
            translation.HOME_HOLD_TO_TURN_OFF_I18N.string,
        );
        await act(async () => control.props.onPress());
        expect(requests).toEqual([]);
        // Web: the bubble sits in the host's polite status region.
        expect(hintBubbles(renderer!).length).toBeGreaterThan(0);
        expect(
            renderer!.root.find(
                (node) =>
                    node.props.testID === "anchored-hint-region" &&
                    typeof node.type === "string",
            ).props.role,
        ).toBe("status");
    } finally {
        await act(async () => renderer?.unmount());
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: os,
        });
        screenReader.mockRestore();
    }
});

test("LIVE switch with a screen reader: a click-path activation turns off instead of hinting", async () => {
    const screenReader = jest
        .spyOn(AccessibilityInfo, "isScreenReaderEnabled")
        .mockResolvedValue(true);
    const requests: boolean[] = [];
    const hints = spyHoldHints();
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = create(
                <AnchoredHintProvider>
                    <StationSwitch
                        value
                        onValueChange={(next) => requests.push(next)}
                    />
                </AnchoredHintProvider>,
            );
        });
        await act(async () =>
            pressable(renderer!, "home-station-switch").props.onPress(),
        );
        expect(requests).toEqual([false]);
        expect(hints.count()).toBe(0);
    } finally {
        await act(async () => renderer?.unmount());
        hints.restore();
        screenReader.mockRestore();
    }
});

describe("LIVE switch holds and an inactive Home (blurred or backgrounded)", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    async function mountSwitch(active: boolean) {
        const requests: boolean[] = [];
        const hints = spyHoldHints();
        const view = (nextActive: boolean) => (
            <AnchoredHintProvider>
                <StationSwitch
                    value
                    active={nextActive}
                    onValueChange={(next) => requests.push(next)}
                />
            </AnchoredHintProvider>
        );
        let renderer: ReactTestRenderer | undefined;
        await act(async () => {
            renderer = create(view(active));
        });
        if (!renderer) throw new Error("switch did not mount");
        const mounted = renderer;
        return {
            requests,
            hints,
            renderer: mounted,
            control: () => pressable(mounted, "home-station-switch"),
            holdFill: () =>
                mounted.root.findAll(
                    (node) => node.props.testID === "home-station-switch-hold",
                ),
            setActive: (next: boolean) =>
                act(async () => mounted.update(view(next))),
            advance: (ms: number) =>
                act(async () => {
                    jest.advanceTimersByTime(ms);
                }),
            async dispose() {
                await act(async () => mounted.unmount());
                hints.restore();
            },
        };
    }

    test("a touch hold interrupted by inactivity never completes, even back in the foreground; a fresh hold does", async () => {
        const s = await mountSwitch(true);
        try {
            await act(async () => s.control().props.onPressIn());
            expect(s.holdFill().length).toBeGreaterThan(0);
            await s.advance(STATION_SWITCH_HOLD_MS / 2);
            // Backgrounded mid-hold (the finger stays down): the fill resets.
            await s.setActive(false);
            expect(s.holdFill()).toHaveLength(0);
            // Back before the second is up: the old hold's time passes.
            await s.setActive(true);
            await s.advance(STATION_SWITCH_HOLD_MS);
            expect(s.requests).toEqual([]);
            expect(s.holdFill()).toHaveLength(0);
            await act(async () => s.control().props.onPressOut());
            // A fresh hold turns off.
            await act(async () => s.control().props.onPressIn());
            await s.advance(STATION_SWITCH_HOLD_MS);
            expect(s.requests).toEqual([false]);
        } finally {
            await s.dispose();
        }
    });

    test("no touch hold starts while inactive", async () => {
        const s = await mountSwitch(false);
        try {
            await act(async () => s.control().props.onPressIn());
            expect(s.holdFill()).toHaveLength(0);
            await s.advance(STATION_SWITCH_HOLD_MS * 2);
            expect(s.requests).toEqual([]);
        } finally {
            await s.dispose();
        }
    });

    describe("web keyboard", () => {
        const os = Platform.OS;
        const listeners = new Map<string, (event: { key: string }) => void>();
        const previousDocument = (globalThis as { document?: unknown })
            .document;
        beforeEach(() => {
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: "web",
            });
            listeners.clear();
            (globalThis as { document?: unknown }).document = {
                addEventListener: (type: string, listener: never) =>
                    listeners.set(type, listener),
                removeEventListener: (type: string) => listeners.delete(type),
            };
        });
        afterEach(() => {
            (globalThis as { document?: unknown }).document = previousDocument;
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: os,
            });
        });
        const keyDown = (
            s: Awaited<ReturnType<typeof mountSwitch>>,
            key = "Enter",
        ) =>
            act(async () =>
                s.control().props.onKeyDown({ key, preventDefault: () => {} }),
            );

        test("a key hold interrupted by inactivity never completes, even back in the foreground", async () => {
            const s = await mountSwitch(true);
            try {
                await keyDown(s);
                expect(s.holdFill().length).toBeGreaterThan(0);
                await s.advance(STATION_SWITCH_HOLD_MS / 2);
                await s.setActive(false);
                expect(s.holdFill()).toHaveLength(0);
                await s.setActive(true);
                await s.advance(STATION_SWITCH_HOLD_MS);
                expect(s.requests).toEqual([]);
                expect(s.holdFill()).toHaveLength(0);
                // The key's release is no early release: no hint.
                await act(async () =>
                    listeners.get("keyup")?.({ key: "Enter" }),
                );
                expect(hintBubbles(s.renderer)).toHaveLength(0);
                // A fresh key hold turns off.
                await s.advance(10);
                await keyDown(s);
                await s.advance(STATION_SWITCH_HOLD_MS);
                expect(s.requests).toEqual([false]);
            } finally {
                await s.dispose();
            }
        });

        test("a key hold can't start while inactive", async () => {
            const s = await mountSwitch(false);
            try {
                await keyDown(s);
                await keyDown(s, " ");
                expect(s.holdFill()).toHaveLength(0);
                await s.advance(STATION_SWITCH_HOLD_MS * 2);
                expect(s.requests).toEqual([]);
            } finally {
                await s.dispose();
            }
        });
    });
});

test("header switch and PP button keep their 36px visuals inside a 44px web target", async () => {
    // react-native-web ignores hitSlop: web pads the visual and cancels it.
    expect(36 + 2 * homeHeaderHitInset("web")).toBeGreaterThanOrEqual(44);
    expect(homeHeaderHitInset("android")).toBe(0);
    expect(
        homeHeaderFocusRing({ outlineWidth: 2, outlineOffset: 2 }),
    ).toMatchObject({ outlineOffset: 2 - HOME_HEADER_WEB_HIT_INSET });
    expect(homeHeaderFocusRing({})).toEqual({});
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <View>
                <StationSwitch value={false} onValueChange={() => {}} />
                <PairingButton onPress={() => {}} />
            </View>,
        );
    });
    if (!renderer) throw new Error("header controls did not mount");
    for (const testID of ["home-station-switch", "home-pairing-button"]) {
        const control = pressable(renderer, testID);
        const [target] = [control?.props.style].flat();
        expect(target).toMatchObject({
            padding: HOME_HEADER_WEB_HIT_INSET,
            margin: -HOME_HEADER_WEB_HIT_INSET,
        });
        // Native (jest runs as native) keeps hitSlop to reach 44/48.
        expect(HOME_HEADER_WEB_HIT_INSET).toBe(0);
        expect(control?.props.hitSlop).toEqual(
            testID === "home-station-switch"
                ? { top: 6, bottom: 6, left: 4, right: 4 }
                : 4,
        );
        const visual = control?.findAll(
            (node) =>
                typeof node.type !== "string" &&
                [node.props.style].flat().some((style) => style?.height === 36),
        );
        expect(visual?.length).toBeGreaterThan(0);
    }
    await act(async () => renderer?.unmount());
});

test("PairingButton shows the notice dot only when hasNotice is true", async () => {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(<PairingButton onPress={() => {}} />);
    });
    expect(
        renderer?.root.findAll(
            (node) =>
                typeof node.type === "string" &&
                node.props.testID === "home-pairing-button-notice",
        ),
    ).toHaveLength(0);
    await act(async () => {
        renderer?.update(<PairingButton onPress={() => {}} hasNotice />);
    });
    const notices = renderer?.root.findAll(
        (node) =>
            typeof node.type === "string" &&
            node.props.testID === "home-pairing-button-notice",
    );
    expect(notices).toHaveLength(1);
    expect(notices?.[0]?.props.style).toMatchObject({
        width: 12,
        height: 12,
        borderRadius: 6,
        borderWidth: 2,
        backgroundColor: APP_SKINS.current.home.noticeBadge,
        borderColor: APP_SKINS.current.home.noticeBadgeBorder,
    });
    const btn = pressable(renderer!, "home-pairing-button");
    expect(btn?.props.accessibilityLabel).toContain(
        "Your old pairing link no longer works.",
    );
    await act(async () => renderer?.unmount());
});

test("one station card is open at a time and the first starts expanded", async () => {
    let hook: ReturnType<typeof useSingleOpenStationCard> | undefined;
    function Probe({ ids }: { ids: string[] }) {
        hook = useSingleOpenStationCard(ids);
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(<Probe ids={["this-device", "cloud"]} />);
    });
    expect(hook?.openId).toBe("this-device");
    await act(async () => hook?.toggle("cloud"));
    expect(hook?.openId).toBe("cloud");
    await act(async () => hook?.toggle("cloud"));
    expect(hook?.openId).toBeNull();
    await act(async () => hook?.toggle("cloud"));
    await act(async () => renderer?.update(<Probe ids={["this-device"]} />));
    expect(hook?.openId).toBeNull();
    // Reset: back to the first card open.
    await act(async () => hook?.reset());
    expect(hook?.openId).toBe("this-device");
    await act(async () => renderer?.update(<Probe ids={["cloud"]} />));
    expect(hook?.openId).toBe("cloud");
    await act(async () => renderer?.unmount());
});

test("Station settings follows a host-owned open state when one is passed", async () => {
    const changes: boolean[] = [];
    const view = (open: boolean | undefined) => (
        <ThisDeviceCard
            expanded
            onToggle={() => {}}
            capacity={resolveThisDeviceCapacity({
                running: false,
                publicConnected: 0,
                personalConnected: 0,
                configured: baseline,
            })}
            metricsPending={false}
            controls={{
                baseline,
                desired: baseline,
                personalMin: 1,
                disabled: false,
                dimmed: false,
                onStage: () => {},
                onRelease: () => {},
            }}
            quietHours={null}
            onOpenQuietHours={() => {}}
            notice={null}
            scrollRef={createRef()}
            settingsOpen={open}
            onSettingsOpenChange={(next) => changes.push(next)}
        />
    );
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(view(false));
    });
    const toggle = () => pressable(renderer!, "home-station-settings-toggle");
    const expanded = () => toggle()?.props.accessibilityState.expanded;
    expect(expanded()).toBe(false);
    // A press asks the host; the disclosure opens only when the host says.
    await act(async () => toggle()?.props.onPress());
    expect(changes).toEqual([true]);
    expect(expanded()).toBe(false);
    await act(async () => renderer?.update(view(true)));
    expect(expanded()).toBe(true);
    await act(async () => toggle()?.props.onPress());
    expect(changes).toEqual([true, false]);
    // The host closes it (Home before the tour).
    await act(async () => renderer?.update(view(false)));
    expect(expanded()).toBe(false);
    await act(async () => renderer?.unmount());
});

const baseline = (() => {
    const { privateKey: _key, ...values } = {
        ...getDefaultInproxyParameters(),
        maxClients: 2,
        maxPersonalClients: 5,
    };
    return values;
})();

test("This Device shows configured totals collapsed, tiles expanded and releases sliders without Save", async () => {
    const released: object[] = [];
    const staged: object[] = [];
    const opened: string[] = [];
    const view = (expanded: boolean) => (
        <ThisDeviceCard
            expanded={expanded}
            onToggle={() => {}}
            capacity={resolveThisDeviceCapacity({
                running: true,
                publicConnected: 1,
                personalConnected: 3,
                configured: baseline,
            })}
            metricsPending={false}
            controls={{
                baseline,
                desired: { ...baseline, maxPersonalClients: 20 },
                personalMin: 1,
                disabled: false,
                dimmed: false,
                onStage: (patch) => staged.push(patch),
                onRelease: (patch) => released.push(patch),
            }}
            quietHours={null}
            onOpenQuietHours={() => opened.push("quiet-hours")}
            notice={null}
            scrollRef={createRef()}
            initialSettingsOpen
        />
    );
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(view(false));
    });
    if (!renderer) throw new Error("card did not mount");
    // Default configuration is 2 public + 5 personal: show “4 / 7”, not “/ 30”.
    expect(texts(renderer)).toEqual(expect.arrayContaining(["4", "/ 7"]));
    expect(
        renderer.root.findAllByProps({ testID: "home-this-device-public" }),
    ).toHaveLength(0);
    await act(async () => renderer?.update(view(true)));
    expect(texts(renderer)).toEqual(
        expect.arrayContaining(["1", "/ 2", "3", "/ 5"]),
    );
    expect(texts(renderer)).toContain(
        translation.HOME_QUIET_HOURS_OFF_I18N.string,
    );
    expect(
        renderer.root.findAll((node) => node.props.testID === "settings-save"),
    ).toHaveLength(0);
    const sliders = renderer.root.findAllByType(EditableNumberSlider);
    const publicSlider = sliders.find(
        (slider) => slider.props.testID === "home-public-peers",
    );
    // Personal is 20, so Public is clamped to the combined 30.
    await act(async () => {
        await publicSlider?.props.onChange(25);
        publicSlider?.props.onCommit(25);
    });
    expect(staged).toEqual([{ maxClients: 10 }]);
    expect(released).toEqual([{ maxClients: 10 }]);
    await act(async () =>
        pressable(renderer!, "home-quiet-hours")?.props.onPress(),
    );
    expect(opened).toEqual(["quiet-hours"]);
    await act(async () => renderer?.unmount());
});

test("This Device off: “Tap to turn on” replaces the count, turns the station on and is not nested in the toggle", async () => {
    const turnedOn = jest.fn();
    const toggled = jest.fn();
    const card = (off: boolean, expanded = false) => (
        <ThisDeviceCard
            expanded={expanded}
            onToggle={toggled}
            capacity={resolveThisDeviceCapacity({
                running: false,
                publicConnected: 0,
                personalConnected: 0,
                configured: baseline,
            })}
            metricsPending={false}
            controls={null}
            quietHours={null}
            onOpenQuietHours={() => {}}
            notice={null}
            scrollRef={createRef()}
            onTurnOn={off ? turnedOn : undefined}
        />
    );
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(card(true));
    });
    if (!renderer) throw new Error("card did not mount");
    const action = renderer.root.find(
        (node) =>
            node.props.testID === "home-this-device-turn-on" &&
            node.props.accessibilityRole === "button" &&
            typeof node.type !== "string",
    );
    // The accessible name is the visible text; the hint says what it does.
    expect(action.props.accessibilityLabel).toBe(
        translation.HOME_TAP_TO_TURN_ON_I18N.string,
    );
    expect(action.props.accessibilityHint).toBe(
        translation.HOME_TURN_ON_ACCESSIBILITY_HINT_I18N.string,
    );
    expect(texts(renderer)).toContain("Tap to turn on");
    expect(texts(renderer)).not.toContain("/ 7");
    // Sibling of the disclosure toggle, never inside it.
    const toggle = pressable(renderer, "home-card-this-device-toggle");
    // Off: the toggle says so instead of announcing “0 of 7 connected”.
    expect(toggle.props.accessibilityLabel).toBe("This Device: off");
    expect(
        toggle.findAll(
            (node) => node.props.testID === "home-this-device-turn-on",
        ),
    ).toHaveLength(0);
    await act(async () => action.props.onPress());
    expect(turnedOn).toHaveBeenCalledTimes(1);
    expect(toggled).not.toHaveBeenCalled();
    await act(async () => toggle.props.onPress());
    expect(toggled).toHaveBeenCalledTimes(1);
    // Expanded and off: still the action, not “n connected”.
    await act(async () => renderer?.update(card(true, true)));
    await act(async () =>
        pressable(renderer!, "home-this-device-turn-on")?.props.onPress(),
    );
    expect(turnedOn).toHaveBeenCalledTimes(2);
    // Running (no onTurnOn): the count is back.
    await act(async () => renderer?.update(card(false)));
    expect(
        renderer.root.findAll(
            (node) => node.props.testID === "home-this-device-turn-on",
        ),
    ).toHaveLength(0);
    expect(texts(renderer)).toEqual(expect.arrayContaining(["0", "/ 7"]));
    expect(
        pressable(renderer, "home-card-this-device-toggle").props
            .accessibilityLabel,
    ).toBe("This Device: 0 of 7 connected");
    await act(async () => renderer?.unmount());
});

test("This Device notices: next-start hint, load failure and apply failure", () => {
    const state = (patch: Partial<RuntimeSettingsSnapshot>) =>
        ({
            baseline,
            desired: baseline,
            persisted: baseline,
            dispatched: null,
            phase: "idle",
            error: null,
            station: "RUNNING",
            connectedPeers: 0,
            observedPairing: null,
            ready: true,
            dirty: false,
            restartConfirmed: false,
            ...patch,
        }) satisfies RuntimeSettingsSnapshot;
    expect(resolveThisDeviceNotice(state({}))).toBeNull();
    expect(
        resolveThisDeviceNotice(
            state({ persisted: { ...baseline, maxClients: 6 } }),
        ),
    ).toBe("next-start");
    expect(
        resolveThisDeviceNotice(
            state({
                station: "STOPPED",
                persisted: { ...baseline, maxClients: 6 },
            }),
        ),
    ).toBeNull();
    expect(resolveThisDeviceNotice(state({ error: "load-failed" }))).toBe(
        "load-failed",
    );
    expect(resolveThisDeviceNotice(state({ error: "restart-failed" }))).toBe(
        "apply-failed",
    );
});

function recordingNative() {
    const listeners = new Set<(event: InproxyEvent) => void>();
    const starts: InproxyParameters[] = [];
    const dispatched: InproxyParameters[] = [];
    const module: ConduitModuleAPI = {
        paramsChanged: async (params) => {
            dispatched.push(params);
        },
        toggleInProxy: async (params) => {
            starts.push(params);
        },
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
    return {
        module,
        starts,
        dispatched,
        error: (action: "inProxyStartFailed" | "inProxyMustUpgrade") =>
            listeners.forEach((listener) =>
                listener({ type: "proxyError", data: { action } }),
            ),
        /**
         * Live connected-peer gauges (all Public) for the restart-prompt
         * rule, and how many workers are announcing.
         */
        peers: (connected: number, announcing = 0) => {
            const zeroed = getZeroedInproxyActivityStats();
            listeners.forEach((listener) =>
                listener({
                    type: "inProxyActivityStats",
                    data: {
                        ...zeroed,
                        currentAnnouncingWorkers: announcing,
                        currentConnectedClients: connected,
                        segments: {
                            ...zeroed.segments,
                            common: {
                                ...zeroed.segments.common,
                                currentConnectedClients: connected,
                            },
                        },
                    },
                }),
            );
        },
        status: (status: "RUNNING" | "STOPPED") =>
            listeners.forEach((listener) =>
                listener({
                    type: "proxyState",
                    data: {
                        status,
                        networkState:
                            status === "RUNNING" ? "HAS_INTERNET" : null,
                    },
                }),
            ),
    };
}

async function mountAndroidHome(children: React.ReactNode) {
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
                            {children}
                            <ModalHost />
                        </InproxyProvider>
                    </ModalProvider>
                </ToastProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("Home test did not mount");
    return {
        native,
        renderer,
        async dispose() {
            await act(async () => renderer?.unmount());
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

test("the Home switch starts the station without discarding an unsaved stopped preview", async () => {
    await AsyncStorage.clear();
    let runtime: ReturnType<typeof useInproxyRuntimeSettings> | undefined;
    let station: ReturnType<typeof useOptimisticStationSwitch> | undefined;
    const failures: string[] = [];
    function HomeSwitchProbe() {
        const { toggleInproxy } = useInproxyContext();
        runtime = useInproxyRuntimeSettings();
        station = useOptimisticStationSwitch({
            status: runtime.state.station,
            toggle: toggleInproxy,
            onFailure: (failure) => failures.push(failure),
        });
        return (
            <StationSwitch
                value={station.displayedOn}
                onValueChange={station.setOn}
            />
        );
    }
    const h = await mountAndroidHome(<HomeSwitchProbe />);
    const hydrationDispatches = h.native.dispatched.length;
    try {
        await act(async () => {
            h.native.status("STOPPED");
            runtime?.owner.stage({ maxClients: 7 });
        });
        await act(async () =>
            pressable(h.renderer, "home-station-switch")?.props.onPress(),
        );
        expect(station?.displayedOn).toBe(true);
        expect(h.native.starts).toHaveLength(1);
        await act(async () => h.native.status("RUNNING"));
        expect(station).toMatchObject({ displayedOn: true, pending: false });
        expect(runtime?.state).toMatchObject({
            desired: { maxClients: 7 },
            dirty: true,
        });
        expect(failures).toEqual([]);
        expect(h.native.dispatched).toHaveLength(hydrationDispatches);
    } finally {
        await h.dispose();
    }
});

test("releasing a running This Device slider with connected peers opens restart consent; cancel restores without dispatch", async () => {
    await AsyncStorage.clear();
    let runtime: ReturnType<typeof useInproxyRuntimeSettings> | undefined;
    function Probe() {
        runtime = useInproxyRuntimeSettings();
        return (
            <ThisDeviceSection
                expanded
                onToggle={() => {}}
                focused
                onOpenQuietHours={() => {}}
                scrollRef={createRef()}
            />
        );
    }
    const h = await mountAndroidHome(<Probe />);
    const hydrationDispatches = h.native.dispatched.length;
    try {
        await act(async () => {
            h.native.status("RUNNING");
            h.native.peers(2);
        });
        const before = runtime?.state.baseline.maxClients;
        await act(async () => {
            runtime?.owner.stage({ maxClients: 9 });
            expect(runtime?.owner.release()).toBe("confirmation-required");
        });
        const cancel = pressable(h.renderer, "runtime-settings-cancel");
        expect(cancel).toBeDefined();
        expect(pressable(h.renderer, "runtime-settings-confirm")).toBeDefined();
        await act(async () => cancel?.props.onPress());
        expect(runtime?.state).toMatchObject({
            phase: "idle",
            desired: { maxClients: before },
            dirty: false,
        });
        expect(h.native.dispatched).toHaveLength(hydrationDispatches);
    } finally {
        await h.dispose();
    }
});

test("a native start failure report rolls the Home switch back with a toast, before the deadline", async () => {
    await AsyncStorage.clear();
    let station: ReturnType<typeof useOptimisticStationSwitch> | undefined;
    const failures: string[] = [];
    function HomeSwitchProbe() {
        const { toggleInproxy } = useInproxyContext();
        const { state } = useInproxyRuntimeSettings();
        station = useOptimisticStationSwitch({
            status: state.station,
            toggle: toggleInproxy,
            failure: useInproxyLastFailure(),
            onFailure: (failure) => failures.push(failure),
        });
        return (
            <StationSwitch
                value={station.displayedOn}
                onValueChange={station.setOn}
            />
        );
    }
    jest.useFakeTimers();
    const h = await mountAndroidHome(<HomeSwitchProbe />);
    try {
        await act(async () => h.native.status("STOPPED"));
        await act(async () =>
            pressable(h.renderer, "home-station-switch")?.props.onPress(),
        );
        expect(station?.displayedOn).toBe(true);
        await act(async () => {
            jest.advanceTimersByTime(500);
            h.native.error("inProxyStartFailed");
        });
        // Flush TanStack Query's batched notification.
        await act(async () => jest.advanceTimersByTime(10));
        expect(station).toMatchObject({ displayedOn: false, pending: false });
        expect(failures).toEqual(["start-failed"]);
        await act(async () => jest.advanceTimersByTime(60_000));
        expect(failures).toEqual(["start-failed"]);
    } finally {
        await h.dispose();
        jest.useRealTimers();
    }
});

type RuntimeOwner = ReturnType<typeof useInproxyRuntimeSettings>["owner"];

function ThisDeviceProbe({
    onRuntime,
}: {
    onRuntime: (runtime: ReturnType<typeof useInproxyRuntimeSettings>) => void;
}) {
    onRuntime(useInproxyRuntimeSettings());
    return (
        <ThisDeviceSection
            expanded
            onToggle={() => {}}
            focused
            onOpenQuietHours={() => {}}
            scrollRef={createRef()}
        />
    );
}

test("This Device says it is waiting for people while running and announcing with nobody connected", async () => {
    await AsyncStorage.clear();
    let announcing: number | undefined;
    function AnnouncingProbe() {
        announcing = useInproxyCurrentAnnouncingWorkers().data;
        return null;
    }
    const h = await mountAndroidHome(
        <>
            <AnnouncingProbe />
            <ThisDeviceProbe onRuntime={() => {}} />
        </>,
    );
    const waiting = () =>
        h.renderer.root.findAll(
            (node) =>
                node.props.testID === "home-this-device-waiting" &&
                typeof node.type === "string",
        ).length > 0;
    // Each report, then TanStack Query's batched notification.
    const report = (send: () => void) =>
        act(async () => {
            send();
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    try {
        await report(() => h.native.status("RUNNING"));
        // Live counts not in yet: no claim either way.
        expect(waiting()).toBe(false);
        await report(() => h.native.peers(0, 2));
        expect(announcing).toBe(2);
        expect(waiting()).toBe(true);
        expect(texts(h.renderer)).toContain(
            translation.HOME_THIS_DEVICE_WAITING_I18N.string,
        );
        // The first connection ends the wait.
        await report(() => h.native.peers(1, 1));
        expect(waiting()).toBe(false);
        // Not announcing (e.g. at capacity or between polls): no line.
        await report(() => h.native.peers(0, 0));
        expect(announcing).toBe(0);
        expect(waiting()).toBe(false);
        await report(() => h.native.peers(0, 2));
        expect(waiting()).toBe(true);
        await report(() => h.native.status("STOPPED"));
        expect(waiting()).toBe(false);
    } finally {
        await h.dispose();
    }
});

test.each([
    ["load-failed", (owner: RuntimeOwner) => owner.storageLoadFailed()],
    ["apply-failed", (owner: RuntimeOwner) => owner.restartFailed()],
    [
        "invalid",
        (owner: RuntimeOwner) =>
            expect(owner.release({ maxClients: 10_000 })).toBe("invalid"),
    ],
] as const)(
    "a %s settings notice hides the waiting line and stops the orb's waiting state",
    async (_notice, fail) => {
        await AsyncStorage.clear();
        let runtime: ReturnType<typeof useInproxyRuntimeSettings> | undefined;
        let orbWaiting: boolean | undefined;
        function OrbWaitingProbe() {
            // The rule Home passes to the main orb's ripple.
            orbWaiting = useThisDeviceWaitingForPeers();
            return null;
        }
        const h = await mountAndroidHome(
            <>
                <OrbWaitingProbe />
                <ThisDeviceProbe onRuntime={(value) => (runtime = value)} />
            </>,
        );
        const line = () =>
            h.renderer.root.findAll(
                (node) =>
                    node.props.testID === "home-this-device-waiting" &&
                    typeof node.type === "string",
            ).length > 0;
        const report = (send: () => void) =>
            act(async () => {
                send();
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
        try {
            await report(() => h.native.status("RUNNING"));
            await report(() => h.native.peers(0, 2));
            expect([line(), orbWaiting]).toEqual([true, true]);
            await report(() => fail(runtime!.owner));
            expect(runtime?.state.error).not.toBeNull();
            expect([line(), orbWaiting]).toEqual([false, false]);
        } finally {
            await h.dispose();
        }
    },
);

test("confirming a running release with connected peers through Home dispatches exactly once and closes the consent modal", async () => {
    await AsyncStorage.clear();
    let runtime: ReturnType<typeof useInproxyRuntimeSettings> | undefined;
    const h = await mountAndroidHome(
        <ThisDeviceProbe onRuntime={(value) => (runtime = value)} />,
    );
    const hydrationDispatches = h.native.dispatched.length;
    try {
        await act(async () => {
            h.native.status("RUNNING");
            h.native.peers(1);
        });
        await act(async () => {
            runtime?.owner.stage({ maxClients: 9 });
            expect(runtime?.owner.release()).toBe("confirmation-required");
        });
        const confirm = pressable(h.renderer, "runtime-settings-confirm");
        expect(confirm).toBeDefined();
        await act(async () => confirm?.props.onPress());
        // Let the dispatch resolve and the 250ms close animation finish.
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 700));
        });
        expect(h.native.dispatched).toHaveLength(hydrationDispatches + 1);
        expect(h.native.dispatched.at(-1)?.maxClients).toBe(9);
        expect(runtime?.state).toMatchObject({
            phase: "dispatched",
            baseline: { maxClients: 9 },
        });
        expect(
            h.renderer.root.findAll(
                (node) => node.props.testID === "home-restart-confirmation",
            ),
        ).toHaveLength(0);
    } finally {
        await h.dispose();
    }
});

test("releasing on a stopped station queues the change without a confirmation modal", async () => {
    await AsyncStorage.clear();
    let runtime: ReturnType<typeof useInproxyRuntimeSettings> | undefined;
    const h = await mountAndroidHome(
        <ThisDeviceProbe onRuntime={(value) => (runtime = value)} />,
    );
    const hydrationDispatches = h.native.dispatched.length;
    try {
        await act(async () => h.native.status("STOPPED"));
        await act(async () => {
            runtime?.owner.stage({ maxClients: 4 });
            expect(runtime?.owner.release()).toBe("queued");
        });
        expect(
            h.renderer.root.findAll(
                (node) =>
                    node.props.testID === "runtime-settings-confirm" ||
                    node.props.testID === "home-restart-confirmation",
            ),
        ).toHaveLength(0);
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(h.native.dispatched).toHaveLength(hydrationDispatches + 1);
        expect(runtime?.state.baseline.maxClients).toBe(4);
    } finally {
        await h.dispose();
    }
});
