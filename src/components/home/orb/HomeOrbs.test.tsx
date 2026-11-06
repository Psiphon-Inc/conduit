import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { AccessibilityInfo, Platform } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { getAnimatedStyle } from "react-native-reanimated";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppAppearanceProvider } from "@/src/appearance/AppAppearance";
import {
    HOME_ORB_HOLD_MAX_DISTANCE,
    HomeOrbs,
} from "@/src/components/home/orb/HomeOrbs";
import {
    type HomeOrbFocusTarget,
    resolveHomeOrbs,
} from "@/src/components/home/orb/homeOrbSemantics";
import { STATION_HOLD_MS } from "@/src/components/home/stationHold";
import { AnchoredHintProvider } from "@/src/components/ui/AnchoredHint";
import i18nService from "@/src/i18n/i18n";
import translation from "@/src/i18n/locales/en/translation.json";

beforeAll(() => i18nService.initI18n());

const storage = {
    getItem: async () => "current",
    setItem: async () => {},
};

async function mount(
    orbs: ReturnType<typeof resolveHomeOrbs>,
    onFocusStation: (target: HomeOrbFocusTarget) => void,
    layer?: "both" | "scene" | "targets",
    onTurnOn?: () => void,
    onTurnOff?: () => void,
) {
    const client = new QueryClient();
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <AppAppearanceProvider storage={storage}>
                    <AnchoredHintProvider>
                        <HomeOrbs
                            orbs={orbs}
                            width={360}
                            frozen
                            layer={layer}
                            onFocusStation={onFocusStation}
                            onTurnOn={onTurnOn}
                            onTurnOff={onTurnOff}
                        />
                    </AnchoredHintProvider>
                </AppAppearanceProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    return renderer;
}

const buttons = (renderer: ReactTestRenderer) => {
    const seen = new Set<string>();
    return renderer.root
        .findAll(
            (node) =>
                node.props.accessibilityRole === "button" &&
                typeof node.props.onPress === "function",
        )
        .filter((node) => {
            if (seen.has(node.props.testID)) return false;
            seen.add(node.props.testID);
            return true;
        })
        .map((node) => ({
            testID: node.props.testID as string,
            role: node.props.accessibilityRole as string,
            label: node.props.accessibilityLabel as string,
            press: node.props.onPress as () => void,
        }));
};

test("each station orb is a labelled button that focuses its card, never a toggle or modal", async () => {
    const focused: HomeOrbFocusTarget[] = [];
    const renderer = await mount(
        resolveHomeOrbs({
            thisDevice: {
                live: true,
                publicConnected: 2,
                personalConnected: 1,
            },
            cloud: { live: true, publicConnected: 5, personalConnected: 4 },
        }),
        (target) => focused.push(target),
    );
    const found = buttons(renderer);
    expect(found.map((button) => button.testID)).toEqual([
        "orb-primary",
        "home-orb-left",
        "home-orb-pool",
    ]);
    expect(found.every((button) => button.role === "button")).toBe(true);
    expect(found[0].label).toBe(
        "This Device station, live, 3 connected. Shows its card.",
    );
    expect(found[1].label).toBe(
        "Cloud station, live, 9 connected. Shows its card.",
    );
    // Cloud carries more personal peers (4 vs 1), so the pool shows Cloud.
    expect(found[2].label).toBe(
        "Personal sharing, live, 5 personal connected. Shows the Cloud card.",
    );
    await act(async () => found.forEach((button) => button.press()));
    expect(focused).toEqual([
        { card: "this-device", emphasis: null },
        { card: "cloud", emphasis: null },
        { card: "cloud", emphasis: "personal" },
    ]);
    // No “Tap to Turn On” hint is rendered anywhere.
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Tap to Turn On");
    await act(async () => renderer.unmount());
});

const testIds = (renderer: ReactTestRenderer, pattern: RegExp) =>
    Array.from(
        new Set(
            renderer.root
                .findAll(
                    (node) =>
                        typeof node.props.testID === "string" &&
                        pattern.test(node.props.testID),
                )
                .map((node) => node.props.testID as string),
        ),
    ).sort();

