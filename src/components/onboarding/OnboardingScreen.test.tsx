import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import { BackHandler, Platform, Text } from "react-native";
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
import { ASYNCSTORAGE_HAS_ONBOARDED_KEY } from "@/src/constants";
import i18nService from "@/src/i18n/i18n";

const mockReplace = jest.fn();
const mockDismissTo = jest.fn();
const mockBack = jest.fn();
let mockSearchParams: { replay?: string } = {};
jest.mock("expo-router", () => ({
    useRouter: () => ({
        replace: mockReplace,
        dismissTo: mockDismissTo,
        back: mockBack,
        canGoBack: () => true,
    }),
    useLocalSearchParams: () => mockSearchParams,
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
    mockSearchParams = {};
    consumeHomeTourReplay();
    jest.mocked(Notifications.requestPermissionsAsync).mockClear();
    jest.mocked(Linking.openSettings).mockClear();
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

/** Pages 1–2 (the 2.5 animated Welcome and explanation) → Your privacy. */
async function toPrivacy(r: ReactTestRenderer): Promise<void> {
    await press(r, "onboarding-welcome-next");
    await press(r, "onboarding-explanation-next");
}

const dots = (r: ReactTestRenderer) =>
    r.root.findAll(
        (node) =>
            node.props.testID === "onboarding-dots" &&
            node.props.accessibilityLabel !== undefined,
    )[0]?.props.accessibilityLabel;

test("fresh install: Welcome → What is Conduit? → Your privacy → Stay up to date → Not now → Home, without asking the system", async () => {
    const r = await mount();
    expect(title(r)).toBe("Welcome to Conduit!");
    expect(dots(r)).toBe("Page 1 of 4");
    expect(
        r.root.findAll((node) => node.props.testID === "onboarding-scene"),
    ).not.toHaveLength(0);
    await press(r, "onboarding-welcome-next");
    expect(title(r)).toBe("What is Conduit?");
    expect(dots(r)).toBe("Page 2 of 4");
    // Nothing is stored before Your privacy.
    expect(await AsyncStorage.getItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY)).toBe(
        null,
    );
    await press(r, "onboarding-explanation-next");
    expect(title(r)).toBe("Your privacy");
    expect(dots(r)).toBe("Page 3 of 4");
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
    expect(dots(r)).toBe("Page 4 of 4");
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

test("permission already granted (or no runtime prompt): Stay up to date is skipped and the pager shows 3 pages", async () => {
    mockPermission = "GRANTED";
    const r = await mount();
    expect(dots(r)).toBe("Page 1 of 3");
    await toPrivacy(r);
    expect(dots(r)).toBe("Page 3 of 3");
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
        expect(title(r)).toBe("What is Conduit?");
        expect(await back()).toBe(true);
        expect(title(r)).toBe("Welcome to Conduit!");
        expect(live()).toHaveLength(0);
    } finally {
        restore();
    }
});

describe("More Info replay (?replay=1)", () => {
    beforeEach(async () => {
        mockSearchParams = { replay: "1" };
        // An install onboarded by an earlier version whose migration wrote
        // no record (the stricter case: a replay must not create one).
        await AsyncStorage.setItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY, "true");
    });

    test("the same pages; the end returns to Home and replays the Home tour, storing nothing", async () => {
        const r = await mount();
        expect(title(r)).toBe("Welcome to Conduit!");
        expect(dots(r)).toBe("Page 1 of 4");
        await press(r, "onboarding-welcome-next");
        expect(title(r)).toBe("What is Conduit?");
        await press(r, "onboarding-explanation-next");
        expect(title(r)).toBe("Your privacy");
        await press(r, "onboarding-privacy-accept");
        expect(title(r)).toBe("Stay up to date");
        expect(mockLoadPairingId).not.toHaveBeenCalled();
        expect(await AsyncStorage.getItem(ONBOARDING_STATE_KEY)).toBeNull();
        expect(await tourReplayRequested()).toBe(false);

        await press(r, "onboarding-notifications-not-now");
        expect(await tourReplayRequested()).toBe(true);
        expect(mockDismissTo).toHaveBeenCalledWith("/(app)");
        expect(mockReplace).not.toHaveBeenCalled();
        expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    });

    test("Turn on notifications asks the system, then returns to Home with the tour", async () => {
        const r = await mount();
        await toPrivacy(r);
        await press(r, "onboarding-privacy-accept");
        await press(r, "onboarding-notifications-enable");
        expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
        expect(await tourReplayRequested()).toBe(true);
        expect(mockDismissTo).toHaveBeenCalledWith("/(app)");
    });

    test("notifications need no prompt: Your privacy returns to Home with the tour", async () => {
        mockPermission = "GRANTED";
        const r = await mount();
        expect(dots(r)).toBe("Page 1 of 3");
        await toPrivacy(r);
        await press(r, "onboarding-privacy-accept");
        expect(await tourReplayRequested()).toBe(true);
        expect(mockDismissTo).toHaveBeenCalledWith("/(app)");
        expect(mockReplace).not.toHaveBeenCalled();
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

    async function replayToHome(): Promise<void> {
        const r = await mount();
        await toPrivacy(r);
        await press(r, "onboarding-privacy-accept");
        await press(r, "onboarding-notifications-not-now");
        expect(await tourReplayRequested()).toBe(true);
        expect(mockDismissTo).toHaveBeenCalledWith("/(app)");
    }

    test("an install migrated from an earlier version: replays, keeps its record, still no first-on toast", async () => {
        resetOnboardingSessionForTests();
        expect(await recordEarlierInstallOnboarding()).toBe(true);
        const before = await firstLaunchKeys();

        await replayToHome();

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

        await replayToHome();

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

    test("Android Back steps back through the pages; on Welcome it returns to Settings without the tour", async () => {
        const { back, restore } = captureBackHandlers();
        try {
            const r = await mount();
            await toPrivacy(r);
            expect(await back()).toBe(true);
            expect(title(r)).toBe("What is Conduit?");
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

test("the pager waits for the notification status: no pager while pending, then 3 (granted) or 4 (undetermined) — in the same space", async () => {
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

    // Resolved granted: Stay up to date will be skipped → 3 pages.
    mockPermission = "GRANTED";
    await act(async () => renderer!.update(tree()));
    expect(pending()).toHaveLength(0);
    expect(dots(r)).toBe("Page 1 of 3");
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

    // Resolved undetermined → 4 pages.
    mockPermission = "NOT_GRANTED_CAN_ASK";
    await act(async () => renderer!.update(tree()));
    expect(dots(r)).toBe("Page 1 of 4");
});

test("a failed notification check still shows the pager (4 pages)", async () => {
    mockPermission = undefined;
    mockPermissionError = true;
    const r = await mount();
    expect(dots(r)).toBe("Page 1 of 4");
});
