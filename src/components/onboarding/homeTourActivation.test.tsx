import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { createRef } from "react";
import { Platform } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppAppearanceProvider } from "@/src/appearance/AppAppearance";
import {
    type GuidedFlowActivation,
    GuidedFlowPresenceProvider,
    HighlightTargetProvider,
    useHighlightTargetActivation,
} from "@/src/components/guidedFlow";
import { useGuidedFlowPresencePublisher } from "@/src/components/guidedFlow/presence";
import { useHighlightTargetRegistry } from "@/src/components/guidedFlow/targetRegistry";
import { HomeAnchoredHintProvider } from "@/src/components/home/HomeAnchoredHintProvider";
import { StationSwitch } from "@/src/components/home/StationSwitch";
import {
    ThisDeviceCard,
    type ThisDeviceSettingsControls,
} from "@/src/components/home/ThisDeviceCard";
import { resolveThisDeviceCapacity } from "@/src/components/home/homeStationModel";
import { HomeOrbs } from "@/src/components/home/orb/HomeOrbs";
import {
    type HomeOrbFocusTarget,
    resolveHomeOrbs,
} from "@/src/components/home/orb/homeOrbSemantics";
import { FloatingBottomNav } from "@/src/components/nav/FloatingBottomNav";
import { HOME_TOUR_TARGET_IDS } from "@/src/components/onboarding/homeTourTargets";
import i18nService from "@/src/i18n/i18n";
import { getDefaultInproxyParameters } from "@/src/inproxy/utils";

// Every Home tour target reports its use to the running flow: the flow
// decides whether that advanced or finished the tour. Here a stand-in flow
// records the reports and answers with `outcome`.
jest.mock("expo-blur", () => ({
    BlurView: "BlurView",
    BlurTargetView: "BlurTargetView",
}));

beforeAll(() => i18nService.initI18n());

let outcome: GuidedFlowActivation = "advanced";
let reports: string[] = [];
const mounted: ReactTestRenderer[] = [];
beforeEach(() => {
    outcome = "advanced";
    reports = [];
});
// Unmounted after each test, so no animation outlives it.
afterEach(async () => {
    for (const renderer of mounted.splice(0))
        await act(async () => renderer.unmount());
});

function StandInFlow({
    interactiveTargetId,
}: {
    readonly interactiveTargetId?: string;
}) {
    const { setActivationHandler } = useHighlightTargetRegistry();
    const publish = useGuidedFlowPresencePublisher();
    setActivationHandler((id) => {
        reports.push(id);
        return outcome;
    });
    React.useEffect(() => {
        if (interactiveTargetId)
            publish("tour", {
                active: true,
                targetId: interactiveTargetId,
                interactive: true,
            });
    }, [interactiveTargetId, publish]);
    return null;
}

const storage = { getItem: async () => "current", setItem: async () => {} };

async function mount(
    element: React.ReactElement,
    interactiveTargetId?: string,
): Promise<ReactTestRenderer> {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={new QueryClient()}>
                <AppAppearanceProvider storage={storage}>
                    <HighlightTargetProvider>
                        <GuidedFlowPresenceProvider>
                            <StandInFlow
                                interactiveTargetId={interactiveTargetId}
                            />
                            {element}
                        </GuidedFlowPresenceProvider>
                    </HighlightTargetProvider>
                </AppAppearanceProvider>
            </QueryClientProvider>,
        );
    });
    mounted.push(renderer!);
    return renderer!;
}

const pressable = (renderer: ReactTestRenderer, testID: string) => {
    const node = renderer.root.findAll(
        (candidate) =>
            candidate.props.testID === testID &&
            typeof candidate.props.onPress === "function",
    )[0];
    if (!node) throw new Error(`No pressable ${testID}`);
    return node;
};

test("a control outside any flow reports nothing", () => {
    let activate: (() => GuidedFlowActivation) | undefined;
    function Probe() {
        activate = useHighlightTargetActivation(HOME_TOUR_TARGET_IDS.orb);
        return null;
    }
    act(() => {
        mounted.push(create(<Probe />));
    });
    expect(activate?.()).toBe("ignored");
});

