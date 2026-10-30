import { BlurTargetView, BlurView } from "expo-blur";
import { Platform, View } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { APP_SKINS, type AppSkinId } from "@/src/appearance/appSkins";
import {
    CARD_BACKDROP_BLUR_ENABLED,
    CardBlurScope,
    useGlassCardSurface,
} from "@/src/components/ui/GlassCardBlur";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";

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

test("the kill switch is on and only Classic Light cards blur (Figma 28)", () => {
    expect(CARD_BACKDROP_BLUR_ENABLED).toBe(true);
    expect(APP_SKINS.current.home.cardBackdropBlur).toBe(28);
    expect(APP_SKINS["classic-dark"].home.cardBackdropBlur).toBe(0);
});

test("native light card in a scope blurs the scope's backdrop target under the unchanged fill", async () => {
    const renderer = await render("current", true);
    const target = renderer.root.findByType(BlurTargetView);
    const blur = renderer.root.findByType(BlurView);
    expect(blur.props.intensity).toBe(28);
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

test.each([
    ["no scope", "current", false],
    ["Classic Dark", "classic-dark", true],
] as const)("%s: plain card fill, no blur", async (_, skinId, scoped) => {
    const renderer = await render(skinId, scoped);
    expect(renderer.root.findAllByType(BlurView)).toHaveLength(0);
    expect(
        renderer.root.findByProps({ testID: "card" }).props.style
            .backgroundColor,
    ).toBe(APP_SKINS[skinId].home.cardSurface);
    await act(async () => renderer.unmount());
});

test("Android before 12 keeps the plain fill and mounts no target", async () => {
    const os = Platform.OS;
    const version = Platform.Version;
    Object.defineProperty(Platform, "OS", {
        value: "android",
        configurable: true,
    });
    Object.defineProperty(Platform, "Version", {
        value: 30,
        configurable: true,
    });
    try {
        const renderer = await render("current", true);
        expect(renderer.root.findAllByType(BlurView)).toHaveLength(0);
        expect(renderer.root.findAllByType(BlurTargetView)).toHaveLength(0);
        await act(async () => renderer.unmount());
    } finally {
        Object.defineProperty(Platform, "OS", {
            value: os,
            configurable: true,
        });
        Object.defineProperty(Platform, "Version", {
            value: version,
            configurable: true,
        });
    }
});