test("off station orbs announce off; connection lights only fly for connected peers", async () => {
    const renderer = await mount(
        resolveHomeOrbs({
            thisDevice: {
                live: false,
                publicConnected: 0,
                personalConnected: 0,
            },
            cloud: null,
        }),
        () => {},
    );
    const found = buttons(renderer);
    expect(found.map((button) => button.testID)).toEqual([
        "orb-primary",
        "home-orb-pool",
    ]);
    expect(found[0].label).toBe(
        "This Device station, off, 0 connected. Shows its card.",
    );
    expect(testIds(renderer, /-lights?(-\d+)?$/)).toEqual([]);
    await act(async () => renderer.unmount());
});

test("each orb draws one connection light per connected peer, clamped to 12; the orbiting peer marks are gone", async () => {
    const renderer = await mount(
        resolveHomeOrbs({
            thisDevice: {
                live: true,
                publicConnected: 2,
                personalConnected: 1,
            },
            cloud: { live: true, publicConnected: 52, personalConnected: 35 },
        }),
        () => {},
    );
    const lightsOf = (orbTestId: string) =>
        testIds(renderer, new RegExp(`^${orbTestId}-light-\\d+$`)).length;
    // Centre = This Device public + personal; left = Cloud; pool = personal
    // peers of every live station (1 + 35).
    expect(lightsOf("orb-primary")).toBe(3);
    expect(lightsOf("home-orb-left")).toBe(12);
    expect(lightsOf("home-orb-pool")).toBe(12);
    expect(testIds(renderer, /-lights$/)).toEqual([
        "home-orb-left-lights",
        "home-orb-pool-lights",
        "orb-primary-lights",
    ]);
    // Lights replace the earlier orbiting peer marks.
    expect(testIds(renderer, /-marks$/)).toEqual([]);
    await act(async () => renderer.unmount());
});

test("decorative orbs (no station on this platform) are not buttons", async () => {
    const renderer = await mount(
        resolveHomeOrbs({ thisDevice: null, cloud: null }),
        () => {},
    );
    expect(buttons(renderer)).toHaveLength(0);
    expect(
        renderer.root.findAll(
            (node) =>
                node.props.testID === "orb-primary" &&
                node.props.accessible === false,
        ).length,
    ).toBeGreaterThan(0);
    await act(async () => renderer.unmount());
});

test("the scene layer only paints (no buttons); the targets layer holds the labelled orb buttons", async () => {
    const orbs = resolveHomeOrbs({
        thisDevice: { live: true, publicConnected: 2, personalConnected: 1 },
        cloud: null,
    });
    const scene = await mount(orbs, () => {}, "scene");
    expect(buttons(scene)).toHaveLength(0);
    const sceneStage = scene.root.findAll(
        (node) =>
            node.props.testID === "home-orbs" && typeof node.type === "string",
    )[0];
    expect(sceneStage.props.pointerEvents).toBe("none");
    expect(
        scene.root.findAll((node) => node.props.testID === "orb-primary"),
    ).toHaveLength(0);
    // The fixed scene draws the lights: 3 at This Device, 1 at the pool.
    expect(testIds(scene, /-light-\d+$/)).toEqual([
        "home-orb-pool-light-0",
        "orb-primary-light-0",
        "orb-primary-light-1",
        "orb-primary-light-2",
    ]);
    await act(async () => scene.unmount());

    const focused: HomeOrbFocusTarget[] = [];
    const targets = await mount(
        orbs,
        (target) => focused.push(target),
        "targets",
    );
    const found = buttons(targets);
    expect(found.map((button) => button.testID)).toEqual([
        "orb-primary",
        "home-orb-pool",
    ]);
    // Targets carry no orb paint or lights (the fixed scene draws them).
    expect(testIds(targets, /^home-orbs$|-lights?(-\d+)?$/)).toEqual([]);
    await act(async () => found[0].press());
    expect(focused).toEqual([{ card: "this-device", emphasis: null }]);
    await act(async () => targets.unmount());
});

