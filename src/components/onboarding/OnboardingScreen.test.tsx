import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import {
    AccessibilityInfo,
    BackHandler,
    Dimensions,
    I18nManager,
    Platform,
    Text,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import OnboardingScreen from "@/src/app/(app)/onboarding";
import {
    consumeHomeTourReplay,
    useHomeTourReplayRequested,
} from "@/src/components/onboarding/homeTourReplay";
import {
    FIRST_STATION_ON_TOAST_KEY,
    HOME_TOUR_COMPLETION_KEY,
    ONBOARDING_STATE_KEY,
    claimFirstStationOnToast,
    claimHomeTourAutoStart,
    recordEarlierInstallOnboarding,
    resetOnboardingSessionForTests,
} from "@/src/components/onboarding/onboardingState";
import { SETTINGS_HREF } from "@/src/components/settings/settingsRoutes";
import { ASYNCSTORAGE_HAS_ONBOARDED_KEY } from "@/src/constants";
import i18nService from "@/src/i18n/i18n";

const mockReplace = jest.fn();
const mockDismissTo = jest.fn();
const mockBack = jest.fn();
let mockSearchParams: { replay?: string; returnTo?: string } = {};
jest.mock("expo-router", () => ({
    useRouter: () => ({
        replace: mockReplace,
        dismissTo: mockDismissTo,
        back: mockBack,
        canGoBack: () => true,
    }),
    useLocalSearchParams: () => mockSearchParams,
}));

// The gesture-handler root needs the native module; render a plain view (the
// pager's pan keeps its real detector, driven through its handlers below).
jest.mock("react-native-gesture-handler", () => {
    const actual = jest.requireActual("react-native-gesture-handler");
    const { View } = jest.requireActual("react-native");
    return { ...actual, GestureHandlerRootView: View };
});

// The web click shield needs a DOM element (swipeClickShield.test.ts covers
// it in jsdom); here only whether the pager installs it.
const mockInstallSwipeClickShield = jest.fn(
    (_element: unknown, _distance: number) => () => undefined,
);
jest.mock("@/src/components/onboarding/swipeClickShield", () => ({
    installSwipeClickShield: (element: unknown, distance: number) =>
        mockInstallSwipeClickShield(element, distance),
}));

jest.mock("react-native-safe-area-context", () => ({
    useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 0, left: 0 }),
}));

jest.mock("expo-notifications", () => ({
    requestPermissionsAsync: jest.fn(async () => ({ granted: false })),
    getPermissionsAsync: jest.fn(),
}));

jest.mock("expo-linking", () => ({
    openSettings: jest.fn(async () => undefined),
    openURL: jest.fn(async () => true),
}));

const mockLoadPairingId = jest.fn(async () => null);
jest.mock("@/src/personalCompartmentId", () => ({
    loadAndroidPersonalCompartmentId: () => mockLoadPairingId(),
}));

let mockPermission: string | undefined = "NOT_GRANTED_CAN_ASK";
let mockPermissionError = false;
jest.mock("@/src/hooks", () => ({
    ...jest.requireActual("@/src/hooks"),
    useNotificationsPermissions: () => ({
        data: mockPermission,
        isError: mockPermissionError,
        refetch: async () => ({ data: mockPermission }),
    }),
}));

beforeAll(() => i18nService.initI18n());

const platform = Platform.OS;
let renderer: ReactTestRenderer | null = null;
beforeEach(async () => {
    await AsyncStorage.clear();
    mockReplace.mockClear();
    mockDismissTo.mockClear();
    mockBack.mockClear();
    mockLoadPairingId.mockClear();
    mockInstallSwipeClickShield.mockClear();
    mockSearchParams = {};
    consumeHomeTourReplay();
    jest.mocked(Notifications.requestPermissionsAsync).mockClear();
    jest.mocked(Linking.openSettings).mockClear();
    jest.mocked(Linking.openURL).mockClear();
    mockPermission = "NOT_GRANTED_CAN_ASK";
    mockPermissionError = false;
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: "android",
    });
});
afterEach(async () => {
    if (renderer) await act(async () => renderer!.unmount());
    renderer = null;
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: platform,
    });
});

let client = new QueryClient();
/** A fresh element each call, so an update re-renders with new mock data. */
const tree = () => (
    <QueryClientProvider client={client}>
        <OnboardingScreen />
    </QueryClientProvider>
);

