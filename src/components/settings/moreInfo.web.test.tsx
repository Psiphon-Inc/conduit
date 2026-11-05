import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { ConduitSettings } from "@/src/components/ConduitSettings.web";
import { ModalProvider } from "@/src/components/ModalStore";
import {
    consumeHomeTourReplay,
    useHomeTourReplayRequested,
} from "@/src/components/onboarding/homeTourReplay";
import { LEARN_MORE_URL } from "@/src/constants";
import i18nService from "@/src/i18n/i18n";

// Web More Info keeps opening Learn more;
// the onboarding replay and the Home tour are native only.
const mockPush = jest.fn();
const mockDismissTo = jest.fn();
jest.mock("expo-router", () => ({
    useRouter: () => ({ push: mockPush, dismissTo: mockDismissTo }),
    usePathname: () => "/settings",
    useFocusEffect: () => {},
}));
jest.mock("expo-router/react-navigation", () => ({
    useIsFocused: () => true,
}));
jest.mock("expo-linking", () => ({
    openURL: jest.fn(async () => true),
}));
jest.mock("@/src/components/nav/useRyveAction", () => ({
    useRyveAction: () => ({ onOpenRyve: jest.fn() }),
}));
jest.mock("@/src/hosted/experience/hooks", () => ({
    useHostedExperienceInitialSessionResolved: () => true,
    useHostedExperienceSnapshotBootstrapPending: () => false,
    useHostedExperienceState: () => ({
        authPhase: "signed-out",
        entitlementSnapshot: null,
    }),
}));
jest.mock("@/src/components/ConduitActionsContext", () => ({
    useConduitActions: () => ({ isPersonalPairingPreparing: false }),
}));
jest.mock("@/src/components/WebAddToHomeScreenPrompt.web", () => ({
    AddToHomeScreenSettingsIcon: () => null,
    WebAddToHomeScreenModal: () => null,
    useIsIOSWebDevice: () => false,
    useIsWebAppStandalone: () => false,
}));
jest.mock("@/src/sound", () => ({
    playSound: jest.fn(),
    setSoundEnabled: jest.fn(),
    useSoundEnabled: () => true,
}));

beforeAll(() => i18nService.initI18n());

test("web More Info opens Learn more, never the onboarding replay or a Home tour replay", async () => {
    consumeHomeTourReplay();
    let requested = false;
    function Probe() {
        requested = useHomeTourReplayRequested();
        return null;
    }
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
    let renderer: ReactTestRenderer | null = null;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <ModalProvider>
                    <ConduitSettings inline />
                    <Probe />
                </ModalProvider>
            </QueryClientProvider>,
        );
    });
    const row = renderer!.root.findAll(
        (node) =>
            node.props.testID === "settings-more-info" &&
            typeof node.props.onPress === "function",
    )[0];
    expect(row.props.accessibilityRole).toBe("link");
    await act(async () => row.props.onPress());
    expect(Linking.openURL).toHaveBeenCalledWith(LEARN_MORE_URL);
    expect(mockDismissTo).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
    expect(requested).toBe(false);
    await act(async () => renderer!.unmount());
    client.clear();
});