describe("the LIVE/OFF switch", () => {
    test("turning on is a use of the spotlit switch", async () => {
        const onValueChange = jest.fn();
        const renderer = await mount(
            <StationSwitch value={false} onValueChange={onValueChange} />,
        );
        await act(async () =>
            pressable(renderer, "home-station-switch").props.onPress(),
        );
        expect(onValueChange).toHaveBeenCalledWith(true);
        expect(reports).toEqual([HOME_TOUR_TARGET_IDS.stationSwitch]);
    });

    test("a tap while LIVE only hints: not a use", async () => {
        const onValueChange = jest.fn();
        const renderer = await mount(
            <StationSwitch value onValueChange={onValueChange} />,
        );
        await act(async () =>
            pressable(renderer, "home-station-switch").props.onPress(),
        );
        expect(onValueChange).not.toHaveBeenCalled();
        expect(reports).toEqual([]);
    });

    test("a completed hold that turns it off is a use", async () => {
        jest.useFakeTimers();
        try {
            const onValueChange = jest.fn();
            const renderer = await mount(
                <StationSwitch value onValueChange={onValueChange} />,
            );
            const control = pressable(renderer, "home-station-switch");
            await act(async () => control.props.onPressIn());
            await act(async () => {
                jest.advanceTimersByTime(1500);
            });
            expect(onValueChange).toHaveBeenCalledWith(false);
            expect(reports).toEqual([HOME_TOUR_TARGET_IDS.stationSwitch]);
        } finally {
            jest.useRealTimers();
        }
    });
});

describe("the main orb", () => {
    test("off, a tap turns the station on and is a use", async () => {
        const onTurnOn = jest.fn();
        const renderer = await mount(
            <HomeOrbs
                orbs={resolveHomeOrbs({
                    thisDevice: {
                        live: false,
                        publicConnected: 0,
                        personalConnected: 0,
                    },
                    cloud: null,
                })}
                width={360}
                frozen
                onFocusStation={() => {}}
                onTurnOn={onTurnOn}
            />,
        );
        await act(async () =>
            pressable(renderer, "orb-primary").props.onPress(),
        );
        expect(onTurnOn).toHaveBeenCalledTimes(1);
        expect(reports).toEqual([HOME_TOUR_TARGET_IDS.orb]);
    });

    test("live, a tap focuses its card and is a use; other orbs are not the target", async () => {
        const focused: string[] = [];
        const renderer = await mount(
            <HomeOrbs
                orbs={resolveHomeOrbs({
                    thisDevice: {
                        live: true,
                        publicConnected: 1,
                        personalConnected: 1,
                    },
                    cloud: {
                        live: true,
                        publicConnected: 1,
                        personalConnected: 1,
                    },
                })}
                width={360}
                frozen
                onFocusStation={(target) => focused.push(target.card)}
            />,
        );
        await act(async () =>
            pressable(renderer, "orb-primary").props.onPress(),
        );
        expect(focused).toEqual(["this-device"]);
        expect(reports).toEqual([HOME_TOUR_TARGET_IDS.orb]);
        await act(async () =>
            pressable(renderer, "home-orb-left").props.onPress(),
        );
        expect(focused).toEqual(["this-device", "cloud"]);
        expect(reports).toEqual([HOME_TOUR_TARGET_IDS.orb]);
    });
});