async function mount(): Promise<ReactTestRenderer> {
    client = new QueryClient();
    await act(async () => {
        renderer = create(tree());
    });
    return renderer!;
}

const title = (r: ReactTestRenderer) =>
    r.root.findAll(
        (node) =>
            node.props.testID === "onboarding-title" && node.type === Text,
    )[0]?.props.children;

async function press(r: ReactTestRenderer, testID: string): Promise<void> {
    const node = r.root.findAll(
        (candidate) =>
            candidate.props.testID === testID &&
            typeof candidate.props.onPress === "function",
    )[0];
    if (!node) throw new Error(`No pressable ${testID}`);
    await act(async () => node.props.onPress());
}

/** Welcome → Your privacy. */
async function toPrivacy(r: ReactTestRenderer): Promise<void> {
    await press(r, "onboarding-welcome-next");
}

/**
 * A horizontal swipe through the pager's pan handlers: `pages` page widths
 * in screen coordinates (negative = to the left, forward left-to-right).
 */
async function swipe(
    r: ReactTestRenderer,
    pages: number,
    { velocityX = 0 }: { velocityX?: number } = {},
): Promise<void> {
    const handlers = r.root.findByType(GestureDetector).props.gesture.handlers;
    const translationX = pages * Dimensions.get("window").width;
    // Let a page turn in progress (a button's) finish first: the swipe then
    // starts on a settled page.
    await act(() => new Promise((resolve) => setTimeout(resolve, 330)));
    await act(async () => {
        handlers.onStart({});
        handlers.onUpdate({ translationX });
        handlers.onEnd({ translationX, velocityX }, true);
    });
    // Past the tap guard's window and the page turn.
    await act(() => new Promise((resolve) => setTimeout(resolve, 350)));
}
/** The pager's pan handlers, driven step by step (a drag in flight). */
function pan(r: ReactTestRenderer) {
    const handlers = () =>
        r.root.findByType(GestureDetector).props.gesture.handlers;
    const width = Dimensions.get("window").width;
    return {
        /** The touch becomes a drag (the pan activates). */
        start: async () => {
            await act(async () => handlers().onStart({}));
            await flush();
        },
        move: async (pages: number) =>
            act(async () =>
                handlers().onUpdate({ translationX: pages * width }),
            ),
        end: async (pages: number, success = true) => {
            await act(async () =>
                handlers().onEnd(
                    { translationX: pages * width, velocityX: 0 },
                    success,
                ),
            );
            await flush();
        },
    };
}

/** Lets `runOnJS` calls (microtasks) and zero-delay timers run. */
const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

/** Waits out a page turn (a button's, or a swipe's settling). */
const settle = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 350)));

/**
 * A touch on a button's view, through its responder (as React Native
 * delivers touches): `down` grants it, `up` releases it (a press), and
 * `cancel` terminates it, which is what gesture handler makes React Native
 * do to the responder under a pan when the pan activates (Android: the
 * gesture handler root view's `onChildStartedNativeGesture`; iOS: the root
 * recognizer resets the surface touch handler). The pager relies on that on
 * Android and iOS, so it has no tap guard of its own there.
 */
function touch(r: ReactTestRenderer, testID: string) {
    const view = () => {
        const found = r.root.findAll(
            (node) =>
                node.props.testID === testID &&
                typeof node.type === "string" &&
                typeof node.props.onResponderGrant === "function",
        )[0];
        if (!found) throw new Error(`No touchable ${testID}`);
        return found;
    };
    const event = () => ({
        persist: () => undefined,
        currentTarget: { measure: () => undefined },
        nativeEvent: {
            pageX: 10,
            pageY: 10,
            timestamp: Date.now(),
            touches: [],
            changedTouches: [],
        },
    });
    let responder: ReturnType<typeof view> | null = null;
    return {
        down: async () => {
            responder = view();
            const grant = responder;
            await act(async () => grant.props.onResponderGrant(event()));
        },
        up: async () => {
            const held = responder;
            if (!held) throw new Error("not down");
            await act(async () => held.props.onResponderRelease(event()));
        },
        cancel: async () => {
            const held = responder;
            if (!held) throw new Error("not down");
            await act(async () => held.props.onResponderTerminate(event()));
        },
    };
}

/**
 * An assistive technology activation (TalkBack / VoiceOver double tap): a
 * click on the button's view, with no press-in.
 */