test("while This Device is off the main orb turns the station on; live it focuses its card", async () => {
    const focused: HomeOrbFocusTarget[] = [];
    const turnOn = jest.fn();
    const off = await mount(
        resolveHomeOrbs({
            thisDevice: {
                live: false,
                publicConnected: 0,
                personalConnected: 0,
            },
            cloud: null,
        }),
        (target) => focused.push(target),
        undefined,
        turnOn,
    );
    const [primary, pool] = buttons(off);
    expect(primary.testID).toBe("orb-primary");
    expect(primary.label).toBe("This Device station, off. Tap to turn on.");
    await act(async () => primary.press());
    expect(turnOn).toHaveBeenCalledTimes(1);
    expect(focused).toEqual([]);
    // The pool orb keeps focusing This Device's card.
    await act(async () => pool.press());
    expect(focused).toEqual([{ card: "this-device", emphasis: "personal" }]);
    await act(async () => off.unmount());

    const live = await mount(
        resolveHomeOrbs({
            thisDevice: {
                live: true,
                publicConnected: 1,
                personalConnected: 0,
            },
            cloud: null,
        }),
        (target) => focused.push(target),
        undefined,
        turnOn,
    );
    await act(async () => buttons(live)[0].press());
    expect(turnOn).toHaveBeenCalledTimes(1);
    expect(focused.at(-1)).toEqual({ card: "this-device", emphasis: null });
    await act(async () => live.unmount());
});

/** The targets layer with an `update` for later props (station, activity). */
async function mountTargets(props: {
    readonly orbs: ReturnType<typeof resolveHomeOrbs>;
    readonly onFocusStation?: (target: HomeOrbFocusTarget) => void;
    readonly onTurnOn?: () => void;
    readonly onTurnOff?: () => void;
    readonly active?: boolean;
}) {
    const client = new QueryClient();
    const view = (next: typeof props) => (
        <QueryClientProvider client={client}>
            <AppAppearanceProvider storage={storage}>
                <AnchoredHintProvider>
                    <HomeOrbs
                        orbs={next.orbs}
                        width={360}
                        frozen
                        layer="targets"
                        active={next.active ?? true}
                        onFocusStation={next.onFocusStation ?? (() => {})}
                        onTurnOn={next.onTurnOn}
                        onTurnOff={next.onTurnOff}
                    />
                </AnchoredHintProvider>
            </AppAppearanceProvider>
        </QueryClientProvider>
    );
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(view(props));
    });
    if (!renderer) throw new Error("did not mount");
    const mounted = renderer;
    return {
        renderer: mounted,
        update: (next: Partial<typeof props>) =>
            act(async () => mounted.update(view({ ...props, ...next }))),
    };
}

const offThisDevice = () =>
    resolveHomeOrbs({
        thisDevice: { live: false, publicConnected: 0, personalConnected: 0 },
        cloud: null,
    });

const liveThisDevice = (publicConnected = 1) =>
    resolveHomeOrbs({
        thisDevice: { live: true, publicConnected, personalConnected: 0 },
        cloud: null,
    });

/** The main orb's hold gesture (an RNGH long press around its button). */
function holdGesture(renderer: ReactTestRenderer) {
    const detector = renderer.root
        .findAllByType(GestureDetector)
        .find((node) =>
            node.findAll((child) => child.props.testID === "orb-primary"),
        );
    if (!detector) throw new Error("no hold gesture on the main orb");
    return detector.props.gesture;
}

const primaryButton = (renderer: ReactTestRenderer) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === "orb-primary" &&
            typeof node.props.onPress === "function",
    )[0];

const hintShown = (renderer: ReactTestRenderer) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === "orb-primary-hint" &&
            typeof node.type === "string",
    ).length > 0;

