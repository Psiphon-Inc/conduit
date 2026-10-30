import { BlurTargetView, BlurView } from "expo-blur";
import { AccessibilityInfo, PixelRatio, Platform, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { BlurGlass, BlurGlassScope } from "@/src/components/ui/BlurGlass";
import {
    ANDROID_TINTLESS_BLUR_INTENSITY,
    androidBlurRadius,
    expoBlurTintAlpha,
} from "@/src/components/ui/blurMapping";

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
    const ratio = jest.spyOn(PixelRatio, "get").mockReturnValue(2.625);
    let renderer!: ReactTestRenderer;
    try {
        await act(async () => {
            renderer = create(
                <BlurGlassScope
                    overlay={
                        <BlurGlass
                            blurCssPx={10}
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
        // Nav pill: Figma blur 20 = CSS 10px → σ 10 dp, tint-free.
        expect(blur.props).toMatchObject({
            intensity: ANDROID_TINTLESS_BLUR_INTENSITY,
            blurMethod: "dimezisBlurViewSdk31Plus",
        });
        expect(blur.props.blurReductionFactor).toBeCloseTo(
            ANDROID_TINTLESS_BLUR_INTENSITY / androidBlurRadius(10, 2.625),
            6,
        );
        expect(
            (0.57735 * 4 * androidBlurRadius(10, 2.625) + 0.5) / 2.625,
        ).toBeCloseTo(10, 6);
        expect(expoBlurTintAlpha(blur.props.intensity)).toBe(0);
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
        ratio.mockRestore();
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
            blurCssPx={4}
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
        const dark = renderer.root.findByType(BlurView);
        expect(dark.props.tint).toBe("dark");
        // The dark tint's overlay is also 0 at the tint-free intensity.
        expect(expoBlurTintAlpha(dark.props.intensity, "dark")).toBe(0);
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