async function accessibilityActivate(
    r: ReactTestRenderer,
    testID: string,
): Promise<void> {
    const view = r.root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.type === "string" &&
            typeof node.props.onClick === "function",
    )[0];
    if (!view) throw new Error(`No view ${testID}`);
    await act(async () =>
        view.props.onClick({ nativeEvent: {}, currentTarget: 1, target: 1 }),
    );
}

/** A forward swipe past half a page, left-to-right. */
const FORWARD = -0.7;
const BACK = 0.7;

const dots = (r: ReactTestRenderer) =>
    r.root.findAll(
        (node) =>
            node.props.testID === "onboarding-dots" &&
            node.props.accessibilityLabel !== undefined,
    )[0]?.props.accessibilityLabel;

test("fresh install: Welcome → Your privacy → Stay up to date → Not now → Home, without asking the system", async () => {
    const r = await mount();
    expect(title(r)).toBe("Welcome to Conduit!");
    expect(dots(r)).toBe("Page 1 of 3");
    const art = (testID: string) =>
        r.root.findAll((node) => node.props.testID === testID);
    expect(art("onboarding-art-welcome")).not.toHaveLength(0);
    // The 2.5 animated scene and What is Conduit? are gone.
    expect(art("onboarding-scene")).toHaveLength(0);
    expect(art("onboarding-explanation-next")).toHaveLength(0);
    await press(r, "onboarding-welcome-next");
    expect(title(r)).toBe("Your privacy");
    expect(dots(r)).toBe("Page 2 of 3");
    expect(art("onboarding-art-privacy")).not.toHaveLength(0);
    // Nothing is stored before Accept and continue.
    expect(await AsyncStorage.getItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY)).toBe(
        null,
    );
    expect(
        r.root.findAll(
            (node) => node.props.testID === "onboarding-privacy-policy",
        ),
    ).not.toHaveLength(0);

    await press(r, "onboarding-privacy-accept");
    // The first start's pairing ID is settled before hasOnboarded exists.
    expect(mockLoadPairingId).toHaveBeenCalled();
    expect(await AsyncStorage.getItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY)).toBe(
        "true",
    );
    expect(await AsyncStorage.getItem(ONBOARDING_STATE_KEY)).not.toBeNull();
    expect(title(r)).toBe("Stay up to date");
    expect(dots(r)).toBe("Page 3 of 3");
    expect(art("onboarding-art-notifications")).not.toHaveLength(0);
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();

    await press(r, "onboarding-notifications-not-now");
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith("/(app)");
});

test("Turn on notifications asks the system only from the button, then goes Home", async () => {
    const r = await mount();
    await toPrivacy(r);
    await press(r, "onboarding-privacy-accept");
    await press(r, "onboarding-notifications-enable");
    expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith("/(app)");
});

test("when the system can't ask again, the button opens the app's settings", async () => {
    mockPermission = "NOT_GRANTED_CANT_ASK";
    const r = await mount();
    await toPrivacy(r);
    await press(r, "onboarding-privacy-accept");
    await press(r, "onboarding-notifications-enable");
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith("/(app)");
});

test("permission already granted (or no runtime prompt): Stay up to date is skipped and the pager shows 2 pages", async () => {
    mockPermission = "GRANTED";
    const r = await mount();
    expect(dots(r)).toBe("Page 1 of 2");
    await toPrivacy(r);
    expect(dots(r)).toBe("Page 2 of 2");
    await press(r, "onboarding-privacy-accept");
    expect(mockReplace).toHaveBeenCalledWith("/(app)");
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});

/** Records our `hardwareBackPress` handlers; `back()` runs the newest. */
function captureBackHandlers() {
    const handlers: (() => boolean | null | undefined)[] = [];
    const removed = new Set<() => boolean | null | undefined>();
    const spy = jest
        .spyOn(BackHandler, "addEventListener")
        .mockImplementation((_event, handler) => {
            const typed = handler as () => boolean;
            handlers.push(typed);
            return { remove: () => removed.add(typed) };
        });
    const live = () => handlers.filter((handler) => !removed.has(handler));
    const back = async () => {
        let consumed: boolean | null | undefined;
        await act(async () => {
            consumed = live()[live().length - 1]();
        });
        return consumed;
    };
    return { live, back, restore: () => spy.mockRestore() };
}

