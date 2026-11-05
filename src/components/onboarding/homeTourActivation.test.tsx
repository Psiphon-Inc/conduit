import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRef } from "react";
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
import { StationSwitch } from "@/src/components/home/StationSwitch";
import { ThisDeviceCard } from "@/src/components/home/ThisDeviceCard";
import { resolveThisDeviceCapacity } from "@/src/components/home/homeStationModel";
import { HomeOrbs } from "@/src/components/home/orb/HomeOrbs";
import { resolveHomeOrbs } from "@/src/components/home/orb/homeOrbSemantics";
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
    if (interactiveTargetId)
        publish("tour", {
            active: true,
            targetId: interactiveTargetId,
            interactive: true,
        });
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

describe("This Device's header", () => {
    const baseline = (() => {
        const { privateKey: _key, ...values } = {
            ...getDefaultInproxyParameters(),
            maxClients: 2,
            maxPersonalClients: 5,
        };
        return values;
    })();
    const card = (props: { onToggle: () => void; onTurnOn?: () => void }) => (
        <ThisDeviceCard
            expanded
            onToggle={props.onToggle}
            onTurnOn={props.onTurnOn}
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

    test("the spotlight anchor spans the header only and takes no touches", async () => {
        const renderer = await mount(card({ onToggle: () => {} }));
        const anchor = renderer.root.find(
            (node) =>
                node.props.testID === "home-card-this-device-header-target" &&
                typeof node.type !== "string",
        );
        expect(anchor.props.pointerEvents).toBe("none");
        const header = renderer.root.find(
            (node) =>
                node.props.testID === "home-card-this-device-toggle" &&
                typeof node.props.onLayout === "function",
        );
        await act(async () =>
            header.props.onLayout({
                nativeEvent: { layout: { x: 0, y: 6, width: 300, height: 56 } },
            }),
        );
        expect(
            renderer.root.find(
                (node) =>
                    node.props.testID ===
                        "home-card-this-device-header-target" &&
                    typeof node.type !== "string",
            ).props.style,
        ).toMatchObject({ top: 0, left: 0, right: 0, height: 62 });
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