describe("This Device's card", () => {
    const baseline = (() => {
        const { privateKey: _key, ...values } = {
            ...getDefaultInproxyParameters(),
            maxClients: 2,
            maxPersonalClients: 5,
        };
        return values;
    })();
    const card = (props: {
        onToggle: () => void;
        onTurnOn?: () => void;
        controls?: ThisDeviceSettingsControls;
        settingsOpen?: boolean;
        onSettingsOpenChange?: (open: boolean) => void;
    }) => (
        <ThisDeviceCard
            expanded
            onToggle={props.onToggle}
            onTurnOn={props.onTurnOn}
            settingsOpen={props.settingsOpen}
            onSettingsOpenChange={props.onSettingsOpenChange}
            capacity={resolveThisDeviceCapacity({
                running: false,
                publicConnected: 0,
                personalConnected: 0,
                configured: baseline,
            })}
            metricsPending={false}
            controls={props.controls ?? null}
            quietHours={null}
            onOpenQuietHours={() => {}}
            notice={null}
            scrollRef={createRef()}
        />
    );

    test("opening or closing the card is a use", async () => {
        const onToggle = jest.fn();
        const renderer = await mount(card({ onToggle }));
        await act(async () =>
            pressable(renderer, "home-card-this-device-toggle").props.onPress(),
        );
        expect(onToggle).toHaveBeenCalledTimes(1);
        expect(reports).toEqual([HOME_TOUR_TARGET_IDS.thisDevice]);
    });

    test("“Tap to turn on” in the header is a use", async () => {
        const onToggle = jest.fn();
        const onTurnOn = jest.fn();
        const renderer = await mount(card({ onToggle, onTurnOn }));
        await act(async () =>
            pressable(renderer, "home-this-device-turn-on").props.onPress(),
        );
        expect(onTurnOn).toHaveBeenCalledTimes(1);
        expect(onToggle).not.toHaveBeenCalled();
        expect(reports).toEqual([HOME_TOUR_TARGET_IDS.thisDevice]);
    });

    test("opening Station settings is a use, and only the card reports", async () => {
        const onToggle = jest.fn();
        const onSettingsOpenChange = jest.fn();
        const renderer = await mount(
            card({
                onToggle,
                controls: {
                    baseline,
                    desired: baseline,
                    personalMin: 0,
                    disabled: false,
                    dimmed: false,
                    onStage: () => {},
                    onRelease: () => {},
                },
                settingsOpen: false,
                onSettingsOpenChange,
            }),
        );
        await act(async () =>
            pressable(renderer, "home-station-settings-toggle").props.onPress(),
        );
        expect(onSettingsOpenChange).toHaveBeenCalledWith(true);
        expect(onToggle).not.toHaveBeenCalled();
        expect(reports).toEqual([HOME_TOUR_TARGET_IDS.thisDevice]);
    });

    test("the spotlight target is the whole card, measured again as its size changes", async () => {
        const renderer = await mount(card({ onToggle: () => {} }));
        const root = renderer.root.find(
            (node) =>
                node.props.testID === "home-card-this-device" &&
                typeof node.type !== "string",
        );
        // The card's own view: no anchor inside it that could cover a part.
        expect(typeof root.props.onLayout).toBe("function");
        expect(root.props.collapsable).toBe(false);
        expect(
            renderer.root.findAll(
                (node) =>
                    node.props.testID === "home-card-this-device-header-target",
            ),
        ).toHaveLength(0);
    });
});

describe("the bottom nav", () => {
    const nav = (onSelectTab: jest.Mock, onOpenRyve: jest.Mock) => (
        <FloatingBottomNav
            activeTab="home"
            onSelectTab={onSelectTab}
            onOpenRyve={onOpenRyve}
        />
    );
    const navView = (renderer: ReactTestRenderer) =>
        renderer.root.find(
            (node) =>
                node.props.testID === "floating-bottom-nav" &&
                node.props.pointerEvents !== undefined,
        );

    test("on the tour's last step a tab finishes the tour and opens", async () => {
        outcome = "finished";
        const onSelectTab = jest.fn();
        const onOpenRyve = jest.fn();
        const renderer = await mount(
            nav(onSelectTab, onOpenRyve),
            HOME_TOUR_TARGET_IDS.nav,
        );
        // Usable while it is the spotlit, interactive target; still hidden
        // from assistive technology.
        expect(navView(renderer).props.pointerEvents).toBe("auto");
        expect(navView(renderer).props.accessibilityElementsHidden).toBe(true);
        await act(async () =>
            pressable(renderer, "nav-settings").props.onPress(),
        );
        expect(reports).toEqual([HOME_TOUR_TARGET_IDS.nav]);
        expect(onSelectTab).toHaveBeenCalledWith("settings");
        await act(async () => pressable(renderer, "nav-ryve").props.onPress());
        expect(onOpenRyve).toHaveBeenCalledTimes(1);
    });

    test("on an earlier step a tab only moves the tour on: the user stays", async () => {
        outcome = "advanced";
        const onSelectTab = jest.fn();
        const onOpenRyve = jest.fn();
        const renderer = await mount(
            nav(onSelectTab, onOpenRyve),
            HOME_TOUR_TARGET_IDS.nav,
        );
        await act(async () =>
            pressable(renderer, "nav-dashboard").props.onPress(),
        );
        await act(async () => pressable(renderer, "nav-ryve").props.onPress());
        expect(reports).toEqual([
            HOME_TOUR_TARGET_IDS.nav,
            HOME_TOUR_TARGET_IDS.nav,
        ]);
        expect(onSelectTab).not.toHaveBeenCalled();
        expect(onOpenRyve).not.toHaveBeenCalled();
    });

    test("while a tour shows, an ignored activation opens nothing", async () => {
        outcome = "ignored";
        const onSelectTab = jest.fn();
        const onOpenRyve = jest.fn();
        const renderer = await mount(
            nav(onSelectTab, onOpenRyve),
            HOME_TOUR_TARGET_IDS.nav,
        );
        await act(async () =>
            pressable(renderer, "nav-settings").props.onPress(),
        );
        await act(async () => pressable(renderer, "nav-ryve").props.onPress());
        expect(onSelectTab).not.toHaveBeenCalled();
        expect(onOpenRyve).not.toHaveBeenCalled();
    });

    test("outside its step the nav blocks itself during a tour, and works without one", async () => {
        outcome = "ignored";
        const onSelectTab = jest.fn();
        const blocked = await mount(
            nav(onSelectTab, jest.fn()),
            HOME_TOUR_TARGET_IDS.orb,
        );
        expect(navView(blocked).props.pointerEvents).toBe("none");
        const free = await mount(nav(onSelectTab, jest.fn()));
        expect(navView(free).props.pointerEvents).toBe("auto");
        await act(async () => pressable(free, "nav-settings").props.onPress());
        expect(onSelectTab).toHaveBeenCalledWith("settings");
    });
});