/** Whether a Home tour replay is waiting for Home. */
async function tourReplayRequested(): Promise<boolean> {
    let requested = false;
    function Probe() {
        requested = useHomeTourReplayRequested();
        return null;
    }
    let probe: ReactTestRenderer | null = null;
    await act(async () => {
        probe = create(<Probe />);
    });
    await act(async () => probe!.unmount());
    return requested;
}

test("Android Back returns to the previous page, and leaves Welcome to the system", async () => {
    const { live, back, restore } = captureBackHandlers();
    try {
        const r = await mount();
        // Welcome: no handler of ours (Back leaves the app as before).
        expect(live()).toHaveLength(0);
        await toPrivacy(r);
        await press(r, "onboarding-privacy-accept");
        expect(title(r)).toBe("Stay up to date");
        expect(await back()).toBe(true);
        expect(title(r)).toBe("Your privacy");
        expect(await back()).toBe(true);
        expect(title(r)).toBe("Welcome to Conduit!");
        expect(live()).toHaveLength(0);
    } finally {
        restore();
    }
});

describe("swiping the pages", () => {
    test("Welcome swipes forward to Your privacy and back; dots and announcement follow", async () => {
        const announce = jest.spyOn(
            AccessibilityInfo,
            "announceForAccessibilityWithOptions",
        );
        try {
            const r = await mount();
            announce.mockClear();
            await swipe(r, FORWARD);
            expect(title(r)).toBe("Your privacy");
            expect(dots(r)).toBe("Page 2 of 3");
            expect(announce).toHaveBeenLastCalledWith("Page 2 of 3", {
                queue: true,
            });
            await swipe(r, BACK);
            expect(title(r)).toBe("Welcome to Conduit!");
            expect(announce).toHaveBeenLastCalledWith("Page 1 of 3", {
                queue: true,
            });
            // Back on Welcome: nothing before it, and the route stays.
            await swipe(r, BACK, { velocityX: 2000 });
            expect(title(r)).toBe("Welcome to Conduit!");
            expect(mockBack).not.toHaveBeenCalled();
        } finally {
            announce.mockRestore();
        }
    });

    test("a short drag springs back; a short fling turns the page", async () => {
        const r = await mount();
        await swipe(r, -0.3);
        expect(title(r)).toBe("Welcome to Conduit!");
        await swipe(r, -0.1, { velocityX: -1200 });
        expect(title(r)).toBe("Your privacy");
    });

    test("no swipe past Your privacy before Accept and continue: nothing stored, nothing asked", async () => {
        const r = await mount();
        await toPrivacy(r);
        await swipe(r, FORWARD);
        await swipe(r, -1.5, { velocityX: -3000 });
        expect(title(r)).toBe("Your privacy");
        expect(dots(r)).toBe("Page 2 of 3");
        expect(await AsyncStorage.getItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY)).toBe(
            null,
        );
        expect(mockLoadPairingId).not.toHaveBeenCalled();
        expect(mockReplace).not.toHaveBeenCalled();
    });

    test("a press a swipe takes over is cancelled, not pressed: Accept and continue only counts when tapped", async () => {
        const r = await mount();
        await toPrivacy(r);
        await settle();
        const drag = pan(r);
        const accept = touch(r, "onboarding-privacy-accept");
        // The finger goes down on Accept and continue, then drags the pager:
        // the pan activates and gesture handler cancels the press.
        await accept.down();
        await drag.start();
        await accept.cancel();
        await drag.move(-0.05);
        await drag.end(-0.05);
        expect(title(r)).toBe("Your privacy");
        expect(await AsyncStorage.getItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY)).toBe(
            null,
        );
        // A separate tap, straight after, accepts.
        const tap = touch(r, "onboarding-privacy-accept");
        await tap.down();
        await tap.up();
        expect(title(r)).toBe("Stay up to date");
    });

    test("mixed: down on Accept, drag, assistive technology activates Privacy Policy, release: only Privacy Policy acts", async () => {
        const r = await mount();
        await toPrivacy(r);
        await settle();
        const drag = pan(r);
        const accept = touch(r, "onboarding-privacy-accept");
        await accept.down();
        await drag.start();
        await accept.cancel();
        await drag.move(-0.05);
        await accessibilityActivate(r, "onboarding-privacy-policy");
        expect(Linking.openURL).toHaveBeenCalledTimes(1);
        // The finger comes up over Accept and continue: its responder was
        // terminated, so React Native delivers it no release at all.
        await drag.end(-0.05);
        await settle();
        expect(title(r)).toBe("Your privacy");
        expect(await AsyncStorage.getItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY)).toBe(
            null,
        );
    });

    test("a tap right after a drag works, and assistive technology works during and after one", async () => {
        const r = await mount();
        const drag = pan(r);
        // A small drag on the page that springs back, then at once a tap.
        await drag.start();
        await drag.move(-0.1);
        await drag.end(-0.1);
        expect(title(r)).toBe("Welcome to Conduit!");
        const next = touch(r, "onboarding-welcome-next");
        await next.down();
        await next.up();
        expect(title(r)).toBe("Your privacy");
        await settle();
        // Straight after a swipe that cancelled a press.
        const policy = touch(r, "onboarding-privacy-policy");
        await policy.down();
        await drag.start();
        await policy.cancel();
        await drag.move(0.1);
        await drag.end(0.1);
        expect(Linking.openURL).not.toHaveBeenCalled();
        await accessibilityActivate(r, "onboarding-privacy-policy");
        expect(Linking.openURL).toHaveBeenCalledTimes(1);
        // During a drag.
        await drag.start();
        await drag.move(0.1);
        await accessibilityActivate(r, "onboarding-privacy-accept");
        await drag.end(0.1);
        expect(title(r)).toBe("Stay up to date");
    });

    test("the pan keeps gesture handler's cancelling of the touches under it; the web click shield is web only", async () => {
        const r = await mount();
        const config = r.root.findByType(GestureDetector).props.gesture.config;
        expect(config.cancelsTouchesInView).not.toBe(false);
        expect(mockInstallSwipeClickShield).not.toHaveBeenCalled();
        await act(async () => renderer!.unmount());
        renderer = null;
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "web",
        });
        await mount();
        expect(mockInstallSwipeClickShield).toHaveBeenCalledTimes(1);
        expect(mockInstallSwipeClickShield.mock.calls[0][1]).toBe(12);
    });

    test("Android Back during a drag wins: letting go never undoes it", async () => {
        const { back, restore } = captureBackHandlers();
        try {
            const r = await mount();
            await toPrivacy(r);
            await settle();
            const drag = pan(r);
            // Dragging Your privacy back towards Welcome...
            await drag.start();
            await drag.move(0.3);
            // ...when Back goes to Welcome.
            expect(await back()).toBe(true);
            expect(title(r)).toBe("Welcome to Conduit!");
            // The rest of the drag, then a release that would have
            // settled forward on Your privacy from the old start.
            await drag.move(-0.8);
            await drag.end(-0.8);
            await settle();
            expect(title(r)).toBe("Welcome to Conduit!");
            expect(dots(r)).toBe("Page 1 of 3");
            // The next swipe works normally.
            await swipe(r, FORWARD);
            expect(title(r)).toBe("Your privacy");
        } finally {
            restore();
        }
    });

    test("a button during a drag wins: letting go never undoes it", async () => {
        const r = await mount();
        const drag = pan(r);
        await drag.start();
        await drag.move(-0.3);
        // Next (from assistive technology or a keyboard, with the drag held).
        await accessibilityActivate(r, "onboarding-welcome-next");
        expect(title(r)).toBe("Your privacy");
        // A release that would settle back on Welcome from the old start.
        await drag.move(0.2);
        await drag.end(0.2);
        await settle();
        expect(title(r)).toBe("Your privacy");
        expect(dots(r)).toBe("Page 2 of 3");
    });

    test("a cancelled drag (a second finger, the system) springs back to the current page", async () => {
        const r = await mount();
        // One finger only: a second one cancels the pan.
        expect(
            r.root.findByType(GestureDetector).props.gesture.config.maxPointers,
        ).toBe(1);
        const drag = pan(r);
        await drag.start();
        await drag.move(-0.9);
        await drag.end(-0.9, false);
        await settle();
        expect(title(r)).toBe("Welcome to Conduit!");
        expect(dots(r)).toBe("Page 1 of 3");
        // Not stuck: the next swipe turns the page.
        await swipe(r, FORWARD);
        expect(title(r)).toBe("Your privacy");
    });

    test("once accepted, Your privacy swipes on to Stay up to date; Stay up to date never swipes forward", async () => {
        const r = await mount();
        await toPrivacy(r);
        await press(r, "onboarding-privacy-accept");
        expect(title(r)).toBe("Stay up to date");
        await swipe(r, FORWARD, { velocityX: -3000 });
        expect(title(r)).toBe("Stay up to date");
        expect(mockReplace).not.toHaveBeenCalled();
        expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
        await swipe(r, BACK);
        expect(title(r)).toBe("Your privacy");
        await swipe(r, BACK);
        expect(title(r)).toBe("Welcome to Conduit!");
        await swipe(r, FORWARD);
        await swipe(r, FORWARD);
        expect(title(r)).toBe("Stay up to date");
        expect(dots(r)).toBe("Page 3 of 3");
        // The buttons still finish it.
        await press(r, "onboarding-notifications-not-now");
        expect(mockReplace).toHaveBeenCalledWith("/(app)");
    });

    test("right-to-left layouts mirror the swipe", async () => {
        const rtl = I18nManager.isRTL;
        Object.defineProperty(I18nManager, "isRTL", {
            configurable: true,
            value: true,
        });
        try {
            const r = await mount();
            await swipe(r, FORWARD);
            expect(title(r)).toBe("Welcome to Conduit!");
            await swipe(r, BACK);
            expect(title(r)).toBe("Your privacy");
            await swipe(r, FORWARD);
            expect(title(r)).toBe("Welcome to Conduit!");
        } finally {
            Object.defineProperty(I18nManager, "isRTL", {
                configurable: true,
                value: rtl,
            });
        }
    });

    test("only the current page is exposed: one title, its buttons, the others hidden from assistive technology", async () => {
        const r = await mount();
        const hidden = () =>
            r.root.findAll(
                (node) =>
                    typeof node.type === "string" &&
                    node.props.accessibilityElementsHidden === true &&
                    node.props.importantForAccessibility ===
                        "no-hide-descendants" &&
                    node.props["aria-hidden"] === true,
            );
        // Two strips (content, actions) × the two pages that aren't current.
        expect(hidden()).toHaveLength(4);
        const titles = () =>
            r.root.findAll(
                (node) =>
                    node.type === Text &&
                    node.props.accessibilityRole === "header",
            );
        expect(titles()).toHaveLength(3);
        expect(
            r.root.findAll(
                (node) =>
                    node.type === Text &&
                    node.props.testID === "onboarding-title",
            ),
        ).toHaveLength(1);
        // The privacy page's buttons exist (they slide in), but unlabelled
        // for tests and out of reach until it is the current page.
        expect(
            r.root.findAll(
                (node) => node.props.testID === "onboarding-privacy-accept",
            ),
        ).toHaveLength(0);
        await swipe(r, FORWARD);
        expect(
            r.root.findAll(
                (node) => node.props.testID === "onboarding-welcome-next",
            ),
        ).toHaveLength(0);
        expect(hidden()).toHaveLength(4);
    });
});

