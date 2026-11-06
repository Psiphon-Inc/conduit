import AsyncStorage from "@react-native-async-storage/async-storage";
import React from "react";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { ModalProvider } from "@/src/components/ModalStore";
import {
    GuidedFlowPresenceProvider,
    HighlightTargetProvider,
    type TargetRectangle,
} from "@/src/components/guidedFlow";
import { useHighlightTargetRegistry } from "@/src/components/guidedFlow/targetRegistry";
import { ThisDeviceCard } from "@/src/components/home/ThisDeviceCard";
import { resolveThisDeviceCapacity } from "@/src/components/home/homeStationModel";
import { useHomeCards } from "@/src/components/home/useHomeCards";
import { HomeTour } from "@/src/components/onboarding/HomeTour";
import {
    consumeHomeTourReplay,
    requestHomeTourReplay,
} from "@/src/components/onboarding/homeTourReplay";
import { HOME_TOUR_TARGET_IDS } from "@/src/components/onboarding/homeTourTargets";
import { HOME_TOUR_COMPLETION_KEY } from "@/src/components/onboarding/onboardingState";
import i18nService from "@/src/i18n/i18n";
import { getDefaultInproxyParameters } from "@/src/inproxy/utils";
import {
    NavigationScrollProvider,
    useNavigationMemory,
} from "@/src/layout/NavigationScroll";

jest.mock("expo-router", () => ({
    usePathname: () => "/",
}));
jest.mock("react-native-safe-area-context", () => ({
    useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 0, left: 0 }),
}));

beforeAll(() => i18nService.initI18n());
beforeEach(async () => {
    consumeHomeTourReplay();
    await AsyncStorage.clear();
});

const layout = (y: number, height: number) =>
    ({ nativeEvent: { layout: { x: 0, y, width: 300, height } } }) as never;

type HomeCards = ReturnType<typeof useHomeCards>;

test("resetForTour: first card open, Station settings closed, focus dropped, at the top with the remembered offset forgotten", async () => {
    jest.useFakeTimers();
    const scrollTo = jest.fn();
    let home: HomeCards | undefined;
    let memory = null as ReturnType<typeof useNavigationMemory>;
    function Probe() {
        const scrollRef = React.useRef({ scrollTo });
        home = useHomeCards({
            ids: ["this-device", "cloud"],
            scrollRef,
            obscuredBottom: 0,
        });
        memory = useNavigationMemory();
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = create(
                <NavigationScrollProvider>
                    <Probe />
                </NavigationScrollProvider>,
            );
        });
        expect(home?.cards.openId).toBe("this-device");
        expect(home?.stationSettingsOpen).toBe(false);

        // Left as a user may leave Home: Station settings open, then the
        // Cloud card focused from its orb (scroll pending), scrolled down.
        await act(async () => home?.setStationSettingsOpen(true));
        home?.focus.onScrollViewLayout(layout(0, 600));
        home?.focus.onCardLayout("cloud")(layout(900, 300));
        await act(async () =>
            home?.focus.focus({ card: "cloud", emphasis: "personal" }),
        );
        memory?.offsets.set("/", 420);
        expect(home?.cards.openId).toBe("cloud");
        expect(home?.focus.emphasisFor("cloud")).toBe("personal");

        await act(async () => home?.resetForTour());
        expect(home?.cards.openId).toBe("this-device");
        expect(home?.stationSettingsOpen).toBe(false);
        expect(home?.focus.emphasisFor("cloud")).toBeNull();
        expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
        expect(memory?.offsets.get("/")).toBe(0);

        // The cancelled focus never scrolls the Cloud card back into view.
        scrollTo.mockClear();
        await act(async () => {
            jest.advanceTimersByTime(5000);
        });
        expect(scrollTo).not.toHaveBeenCalled();
    } finally {
        await act(async () => renderer?.unmount());
        jest.useRealTimers();
    }
});

test("resetForTour opens the first card where it is the only one (no local station)", async () => {
    let home: HomeCards | undefined;
    function Probe() {
        const scrollRef = React.useRef({ scrollTo: jest.fn() });
        home = useHomeCards({ ids: ["cloud"], scrollRef, obscuredBottom: 0 });
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(<Probe />);
    });
    await act(async () => home?.cards.toggle("cloud"));
    expect(home?.cards.openId).toBeNull();
    await act(async () => home?.resetForTour());
    expect(home?.cards.openId).toBe("cloud");
    await act(async () => renderer?.unmount());
});

test("Station settings start closed each time This Device opens again", async () => {
    let home: HomeCards | undefined;
    function Probe() {
        const scrollRef = React.useRef({ scrollTo: jest.fn() });
        home = useHomeCards({
            ids: ["this-device", "cloud"],
            scrollRef,
            obscuredBottom: 0,
        });
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(<Probe />);
    });
    await act(async () => home?.setStationSettingsOpen(true));
    // Collapsing leaves them as they are (nothing moves inside the card).
    await act(async () => home?.cards.toggle("this-device"));
    expect(home?.cards.openId).toBeNull();
    expect(home?.stationSettingsOpen).toBe(true);
    await act(async () => home?.cards.toggle("this-device"));
    expect(home?.cards.openId).toBe("this-device");
    expect(home?.stationSettingsOpen).toBe(false);

    // Also when This Device closes because another card opened.
    await act(async () => home?.setStationSettingsOpen(true));
    await act(async () => home?.cards.open("cloud"));
    await act(async () => home?.cards.open("this-device"));
    expect(home?.stationSettingsOpen).toBe(false);
    await act(async () => renderer?.unmount());
});