test("live This Device orb: a held long press turns the station off with the switch's haptic; the press that follows is not a tap", async () => {
    const focused: HomeOrbFocusTarget[] = [];
    const turnOff = jest.fn();
    const haptic = jest.spyOn(Haptics, "impactAsync");
    const renderer = await mount(
        liveThisDevice(),
        (target) => focused.push(target),
        "targets",
        jest.fn(),
        turnOff,
    );
    try {
        const gesture = holdGesture(renderer);
        expect(gesture.handlerName).toBe("LongPressGestureHandler");
        expect(gesture.config).toMatchObject({
            enabled: true,
            minDurationMs: STATION_HOLD_MS,
            maxDist: HOME_ORB_HOLD_MAX_DISTANCE,
            shouldCancelWhenOutside: true,
        });
        // Begin shows the ring; completion (RNGH activates the long press
        // after minDuration) turns off once.
        await act(async () => gesture.handlers.onBegin({}));
        expect(turnOff).not.toHaveBeenCalled();
        await act(async () => gesture.handlers.onStart({}));
        expect(turnOff).toHaveBeenCalledTimes(1);
        expect(haptic).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Light);
        await act(async () => gesture.handlers.onFinalize({}, true));
        // A release that still reaches the button (web) neither focuses
        // nor hints.
        await act(async () => primaryButton(renderer).props.onPress());
        expect(focused).toEqual([]);
        expect(hintShown(renderer)).toBe(false);
        // The next tap is a tap again.
        await act(async () => gesture.handlers.onBegin({}));
        await act(async () => gesture.handlers.onFinalize({}, false));
        await act(async () => primaryButton(renderer).props.onPress());
        expect(focused).toEqual([{ card: "this-device", emphasis: null }]);
        expect(turnOff).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => renderer.unmount());
        haptic.mockRestore();
    }
});

test("live This Device orb: a tap (or a hold let go early) shows “Hold to turn off” above it and focuses the card", async () => {
    const focused: HomeOrbFocusTarget[] = [];
    const turnOff = jest.fn();
    const renderer = await mount(
        liveThisDevice(),
        (target) => focused.push(target),
        "targets",
        jest.fn(),
        turnOff,
    );
    try {
        const button = primaryButton(renderer);
        expect(button.props.accessibilityHint).toBe(
            translation.HOME_HOLD_TO_TURN_OFF_I18N.string,
        );
        const gesture = holdGesture(renderer);
        await act(async () => gesture.handlers.onBegin({}));
        // Let go early: RNGH fails the long press; the button gets its press.
        await act(async () => gesture.handlers.onFinalize({}, false));
        await act(async () => primaryButton(renderer).props.onPress());
        expect(hintShown(renderer)).toBe(true);
        expect(focused).toEqual([{ card: "this-device", emphasis: null }]);
        expect(turnOff).not.toHaveBeenCalled();
    } finally {
        await act(async () => renderer.unmount());
    }
});

test("hold is only on the live This Device orb: off it turns on, other orbs only focus", async () => {
    const turnOn = jest.fn();
    const turnOff = jest.fn();
    const off = await mount(
        resolveHomeOrbs({
            thisDevice: {
                live: false,
                publicConnected: 0,
                personalConnected: 0,
            },
            cloud: { live: true, publicConnected: 1, personalConnected: 1 },
        }),
        () => {},
        "targets",
        turnOn,
        turnOff,
    );
    try {
        expect(holdGesture(off).config.enabled).toBe(false);
        expect(
            off.root.findAll(
                (node) => node.props.testID === "orb-primary-hold-ring",
            ),
        ).toHaveLength(0);
        await act(async () => primaryButton(off).props.onPress());
        expect(turnOn).toHaveBeenCalledTimes(1);
        expect(hintShown(off)).toBe(false);
        // The Cloud and pool orbs carry no hold ring and no actions.
        for (const testID of ["home-orb-left", "home-orb-pool"]) {
            const button = off.root.findAll(
                (node) =>
                    node.props.testID === testID &&
                    typeof node.props.onPress === "function",
            )[0];
            expect(button.props.accessibilityActions).toBeUndefined();
            expect(
                off.root.findAll(
                    (node) => node.props.testID === `${testID}-hold-ring`,
                ),
            ).toHaveLength(0);
        }
        expect(turnOff).not.toHaveBeenCalled();
    } finally {
        await act(async () => off.unmount());
    }
    // Without an `onTurnOff` owner (e.g. no local station) there's no hold.
    const noOwner = await mount(liveThisDevice(), () => {}, "targets");
    try {
        expect(holdGesture(noOwner).config.enabled).toBe(false);
        expect(primaryButton(noOwner).props.accessibilityHint).toBeUndefined();
    } finally {
        await act(async () => noOwner.unmount());
    }
});