describe("Welcome screens replay (?replay=1&returnTo=settings)", () => {
    beforeEach(async () => {
        mockSearchParams = { replay: "1", returnTo: "settings" };
        // An install onboarded by an earlier version whose migration wrote
        // no record (the stricter case: a replay must not create one).
        await AsyncStorage.setItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY, "true");
    });

    test("the same pages; the end returns to Settings, storing nothing and requesting no Home tour", async () => {
        const r = await mount();
        expect(title(r)).toBe("Welcome to Conduit!");
        expect(dots(r)).toBe("Page 1 of 3");
        await press(r, "onboarding-welcome-next");
        expect(title(r)).toBe("Your privacy");
        await press(r, "onboarding-privacy-accept");
        expect(title(r)).toBe("Stay up to date");
        expect(mockLoadPairingId).not.toHaveBeenCalled();
        expect(await AsyncStorage.getItem(ONBOARDING_STATE_KEY)).toBeNull();
        expect(await tourReplayRequested()).toBe(false);

        await press(r, "onboarding-notifications-not-now");
        expect(await tourReplayRequested()).toBe(false);
        expect(mockDismissTo).toHaveBeenCalledWith(SETTINGS_HREF);
        expect(mockDismissTo).toHaveBeenCalledTimes(1);
        expect(mockReplace).not.toHaveBeenCalled();
        expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    });

    test("Turn on notifications asks the system, then returns to Settings", async () => {
        const r = await mount();
        await toPrivacy(r);
        await press(r, "onboarding-privacy-accept");
        await press(r, "onboarding-notifications-enable");
        expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
        expect(await tourReplayRequested()).toBe(false);
        expect(mockDismissTo).toHaveBeenCalledWith(SETTINGS_HREF);
    });

    test("notifications need no prompt: Your privacy returns to Settings", async () => {
        mockPermission = "GRANTED";
        const r = await mount();
        expect(dots(r)).toBe("Page 1 of 2");
        await toPrivacy(r);
        await press(r, "onboarding-privacy-accept");
        expect(await tourReplayRequested()).toBe(false);
        expect(mockDismissTo).toHaveBeenCalledWith(SETTINGS_HREF);
        expect(mockReplace).not.toHaveBeenCalled();
    });

    test("a replay without a return route ends on Home, still with no tour request", async () => {
        mockSearchParams = { replay: "1" };
        mockPermission = "GRANTED";
        const r = await mount();
        await toPrivacy(r);
        await press(r, "onboarding-privacy-accept");
        expect(mockDismissTo).toHaveBeenCalledWith("/(app)");
        expect(await tourReplayRequested()).toBe(false);
        expect(await AsyncStorage.getItem(ONBOARDING_STATE_KEY)).toBeNull();
    });

    test("an unrecognised return route falls back to Home, with no tour request", async () => {
        mockSearchParams = { replay: "1", returnTo: "dashboard" };
        mockPermission = "GRANTED";
        const r = await mount();
        await toPrivacy(r);
        await press(r, "onboarding-privacy-accept");
        expect(mockDismissTo).toHaveBeenCalledTimes(1);
        expect(mockDismissTo).toHaveBeenCalledWith("/(app)");
        expect(mockReplace).not.toHaveBeenCalled();
        expect(await tourReplayRequested()).toBe(false);
    });

    /** Every first-launch key, to compare before and after a replay. */
    async function firstLaunchKeys(): Promise<(string | null)[]> {
        return Promise.all(
            [
                ASYNCSTORAGE_HAS_ONBOARDED_KEY,
                ONBOARDING_STATE_KEY,
                HOME_TOUR_COMPLETION_KEY,
                FIRST_STATION_ON_TOAST_KEY,
            ].map((key) => AsyncStorage.getItem(key)),
        );
    }

    async function replayToSettings(): Promise<void> {
        const r = await mount();
        await toPrivacy(r);
        await press(r, "onboarding-privacy-accept");
        await press(r, "onboarding-notifications-not-now");
        expect(await tourReplayRequested()).toBe(false);
        expect(mockDismissTo).toHaveBeenCalledWith(SETTINGS_HREF);
    }

    test("an install migrated from an earlier version: replays, keeps its record, still no first-on toast", async () => {
        resetOnboardingSessionForTests();
        expect(await recordEarlierInstallOnboarding()).toBe(true);
        const before = await firstLaunchKeys();

        await replayToSettings();

        expect(await firstLaunchKeys()).toEqual(before);
        expect(mockLoadPairingId).not.toHaveBeenCalled();
        // Its automatic tour is still owed (not used up by the replay), and
        // the replay's Your privacy did not make it a first-launch install.
        expect(await claimHomeTourAutoStart()).toBe(true);
        expect(await claimFirstStationOnToast()).toBe(false);
    });

    test("an install onboarded by this version, tour done: replays, nothing stored changes", async () => {
        resetOnboardingSessionForTests();
        await AsyncStorage.setItem(
            ONBOARDING_STATE_KEY,
            JSON.stringify({
                privacyAcceptedAt: "2026-10-28T10:00:00.000Z",
                tourAutoStarts: 1,
            }),
        );
        await AsyncStorage.setItem(HOME_TOUR_COMPLETION_KEY, "complete");
        await AsyncStorage.setItem(FIRST_STATION_ON_TOAST_KEY, "shown");
        const before = await firstLaunchKeys();

        await replayToSettings();

        expect(await firstLaunchKeys()).toEqual(before);
        expect(await claimHomeTourAutoStart()).toBe(false);
    });

    test("E2E builds show the earlier-install seed on a first launch only, never on a replay", async () => {
        const previous = process.env.EXPO_PUBLIC_E2E;
        process.env.EXPO_PUBLIC_E2E = "1";
        try {
            const seed = (r: ReactTestRenderer) =>
                r.root.findAll(
                    (node) =>
                        node.props.testID === "e2e-seed-earlier-install" &&
                        typeof node.props.onPress === "function",
                ).length;
            const replay = await mount();
            expect(seed(replay)).toBe(0);
            await act(async () => replay.unmount());
            mockSearchParams = {};
            expect(seed(await mount())).toBe(1);
        } finally {
            if (previous === undefined) delete process.env.EXPO_PUBLIC_E2E;
            else process.env.EXPO_PUBLIC_E2E = previous;
        }
    });

    test("privacy is already accepted: Your privacy swipes on to Stay up to date, storing nothing", async () => {
        const r = await mount();
        await swipe(r, FORWARD);
        expect(title(r)).toBe("Your privacy");
        await swipe(r, FORWARD);
        expect(title(r)).toBe("Stay up to date");
        expect(dots(r)).toBe("Page 3 of 3");
        expect(mockLoadPairingId).not.toHaveBeenCalled();
        expect(await AsyncStorage.getItem(ONBOARDING_STATE_KEY)).toBeNull();
        // Stay up to date still ends with its buttons only.
        await swipe(r, FORWARD, { velocityX: -3000 });
        expect(title(r)).toBe("Stay up to date");
        expect(mockDismissTo).not.toHaveBeenCalled();
        expect(await tourReplayRequested()).toBe(false);
    });

    test("notifications need no prompt: Your privacy is the last page and swipes no further", async () => {
        mockPermission = "GRANTED";
        const r = await mount();
        await swipe(r, FORWARD);
        await swipe(r, FORWARD, { velocityX: -3000 });
        expect(title(r)).toBe("Your privacy");
        expect(dots(r)).toBe("Page 2 of 2");
        expect(mockDismissTo).not.toHaveBeenCalled();
    });

    test("Android Back steps back through the pages; on Welcome it returns to Settings without the tour", async () => {
        const { back, restore } = captureBackHandlers();
        try {
            const r = await mount();
            await toPrivacy(r);
            expect(await back()).toBe(true);
            expect(title(r)).toBe("Welcome to Conduit!");
            expect(mockBack).not.toHaveBeenCalled();
            expect(await back()).toBe(true);
            expect(mockBack).toHaveBeenCalledTimes(1);
            expect(mockDismissTo).not.toHaveBeenCalled();
            expect(await tourReplayRequested()).toBe(false);
        } finally {
            restore();
        }
    });
});

