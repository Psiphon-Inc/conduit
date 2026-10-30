import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import { BackHandler, Platform, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import OnboardingScreen from "@/src/app/(app)/onboarding";
import { ONBOARDING_STATE_KEY } from "@/src/components/onboarding/onboardingState";
import { ASYNCSTORAGE_HAS_ONBOARDED_KEY } from "@/src/constants";
import i18nService from "@/src/i18n/i18n";

const mockReplace = jest.fn();
jest.mock("expo-router", () => ({
    useRouter: () => ({ replace: mockReplace }),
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

test("Android Back returns to the previous page, and leaves Welcome to the system", async () => {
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
        spy.mockRestore();
    }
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
