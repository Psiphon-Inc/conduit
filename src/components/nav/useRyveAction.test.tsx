import * as Linking from "expo-linking";
import { Platform, Pressable } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { useRyveAction } from "@/src/components/nav/useRyveAction";
import { getRyveInstallUrl } from "@/src/components/ryveClaim";

const mockLocal = jest.fn();
const mockHosted = jest.fn();
const mockModal = jest.fn();
let mockClaim: { version: number; key: string } | undefined;
jest.mock("@/src/components/RyveCallToAction", () => ({
    useOpenLocalRyve: () => mockLocal,
}));
jest.mock("@/src/components/ConduitActionsContext", () => ({
    useConduitActions: () => ({
        openRyveClaimModal: mockHosted,
        hostedRyveClaim: mockClaim,
    }),
}));
jest.mock("@/src/components/ModalStore", () => ({
    useModal: () => ({ openModal: mockModal }),
}));
jest.mock("expo-linking", () => ({ openURL: jest.fn(async () => {}) }));
jest.mock("react-i18next", () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

function Trigger() {
    const { onOpenRyve } = useRyveAction();
    return <Pressable testID="launch" onPress={onOpenRyve} />;
}

test("OAT invokes existing local/hosted handoff, or web install page without fabricating a claim", async () => {
    const os = Platform.OS;
    let renderer!: ReactTestRenderer;
    try {
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "android",
        });
        await act(async () => {
            renderer = create(<Trigger />);
        });
        const open = async () => {
            await act(async () =>
                renderer.root.findByProps({ testID: "launch" }).props.onPress(),
            );
        };
        await open();
        expect(mockLocal).toHaveBeenCalledTimes(1);
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "web",
        });
        mockClaim = { version: 1, key: "a".repeat(86) };
        await act(async () => renderer.update(<Trigger />));
        await open();
        expect(mockHosted).toHaveBeenCalledWith(mockClaim);
        mockClaim = undefined;
        await act(async () => renderer.update(<Trigger />));
        await open();
        expect(Linking.openURL).toHaveBeenCalledWith(getRyveInstallUrl("web"));
        jest.mocked(Linking.openURL).mockRejectedValueOnce(
            new Error("Cannot open"),
        );
        await open();
        expect(mockModal).toHaveBeenCalledTimes(1);
        expect(mockHosted).toHaveBeenCalledTimes(1);
    } finally {
        await act(async () => renderer?.unmount());
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: os,
        });
    }
});
