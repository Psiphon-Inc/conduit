import { BlurTargetView, BlurView } from "expo-blur";
import { AccessibilityInfo, Platform, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { BlurGlass, BlurGlassScope } from "@/src/components/ui/BlurGlass";

jest.mock("expo-blur", () => ({
    BlurView: "BlurView",
    BlurTargetView: "BlurTargetView",
}));

test("Android blur targets content only and follows Reduce Transparency", async () => {
    const os = Platform.OS;
    const version = Platform.Version;
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: "android",
    });
    Object.defineProperty(Platform, "Version", {
        configurable: true,
        value: 31,
    });
    const transparency = jest
        .spyOn(AccessibilityInfo, "isReduceTransparencyEnabled")
        .mockResolvedValue(false);
    // Expo's preset already mocks this event adapter; preserve its subscription implementation.
    const subscribe = jest.mocked(AccessibilityInfo.addEventListener);
    let renderer!: ReactTestRenderer;
    try {
        await act(async () => {
            renderer = create(
                <BlurGlassScope
                    overlay={
                        <BlurGlass
                            blur={20}
                            fill="translucent"
                            opaqueFill="opaque"
                            border={["white", "white"]}
                        >
                            <Text>Nav</Text>
                        </BlurGlass>
                    }
                >
                    <Text>Content</Text>
                </BlurGlassScope>,
            );
        });
        const blur = renderer.root.findByType(BlurView);
        expect(blur.props).toMatchObject({
            intensity: 20,
            blurReductionFactor: 1,
            blurMethod: "dimezisBlurViewSdk31Plus",
        });
        expect(blur.props.blurTarget).toBeDefined();
        expect(
            renderer.root.findByType(BlurTargetView).findAllByType(BlurView),
        ).toHaveLength(0);
        // Jest exposes only AccessibilityInfo's final overload, not the boolean event overload.
        const calls = subscribe.mock.calls as unknown as Array<
            [string, (enabled: boolean) => void]
        >;
        const listener = calls.find(
            ([event]) => event === "reduceTransparencyChanged",
        )?.[1];
        expect(listener).toBeDefined();
        await act(async () => listener?.(true));
        expect(renderer.root.findAllByType(BlurView)).toHaveLength(0);
    } finally {
        await act(async () => renderer?.unmount());
        transparency.mockRestore();
        subscribe.mockClear();
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: os,
        });
        Object.defineProperty(Platform, "Version", {
            configurable: true,
            value: version,
        });
    }
});

test("Android dark glass uses dark tint; an absent blur target falls back instead of warning", async () => {
    const os = Platform.OS;
    const version = Platform.Version;
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: "android",
    });
    Object.defineProperty(Platform, "Version", {
        configurable: true,
        value: 31,
    });
    const transparency = jest
        .spyOn(AccessibilityInfo, "isReduceTransparencyEnabled")
        .mockResolvedValue(false);
    let renderer!: ReactTestRenderer;
    const glass = (
        <BlurGlass
            blur={8}
            fill="translucent"
            opaqueFill="opaque"
            border={["white", "white"]}
        />
    );
    try {
        await act(async () => {
            renderer = create(
                <AppSkinPreview skinId="classic-dark">
                    <BlurGlassScope overlay={glass}>
                        <Text>Content</Text>
                    </BlurGlassScope>
                </AppSkinPreview>,
            );
        });
        expect(renderer.root.findByType(BlurView).props.tint).toBe("dark");
        await act(async () =>
            renderer.update(
                <AppSkinPreview skinId="classic-dark">{glass}</AppSkinPreview>,
            ),
        );
        expect(renderer.root.findAllByType(BlurView)).toHaveLength(0);
    } finally {
        await act(async () => renderer?.unmount());
        transparency.mockRestore();
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: os,
        });
        Object.defineProperty(Platform, "Version", {
            configurable: true,
            value: version,
        });
    }
});