/**
 * A tour that shows (or not) on the stand-in flow's presence, over Home's
 * anchored hints: `setTour` starts it on a target or ends it.
 */
async function mountOverHome(
    element: React.ReactElement,
    initialTour: string | null,
) {
    let setTourTarget: ((id: string | null) => void) | undefined;
    function Tour() {
        const [target, setTarget] = React.useState(initialTour);
        setTourTarget = setTarget;
        const publish = useGuidedFlowPresencePublisher();
        React.useEffect(() => {
            publish(
                "tour",
                target
                    ? { active: true, targetId: target, interactive: true }
                    : { active: false, targetId: null },
            );
        }, [publish, target]);
        return null;
    }
    const client = new QueryClient();
    const view = (next: React.ReactElement) => (
        <QueryClientProvider client={client}>
            <AppAppearanceProvider storage={storage}>
                <HighlightTargetProvider>
                    <GuidedFlowPresenceProvider>
                        <StandInFlow />
                        <Tour />
                        <HomeAnchoredHintProvider>
                            {next}
                        </HomeAnchoredHintProvider>
                    </GuidedFlowPresenceProvider>
                </HighlightTargetProvider>
            </AppAppearanceProvider>
        </QueryClientProvider>
    );
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(view(element));
    });
    mounted.push(renderer!);
    return {
        renderer: renderer!,
        update: (next: React.ReactElement) =>
            act(async () => renderer!.update(view(next))),
        setTour: (id: string | null) => act(async () => setTourTarget?.(id)),
    };
}

/** A hint bubble with this testID is up (shown, or still measuring). */
const hintUp = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) => node.props.testID === testID && typeof node.type === "string",
    ).length > 0;

const SWITCH_HINT = "home-station-switch-hint";
const ORB_HINT = "orb-primary-hint";

const thisDeviceOrbs = (live: boolean) =>
    resolveHomeOrbs({
        thisDevice: {
            live,
            publicConnected: live ? 1 : 0,
            personalConnected: 0,
        },
        cloud: null,
    });

/** The main orb's hold gesture (an RNGH long press around its button). */
function orbHold(renderer: ReactTestRenderer) {
    const detector = renderer.root
        .findAllByType(GestureDetector)
        .find((node) =>
            node.findAll((child) => child.props.testID === "orb-primary"),
        );
    if (!detector) throw new Error("no hold gesture on the main orb");
    return detector.props.gesture;
}