test("the hold ring sits just outside the live orb and starts at 12 o’clock", async () => {
    const renderer = await mount(
        liveThisDevice(),
        () => {},
        "targets",
        jest.fn(),
        jest.fn(),
    );
    try {
        const ring = renderer.root.findAll(
            (node) =>
                node.props.testID === "orb-primary-hold-ring" &&
                typeof node.type === "string",
        );
        expect(ring.length).toBeGreaterThan(0);
        expect(ring[0].props.pointerEvents).toBe("none");
        const progress = renderer.root.findAll(
            (node) => node.props.testID === "orb-primary-hold-progress",
        )[0];
        expect(progress.props.strokeDasharray).toMatch(/^[\d.]+ [\d.]+$/);
        expect(progress.props.transform).toMatch(/^rotate\(-90 /);
    } finally {
        await act(async () => renderer.unmount());
    }
});

describe.each(["ios", "android"] as const)("screen readers on %s", (os) => {
    const previous = Platform.OS;
    beforeEach(() =>
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: os,
        }),
    );
    afterEach(() =>
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: previous,
        }),
    );

    test("activate focuses the card; the named “Turn off” action turns off; no touch hold", async () => {
        const screenReader = jest
            .spyOn(AccessibilityInfo, "isScreenReaderEnabled")
            .mockResolvedValue(true);
        const focused: HomeOrbFocusTarget[] = [];
        const turnOff = jest.fn();
        const renderer = await mount(
            liveThisDevice(),
            (target) => focused.push(target),
            "targets",
            jest.fn(),
            turnOff,
        );
        try {
            const button = () => primaryButton(renderer);
            const turnOffAction = {
                name: "turnOff",
                label: translation.HOME_ORB_TURN_OFF_ACTION_I18N.string,
            };
            if (os === "android") {
                // TalkBack's double-tap and hold is the long-press action.
                expect(button().props.accessibilityHint).toBe(
                    translation.HOME_ORB_DOUBLE_TAP_AND_HOLD_TO_TURN_OFF_I18N
                        .string,
                );
                expect(button().props.accessibilityActions).toEqual([
                    { name: "activate" },
                    { name: "longpress" },
                    turnOffAction,
                ]);
            } else {
                // VoiceOver: the hint names the custom action.
                expect(button().props.accessibilityHint).toBe(
                    "To turn off, choose the “Turn off” action",
                );
                expect(button().props.accessibilityActions).toEqual([
                    { name: "activate" },
                    turnOffAction,
                ]);
            }
            expect(holdGesture(renderer).config.enabled).toBe(false);
            const act11y = (actionName: string) =>
                act(async () =>
                    button().props.onAccessibilityAction({
                        nativeEvent: { actionName },
                    }),
                );
            await act11y("activate");
            // A press the platform may add right after activate is ignored.
            await act(async () => button().props.onPress());
            expect(focused).toEqual([{ card: "this-device", emphasis: null }]);
            expect(hintShown(renderer)).toBe(false);
            await act11y("turnOff");
            expect(turnOff).toHaveBeenCalledTimes(1);
            await act11y("longpress");
            expect(turnOff).toHaveBeenCalledTimes(os === "android" ? 2 : 1);
        } finally {
            await act(async () => renderer.unmount());
            screenReader.mockRestore();
        }
    });
});

