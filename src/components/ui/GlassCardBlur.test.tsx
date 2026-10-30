import { BlurTargetView, BlurView } from "expo-blur";
import { PixelRatio, Platform, View } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { APP_SKINS, type AppSkinId } from "@/src/appearance/appSkins";
import {
    CARD_BACKDROP_BLUR_ENABLED,
    CardBlurScope,
    useGlassCardSurface,
} from "@/src/components/ui/GlassCardBlur";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";
import {
    ANDROID_TINTLESS_BLUR_INTENSITY as ANDROID_CARD_BLUR_INTENSITY,
    androidBlurProps as androidCardBlurProps,
    androidBlurRadius as androidCardBlurRadius,
    expoBlurTintAlpha as expoBlurDefaultTintAlpha,
} from "@/src/components/ui/blurMapping";

function Card() {
    const card = useGlassCardSurface(24);
    return (
        <View testID="card" style={card.surfaceStyle}>
            {card.backdrop}
        </View>
    );
}

async function render(skinId: AppSkinId, scoped: boolean) {
    let renderer: ReactTestRenderer | undefined;
    const tree = (
        <>
            <ScreenGradient />
            <Card />
        </>
    );
    await act(async () => {
        renderer = create(
            <AppSkinPreview skinId={skinId}>
                {scoped ? <CardBlurScope>{tree}</CardBlurScope> : tree}
            </AppSkinPreview>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    return renderer;
}

/** Runs `body` as Android `version` at `density`, restoring Platform/PixelRatio. */
async function asAndroid(
    version: number,
    density: number,
    body: () => Promise<void>,
) {
    const os = Platform.OS;
    const sdk = Platform.Version;
    const ratio = jest.spyOn(PixelRatio, "get").mockReturnValue(density);
    Object.defineProperty(Platform, "OS", {
        value: "android",
        configurable: true,
    });
    Object.defineProperty(Platform, "Version", {
        value: version,
        configurable: true,
    });
    try {
        await body();
    } finally {
        ratio.mockRestore();
        Object.defineProperty(Platform, "OS", {
            value: os,
            configurable: true,
        });
        Object.defineProperty(Platform, "Version", {
            value: sdk,
            configurable: true,
        });
    }
}

test("the kill switch is on; light cards blur by Figma 28 = CSS 14px, Classic Dark not at all", () => {
    expect(CARD_BACKDROP_BLUR_ENABLED).toBe(true);
    expect(APP_SKINS.current.home.cardBackdropBlurCssPx).toBe(14);
    expect(APP_SKINS["classic-dark"].home.cardBackdropBlurCssPx).toBe(0);
});

// Dimezis multiplies the radius by 4 and HWUI maps radius → σ = 0.57735 r +
// 0.5 px; CSS blur(14px) is σ = 14 dp. Per density, the Android σ must land
// on 14 dp and the default tint must add no white.
test.each([1, 1.5, 2, 2.625, 3, 3.5, 4])(
    "density %d: Android σ equals CSS blur(14px) with no tint overlay",
    (density) => {
        const radius = androidCardBlurRadius(14, density);
        const sigmaPx = 0.57735 * radius * 4 + 0.5;
        expect(sigmaPx / density).toBeCloseTo(14, 6);
        const props = androidCardBlurProps(14, density);
        expect(props.intensity).toBe(ANDROID_CARD_BLUR_INTENSITY);
        expect(props.intensity / props.blurReductionFactor).toBeCloseTo(
            radius,
            6,
        );
        expect(expoBlurDefaultTintAlpha(props.intensity)).toBe(0);
    },
);

test("the mapping was 1.8× too strong on a Pixel 7 and added 12% white", () => {
    // intensity 28, reduction 1: σ = 0.57735 × 112 + 0.5 px at 2.625.
    expect((0.57735 * 28 * 4 + 0.5) / 2.625).toBeCloseTo(24.83, 1);
    expect(expoBlurDefaultTintAlpha(28)).toBeCloseTo(31 / 255, 6);
    expect(androidCardBlurRadius(14, 2.625)).toBeCloseTo(15.697, 2);
});

test("Android 12+ light card in a scope: tint-free blur of the scope's target under exactly the 40% fill", async () => {
    await asAndroid(34, 2.625, async () => {
        const renderer = await render("current", true);
        const target = renderer.root.findByType(BlurTargetView);
        const blur = renderer.root.findByType(BlurView);
        expect(blur.props.intensity).toBe(ANDROID_CARD_BLUR_INTENSITY);
        expect(blur.props.blurReductionFactor).toBeCloseTo(
            ANDROID_CARD_BLUR_INTENSITY / androidCardBlurRadius(14, 2.625),
            6,
        );
        expect(blur.props.tint).toBe("default");
        expect(blur.props.blurMethod).toBe("dimezisBlurViewSdk31Plus");
        // The card is a sibling of the target, never inside it.
        expect(target.findAllByType(BlurView)).toHaveLength(0);
        expect(blur.props.blurTarget.current).not.toBeNull();
        const card = renderer.root.findByProps({ testID: "card" });
        expect(card.props.style.backgroundColor).toBe("transparent");
        const fill = card.findAll(
            (node) =>
                typeof node.type === "string" &&
                node.props.style?.[1]?.backgroundColor ===
                    APP_SKINS.current.home.cardSurface,
        );
        expect(fill.length).toBeGreaterThan(0);
        await act(async () => renderer.unmount());
    });
});

test("iOS keeps the plain 40% fill and mounts no blur target", async () => {
    const renderer = await render("current", true);
    expect(renderer.root.findAllByType(BlurView)).toHaveLength(0);
    expect(renderer.root.findAllByType(BlurTargetView)).toHaveLength(0);
    expect(
        renderer.root.findByProps({ testID: "card" }).props.style
            .backgroundColor,
    ).toBe(APP_SKINS.current.home.cardSurface);
    await act(async () => renderer.unmount());
});

test.each([
    ["no scope", "current", false],
    ["Classic Dark", "classic-dark", true],
] as const)(
    "Android 12+, %s: plain card fill, no blur",
    async (_, skinId, scoped) => {
        await asAndroid(34, 2.625, async () => {
            const renderer = await render(skinId, scoped);
            expect(renderer.root.findAllByType(BlurView)).toHaveLength(0);
            expect(
                renderer.root.findByProps({ testID: "card" }).props.style
                    .backgroundColor,
            ).toBe(APP_SKINS[skinId].home.cardSurface);
            await act(async () => renderer.unmount());
        });
    },
);

test("Android before 12 keeps the plain fill and mounts no target", async () => {
    await asAndroid(30, 2.625, async () => {
        const renderer = await render("current", true);
        expect(renderer.root.findAllByType(BlurView)).toHaveLength(0);
        expect(renderer.root.findAllByType(BlurTargetView)).toHaveLength(0);
        await act(async () => renderer.unmount());
    });
});

test("web: light cards use CSS backdrop-filter blur(14px) on the 40% fill", async () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    try {
        const renderer = await render("current", true);
        const style = renderer.root.findByProps({ testID: "card" }).props.style;
        expect(style.backgroundColor).toBe(APP_SKINS.current.home.cardSurface);
        expect(style.backdropFilter).toBe("blur(14px)");
        expect(style.WebkitBackdropFilter).toBe("blur(14px)");
        await act(async () => renderer.unmount());
    } finally {
        Object.defineProperty(Platform, "OS", {
            value: os,
            configurable: true,
        });
    }
});