describe("hold hints during the tour", () => {
    test("a tap on the LIVE switch shows no hint and is not a use; without a tour it hints", async () => {
        const onValueChange = jest.fn();
        const during = await mountOverHome(
            <StationSwitch value onValueChange={onValueChange} />,
            HOME_TOUR_TARGET_IDS.stationSwitch,
        );
        await act(async () =>
            pressable(during.renderer, "home-station-switch").props.onPress(),
        );
        expect(hintUp(during.renderer, SWITCH_HINT)).toBe(false);
        expect(onValueChange).not.toHaveBeenCalled();
        expect(reports).toEqual([]);

        const after = await mountOverHome(
            <StationSwitch value onValueChange={onValueChange} />,
            null,
        );
        await act(async () =>
            pressable(after.renderer, "home-station-switch").props.onPress(),
        );
        expect(hintUp(after.renderer, SWITCH_HINT)).toBe(true);
        expect(reports).toEqual([]);
    });

    test("a tap on the live orb shows no hint, focuses its card and is one use", async () => {
        const focused: HomeOrbFocusTarget[] = [];
        const { renderer } = await mountOverHome(
            <HomeOrbs
                orbs={thisDeviceOrbs(true)}
                width={360}
                frozen
                layer="targets"
                onFocusStation={(target) => focused.push(target)}
                onTurnOff={jest.fn()}
            />,
            HOME_TOUR_TARGET_IDS.orb,
        );
        await act(async () =>
            pressable(renderer, "orb-primary").props.onPress(),
        );
        expect(hintUp(renderer, ORB_HINT)).toBe(false);
        expect(focused).toEqual([{ card: "this-device", emphasis: null }]);
        expect(reports).toEqual([HOME_TOUR_TARGET_IDS.orb]);
    });

    test("a hint already up (or still measuring) when the tour starts is dropped, and doesn't come back after it", async () => {
        const { renderer, setTour } = await mountOverHome(
            <>
                <StationSwitch value onValueChange={jest.fn()} />
                <HomeOrbs
                    orbs={thisDeviceOrbs(true)}
                    width={360}
                    frozen
                    layer="targets"
                    onFocusStation={() => {}}
                    onTurnOff={jest.fn()}
                />
            </>,
            null,
        );
        await act(async () =>
            pressable(renderer, "home-station-switch").props.onPress(),
        );
        expect(hintUp(renderer, SWITCH_HINT)).toBe(true);
        await setTour(HOME_TOUR_TARGET_IDS.orb);
        expect(hintUp(renderer, SWITCH_HINT)).toBe(false);
        await setTour(null);
        expect(hintUp(renderer, SWITCH_HINT)).toBe(false);

        await act(async () =>
            pressable(renderer, "orb-primary").props.onPress(),
        );
        expect(hintUp(renderer, ORB_HINT)).toBe(true);
        await setTour(HOME_TOUR_TARGET_IDS.stationSwitch);
        expect(hintUp(renderer, ORB_HINT)).toBe(false);
        await setTour(null);
        expect(hintUp(renderer, ORB_HINT)).toBe(false);
    });
});

describe("the orb's hold to turn off during the tour", () => {
    const orbs = (props: {
        live: boolean;
        onTurnOff: () => void;
        onFocusStation?: (target: HomeOrbFocusTarget) => void;
        active?: boolean;
    }) => (
        <HomeOrbs
            orbs={thisDeviceOrbs(props.live)}
            width={360}
            frozen
            layer="targets"
            active={props.active ?? true}
            onFocusStation={props.onFocusStation ?? (() => {})}
            onTurnOn={jest.fn()}
            onTurnOff={props.onTurnOff}
        />
    );

    test("a completed hold is exactly one use; its release reports nothing more", async () => {
        const onTurnOff = jest.fn();
        const focused: HomeOrbFocusTarget[] = [];
        const { renderer, update } = await mountOverHome(
            orbs({
                live: true,
                onTurnOff,
                onFocusStation: (target) => focused.push(target),
            }),
            HOME_TOUR_TARGET_IDS.orb,
        );
        const gesture = orbHold(renderer);
        await act(async () =>
            pressable(renderer, "orb-primary").props.onPressIn(),
        );
        await act(async () => gesture.handlers.onBegin({}));
        expect(reports).toEqual([]);
        await act(async () => gesture.handlers.onStart({}));
        expect(onTurnOff).toHaveBeenCalledTimes(1);
        expect(reports).toEqual([HOME_TOUR_TARGET_IDS.orb]);
        // The station goes off; the gesture ends, and its release still
        // reaches the button (as on web).
        await update(orbs({ live: false, onTurnOff }));
        await act(async () => gesture.handlers.onFinalize({}, true));
        await act(async () =>
            pressable(renderer, "orb-primary").props.onPress(),
        );
        expect(reports).toEqual([HOME_TOUR_TARGET_IDS.orb]);
        expect(focused).toEqual([]);
        expect(hintUp(renderer, ORB_HINT)).toBe(false);
    });

    test("an interrupted hold reports nothing", async () => {
        const onTurnOff = jest.fn();
        const { renderer, update } = await mountOverHome(
            orbs({ live: true, onTurnOff }),
            HOME_TOUR_TARGET_IDS.orb,
        );
        // Cancelled (the finger slid off): the long press fails, no press.
        const gesture = orbHold(renderer);
        await act(async () => gesture.handlers.onBegin({}));
        await act(async () => gesture.handlers.onFinalize({}, false));
        // Interrupted by Home going inactive: its late completion is stale.
        await act(async () => orbHold(renderer).handlers.onBegin({}));
        await update(orbs({ live: true, onTurnOff, active: false }));
        await update(orbs({ live: true, onTurnOff }));
        await act(async () => gesture.handlers.onStart({}));
        await act(async () => gesture.handlers.onFinalize({}, true));
        expect(onTurnOff).not.toHaveBeenCalled();
        expect(reports).toEqual([]);
    });

    test("web: a hold slid off the orb reports nothing, though its release clicks the orb", async () => {
        const os = Platform.OS;
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "web",
        });
        try {
            const onTurnOff = jest.fn();
            const focused: HomeOrbFocusTarget[] = [];
            const { renderer } = await mountOverHome(
                orbs({
                    live: true,
                    onTurnOff,
                    onFocusStation: (target) => focused.push(target),
                }),
                HOME_TOUR_TARGET_IDS.orb,
            );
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
            const gesture = orbHold(renderer);
            await act(async () => gesture.handlers.onBegin({}));
            await act(async () => gesture.handlers.onFinalize({}, false));
            await act(async () =>
                pressable(renderer, "orb-primary").props.onPress({
                    nativeEvent: { detail: 1, clientX: 200, clientY: 820 },
                }),
            );
            expect(onTurnOff).not.toHaveBeenCalled();
            expect(focused).toEqual([]);
            expect(reports).toEqual([]);
        } finally {
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: os,
            });
        }
    });
});