test("lab fixtures may start with Station settings open on an open This Device", async () => {
    let home: HomeCards | undefined;
    function Probe() {
        const scrollRef = React.useRef({ scrollTo: jest.fn() });
        home = useHomeCards({
            ids: ["this-device"],
            scrollRef,
            obscuredBottom: 0,
            initialStationSettingsOpen: true,
        });
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(<Probe />);
    });
    expect(home?.stationSettingsOpen).toBe(true);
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

/**
 * Home's tour wiring, without its station owners: the This Device card on
 * `useHomeCards`, and the real `HomeTour` and `GuidedFlow` with
 * `onWillStart={resetForTour}`.
 */
function TourHome({
    scrollTo,
    onHome,
}: {
    readonly scrollTo: jest.Mock;
    readonly onHome: (home: HomeCards) => void;
}) {
    const scrollRef = React.useRef({ scrollTo });
    const home = useHomeCards({
        ids: ["this-device"],
        scrollRef,
        obscuredBottom: 0,
    });
    onHome(home);
    return (
        <>
            <ThisDeviceCard
                expanded={home.cards.openId === "this-device"}
                onToggle={() => home.cards.toggle("this-device")}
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
                scrollRef={scrollRef}
                settingsOpen={home.stationSettingsOpen}
                onSettingsOpenChange={home.setStationSettingsOpen}
            />
            <HomeTour
                enabled
                includeLocalStation
                onWillStart={home.resetForTour}
            />
        </>
    );
}

test("a Home tour replay starts from the first-launch layout, whatever was left open on Home", async () => {
    // Tour already completed: only a replay starts it.
    await AsyncStorage.setItem(HOME_TOUR_COMPLETION_KEY, "complete");
    const scrollTo = jest.fn();
    let home: HomeCards | undefined;
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <ModalProvider>
                <HighlightTargetProvider>
                    <GuidedFlowPresenceProvider>
                        <TourHome
                            scrollTo={scrollTo}
                            onHome={(value) => {
                                home = value;
                            }}
                        />
                    </GuidedFlowPresenceProvider>
                </HighlightTargetProvider>
            </ModalProvider>,
        );
    });
    const settingsToggle = () =>
        renderer!.root.findAll(
            (node) =>
                node.props.testID === "home-station-settings-toggle" &&
                typeof node.props.onPress === "function",
        )[0];
    // The user opens Station settings and leaves Home (to Settings).
    await act(async () => settingsToggle().props.onPress());
    expect(home?.stationSettingsOpen).toBe(true);
    expect(settingsToggle().props.accessibilityState).toMatchObject({
        expanded: true,
    });
    expect(scrollTo).not.toHaveBeenCalled();

    // Settings › Support › Home tour, then Home is focused again.
    await act(async () => requestHomeTourReplay());
    expect(home?.cards.openId).toBe("this-device");
    expect(home?.stationSettingsOpen).toBe(false);
    expect(settingsToggle().props.accessibilityState).toMatchObject({
        expanded: false,
    });
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
    await act(async () => renderer?.unmount());
});

test("after a reset from an open Station settings and a restored scroll offset, the tour measures the first-launch layout", async () => {
    await AsyncStorage.setItem(HOME_TOUR_COMPLETION_KEY, "complete");
    // A stand-in for native layout: the This Device card sits 500px down the
    // feed; the tour spotlights the whole card (272px open, Station settings
    // closed).
    let scrollY = 0;
    const scrollTo = jest.fn(({ y }: { y: number }) => {
        scrollY = y;
    });
    let home: HomeCards | undefined;
    let memory = null as ReturnType<typeof useNavigationMemory>;
    let measured: TargetRectangle | undefined;
    function Probe() {
        memory = useNavigationMemory();
        measured = useHighlightTargetRegistry().targets.get(
            HOME_TOUR_TARGET_IDS.thisDevice,
        )?.rectangle;
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <NavigationScrollProvider>
                <ModalProvider>
                    <HighlightTargetProvider>
                        <GuidedFlowPresenceProvider>
                            <TourHome
                                scrollTo={scrollTo}
                                onHome={(value) => {
                                    home = value;
                                }}
                            />
                            <Probe />
                        </GuidedFlowPresenceProvider>
                    </HighlightTargetProvider>
                </ModalProvider>
            </NavigationScrollProvider>,
        );
    });
    const card = renderer!.root.find(
        (node) =>
            node.props.testID === "home-card-this-device" &&
            typeof node.instance?.measureInWindow === "function",
    ).instance as {
        measureInWindow: (
            report: (x: number, y: number, w: number, h: number) => void,
        ) => void;
    };
    card.measureInWindow = (report) => report(16, 500 - scrollY, 358, 272);
    // Left as Home was: Station settings open, and the remembered offset
    // restored when Home was focused again.
    await act(async () => home?.setStationSettingsOpen(true));
    scrollY = 400;
    memory?.offsets.set("/", 400);

    await act(async () => requestHomeTourReplay());
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(measured).toEqual({ x: 16, y: 500, width: 358, height: 272 });
    expect(home?.stationSettingsOpen).toBe(false);
    expect(memory?.offsets.get("/")).toBe(0);
    await act(async () => renderer?.unmount());
});