test("storage failure never traps the user on Your privacy", async () => {
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(
        new Error("disk full"),
    );
    const r = await mount();
    await toPrivacy(r);
    await press(r, "onboarding-privacy-accept");
    expect(title(r)).toBe("Stay up to date");
});

test("the pager waits for the notification status: no pager while pending, then 2 (granted) or 3 (undetermined) — in the same space", async () => {
    mockPermission = undefined;
    const r = await mount();
    const pending = () =>
        r.root.findAll(
            (node) =>
                node.props.testID === "onboarding-dots-pending" &&
                typeof node.type === "string",
        );
    expect(dots(r)).toBeUndefined();
    expect(pending()).toHaveLength(1);
    const reserved = [pending()[0].props.style].flat();

    // Resolved granted: Stay up to date will be skipped → 2 pages.
    mockPermission = "GRANTED";
    await act(async () => renderer!.update(tree()));
    expect(pending()).toHaveLength(0);
    expect(dots(r)).toBe("Page 1 of 2");
    const shown = [
        r.root.findAll(
            (node) =>
                node.props.testID === "onboarding-dots" &&
                typeof node.type === "string",
        )[0].props.style,
    ].flat();
    // The placeholder reserves the dots row's height and margin.
    const height = (styles: object[]) =>
        Object.assign({}, ...styles.filter(Boolean)) as {
            height?: number;
            marginBottom?: number;
        };
    expect(height(reserved).marginBottom).toBe(height(shown).marginBottom);
    expect(height(reserved).height).toBe(8);

    // Resolved undetermined → 3 pages.
    mockPermission = "NOT_GRANTED_CAN_ASK";
    await act(async () => renderer!.update(tree()));
    expect(dots(r)).toBe("Page 1 of 3");
});

test("a failed notification check still shows the pager (3 pages)", async () => {
    mockPermission = undefined;
    mockPermissionError = true;
    const r = await mount();
    expect(dots(r)).toBe("Page 1 of 3");
});