describe("only the user's actions are uses", () => {
    test("the switch following the station on and off reports nothing", async () => {
        const switchOf = (value: boolean) => (
            <StationSwitch value={value} onValueChange={jest.fn()} />
        );
        const { update } = await mountOverHome(
            switchOf(false),
            HOME_TOUR_TARGET_IDS.stationSwitch,
        );
        await update(switchOf(true));
        await update(switchOf(false));
        await update(switchOf(true));
        expect(reports).toEqual([]);
    });

    test("the orb following the station, mid-hold too, reports nothing", async () => {
        const orbOf = (live: boolean) => (
            <HomeOrbs
                orbs={thisDeviceOrbs(live)}
                width={360}
                frozen
                layer="targets"
                onFocusStation={() => {}}
                onTurnOn={jest.fn()}
                onTurnOff={jest.fn()}
            />
        );
        const { renderer, update } = await mountOverHome(
            orbOf(false),
            HOME_TOUR_TARGET_IDS.orb,
        );
        await update(orbOf(true));
        // The station stops elsewhere during a hold.
        const gesture = orbHold(renderer);
        await act(async () => gesture.handlers.onBegin({}));
        await update(orbOf(false));
        await act(async () => gesture.handlers.onStart({}));
        await update(orbOf(true));
        expect(reports).toEqual([]);
    });

    test("This Device opening, closing or turning on from elsewhere reports nothing", async () => {
        const baseline = (() => {
            const { privateKey: _key, ...values } = {
                ...getDefaultInproxyParameters(),
                maxClients: 2,
                maxPersonalClients: 5,
            };
            return values;
        })();
        const card = (expanded: boolean, running: boolean) => (
            <ThisDeviceCard
                expanded={expanded}
                onToggle={jest.fn()}
                onTurnOn={running ? undefined : jest.fn()}
                capacity={resolveThisDeviceCapacity({
                    running,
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
            />
        );
        const { update } = await mountOverHome(
            card(false, false),
            HOME_TOUR_TARGET_IDS.thisDevice,
        );
        await update(card(true, false));
        await update(card(true, true));
        await update(card(false, true));
        expect(reports).toEqual([]);
    });

    test("the nav following the route reports nothing", async () => {
        const navOn = (activeTab: "home" | "settings") => (
            <FloatingBottomNav
                activeTab={activeTab}
                onSelectTab={jest.fn()}
                onOpenRyve={jest.fn()}
            />
        );
        const { update } = await mountOverHome(
            navOn("home"),
            HOME_TOUR_TARGET_IDS.nav,
        );
        await update(navOn("settings"));
        await update(navOn("home"));
        expect(reports).toEqual([]);
    });
});