test("web keyboard: holding Enter on the live orb turns off; a quick press hints and focuses", async () => {
    jest.useFakeTimers();
    const os = Platform.OS;
    Object.defineProperty(Platform, "OS", { configurable: true, value: "web" });
    const listeners = new Map<string, (event: { key: string }) => void>();
    const documentMock = {
        addEventListener: (type: string, listener: never) =>
            listeners.set(type, listener),
        removeEventListener: (type: string) => listeners.delete(type),
    };
    const previousDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = documentMock;
    const focused: HomeOrbFocusTarget[] = [];
    const turnOff = jest.fn();
    const renderer = await mount(
        liveThisDevice(),
        (target) => focused.push(target),
        "targets",
        jest.fn(),
        turnOff,
    );
    try {
        const keyDown = (key: string) =>
            act(async () =>
                primaryButton(renderer).props.onKeyDown({
                    key,
                    preventDefault: () => {},
                }),
            );
        const keyUp = (key: string) =>
            act(async () => listeners.get("keyup")?.({ key }));
        await keyDown("Enter");
        await keyUp("Enter");
        expect(focused).toHaveLength(1);
        expect(hintShown(renderer)).toBe(true);
        expect(turnOff).not.toHaveBeenCalled();
        await act(async () => {
            jest.advanceTimersByTime(10);
        });
        await keyDown("Enter");
        await act(async () => {
            jest.advanceTimersByTime(STATION_HOLD_MS);
        });
        expect(turnOff).toHaveBeenCalledTimes(1);
        await keyUp("Enter");
        expect(focused).toHaveLength(1);
    } finally {
        await act(async () => renderer.unmount());
        (globalThis as { document?: unknown }).document = previousDocument;
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: os,
        });
        jest.useRealTimers();
    }
});

test("a live station waiting for its first peer ripples; Reduce Motion shows a still halo; the first peer stops it", async () => {
    const waiting = (publicConnected: number) =>
        resolveHomeOrbs({
            thisDevice: {
                live: true,
                publicConnected,
                personalConnected: 0,
                waiting: true,
            },
            cloud: null,
        });
    const ripple = (renderer: ReactTestRenderer) =>
        testIds(renderer, /-ripple$/);
    const idle = await mount(waiting(0), () => {}, "scene");
    expect(ripple(idle)).toEqual(["orb-primary-ripple"]);
    await act(async () => idle.unmount());
    const connected = await mount(waiting(1), () => {}, "scene");
    expect(ripple(connected)).toEqual([]);
    await act(async () => connected.unmount());

    const reduce = jest
        .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
        .mockResolvedValue(true);
    try {
        const still = await mount(waiting(0), () => {}, "scene");
        expect(ripple(still)).toEqual(["orb-primary-ripple"]);
        await act(async () => still.unmount());
    } finally {
        // Not mockRestore: the jest-expo mock would lose its promise.
        reduce.mockResolvedValue(false);
    }
});

test.each([
    ["press-in first", ["pressIn", "begin"]],
    ["gesture begin first", ["begin", "pressIn"]],
] as const)(
    "a completed hold whose release never reaches the button doesn't swallow the next tap to turn on (%s)",
    async (_order, order) => {
        const turnOn = jest.fn();
        const turnOff = jest.fn();
        const { renderer, update } = await mountTargets({
            orbs: liveThisDevice(),
            onTurnOn: turnOn,
            onTurnOff: turnOff,
        });
        try {
            const gesture = holdGesture(renderer);
            // The touch reaches the button and the hold gesture, in either
            // order.
            for (const step of order)
                await act(async () =>
                    step === "pressIn"
                        ? primaryButton(renderer).props.onPressIn()
                        : gesture.handlers.onBegin({}),
                );
            await act(async () => gesture.handlers.onStart({}));
            expect(turnOff).toHaveBeenCalledTimes(1);
            // Native: the long press cancelled the button's touch, so no
            // release press; the optimistic OFF render disables the gesture.
            await update({ orbs: offThisDevice() });
            await act(async () => gesture.handlers.onFinalize({}, true));
            expect(holdGesture(renderer).config.enabled).toBe(false);
            // A genuine tap on the off orb turns the station on, once.
            await act(async () => {
                primaryButton(renderer).props.onPressIn();
                primaryButton(renderer).props.onPress();
            });
            expect(turnOn).toHaveBeenCalledTimes(1);
        } finally {
            await act(async () => renderer.unmount());
        }
    },
);

test("the release of the very gesture whose hold turned the station off is no tap, even after the OFF render", async () => {
    const turnOn = jest.fn();
    const { renderer, update } = await mountTargets({
        orbs: liveThisDevice(),
        onTurnOn: turnOn,
        onTurnOff: jest.fn(),
    });
    try {
        const gesture = holdGesture(renderer);
        await act(async () => primaryButton(renderer).props.onPressIn());
        await act(async () => gesture.handlers.onBegin({}));
        await act(async () => gesture.handlers.onStart({}));
        await update({ orbs: offThisDevice() });
        // That gesture's release still reaching the button (as on web; no new
        // press-in): ignored, so the station stays off.
        await act(async () => primaryButton(renderer).props.onPress());
        expect(turnOn).not.toHaveBeenCalled();
    } finally {
        await act(async () => renderer.unmount());
    }
});

test("web: the release of a hold slid off the orb is no tap; clicks on it, and keyboard clicks, are", async () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, "OS", { configurable: true, value: "web" });
    const focused: HomeOrbFocusTarget[] = [];
    const { renderer } = await mountTargets({
        orbs: liveThisDevice(),
        onTurnOff: jest.fn(),
        onFocusStation: (target) => focused.push(target),
    });
    try {
        // The button's place on the page (the orb at 113,125, 176 across).
        for (const node of renderer.root.findAll(
            (candidate) => candidate.props.testID === "orb-primary",
        )) {
            const instance = node.instance as {
                measureInWindow?: unknown;
                getBoundingClientRect?: unknown;
            } | null;
            if (instance?.measureInWindow)
                instance.getBoundingClientRect = () => ({
                    left: 113,
                    top: 125,
                    right: 289,
                    bottom: 301,
                });
        }
        const click = (clientX: number, clientY: number, detail = 1) =>
            act(async () =>
                primaryButton(renderer).props.onPress({
                    nativeEvent: { detail, clientX, clientY },
                }),
            );
        // Held, slid off, released by the nav: the captured pointer's click.
        const gesture = holdGesture(renderer);
        await act(async () => gesture.handlers.onBegin({}));
        await act(async () => gesture.handlers.onFinalize({}, false));
        await click(200, 820);
        expect(focused).toEqual([]);
        expect(hintShown(renderer)).toBe(false);
        // A click on the orb, and a keyboard click (no position), are taps.
        await click(200, 210);
        await click(0, 0, 0);
        expect(focused).toHaveLength(2);
    } finally {
        await act(async () => renderer.unmount());
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: os,
        });
    }
});

/** The orb hold ring's opacity (shown while a hold is in progress). */
const ringOpacity = (renderer: ReactTestRenderer) =>
    getAnimatedStyle(
        renderer.root.findAll(
            (node) =>
                node.props.testID === "orb-primary-hold-ring" &&
                typeof node.type === "string",
        )[0] as never,
    ).opacity;

describe("holds and an inactive Home (blurred or backgrounded)", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test("a touch hold interrupted by inactivity never completes, even back in the foreground; a fresh hold does", async () => {
        const turnOff = jest.fn();
        const { renderer, update } = await mountTargets({
            orbs: liveThisDevice(),
            onTurnOff: turnOff,
        });
        try {
            const gesture = holdGesture(renderer);
            await act(async () => gesture.handlers.onBegin({}));
            // The ring starts filling.
            await act(async () => {
                jest.advanceTimersByTime(100);
            });
            expect(ringOpacity(renderer)).toBe(1);
            // Backgrounded mid-hold: the gesture is disabled, the ring resets.
            await update({ active: false });
            expect(holdGesture(renderer).config.enabled).toBe(false);
            expect(ringOpacity(renderer)).toBe(0);
            // Back before the second is up; the stale completion still fires.
            await update({ active: true });
            await act(async () => {
                jest.advanceTimersByTime(STATION_HOLD_MS);
            });
            await act(async () => gesture.handlers.onStart({}));
            expect(turnOff).not.toHaveBeenCalled();
            expect(ringOpacity(renderer)).toBe(0);
            // A fresh hold works.
            const again = holdGesture(renderer);
            await act(async () => again.handlers.onBegin({}));
            await act(async () => again.handlers.onStart({}));
            expect(turnOff).toHaveBeenCalledTimes(1);
        } finally {
            await act(async () => renderer.unmount());
        }
    });

    test("no touch hold starts while inactive", async () => {
        const turnOff = jest.fn();
        const { renderer } = await mountTargets({
            orbs: liveThisDevice(),
            onTurnOff: turnOff,
            active: false,
        });
        try {
            const gesture = holdGesture(renderer);
            expect(gesture.config.enabled).toBe(false);
            // Even if a begin and a completion slipped through.
            await act(async () => gesture.handlers.onBegin({}));
            await act(async () => {
                jest.advanceTimersByTime(100);
            });
            expect(ringOpacity(renderer)).toBe(0);
            await act(async () => gesture.handlers.onStart({}));
            expect(turnOff).not.toHaveBeenCalled();
        } finally {
            await act(async () => renderer.unmount());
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
        const keyDown = (renderer: ReactTestRenderer, key = "Enter") =>
            act(async () =>
                primaryButton(renderer).props.onKeyDown({
                    key,
                    preventDefault: () => {},
                }),
            );

        test("a key hold interrupted by inactivity never completes, even back in the foreground", async () => {
            const turnOff = jest.fn();
            const focused: HomeOrbFocusTarget[] = [];
            const { renderer, update } = await mountTargets({
                orbs: liveThisDevice(),
                onTurnOff: turnOff,
                onFocusStation: (target) => focused.push(target),
            });
            try {
                await keyDown(renderer);
                await act(async () => {
                    jest.advanceTimersByTime(100);
                });
                expect(ringOpacity(renderer)).toBe(1);
                await act(async () => {
                    jest.advanceTimersByTime(STATION_HOLD_MS / 2);
                });
                await update({ active: false });
                expect(ringOpacity(renderer)).toBe(0);
                await update({ active: true });
                await act(async () => {
                    jest.advanceTimersByTime(STATION_HOLD_MS);
                });
                expect(turnOff).not.toHaveBeenCalled();
                expect(ringOpacity(renderer)).toBe(0);
                // Its release neither hints nor focuses: the hold is gone.
                await act(async () =>
                    listeners.get("keyup")?.({ key: "Enter" }),
                );
                expect(focused).toEqual([]);
                expect(hintShown(renderer)).toBe(false);
                // A fresh key hold turns off.
                await act(async () => {
                    jest.advanceTimersByTime(10);
                });
                await keyDown(renderer);
                await act(async () => {
                    jest.advanceTimersByTime(STATION_HOLD_MS);
                });
                expect(turnOff).toHaveBeenCalledTimes(1);
            } finally {
                await act(async () => renderer.unmount());
            }
        });

        test("a key hold can't start while inactive", async () => {
            const turnOff = jest.fn();
            const { renderer } = await mountTargets({
                orbs: liveThisDevice(),
                onTurnOff: turnOff,
                active: false,
            });
            try {
                await keyDown(renderer);
                await keyDown(renderer, " ");
                await act(async () => {
                    jest.advanceTimersByTime(100);
                });
                expect(ringOpacity(renderer)).toBe(0);
                await act(async () => {
                    jest.advanceTimersByTime(STATION_HOLD_MS * 2);
                });
                expect(turnOff).not.toHaveBeenCalled();
            } finally {
                await act(async () => renderer.unmount());
            }
        });
    });
});
