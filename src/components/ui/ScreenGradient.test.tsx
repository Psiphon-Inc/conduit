import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppSkinPreview } from "@/src/appearance/AppAppearance";
import { APP_SKINS } from "@/src/appearance/appSkins";
import { ScreenGradient } from "@/src/components/ui/ScreenGradient";

async function renderGradient(element: React.ReactElement) {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(element);
    });
    if (!renderer) throw new Error("ScreenGradient did not mount");
    const props = renderer.root.findByType(LinearGradient).props;
    await act(async () => renderer?.unmount());
    return props;
}

test.each(Object.values(APP_SKINS))(
    "$id backdrop paints the skin's screen gradient bottom → top at its locations",
    async (skin) => {
        const props = await renderGradient(
            <AppSkinPreview skinId={skin.id}>
                <ScreenGradient />
            </AppSkinPreview>,
        );
        expect(props.colors).toEqual(skin.screenGradient);
        expect(props.locations).toEqual(skin.screenGradientLocations);
        expect(props.start).toEqual({ x: 0, y: 1 });
        expect(props.end).toEqual({ x: 0, y: 0 });
        expect(props.pointerEvents).toBe("none");
        expect(props.style).toBe(StyleSheet.absoluteFill);
        // The web APCA floor keys on this marker (visual/lib.mjs).
        expect(props.testID).toBe(`sub-page-backdrop-${skin.id}`);
    },
);

test("an explicit skin overrides the active one (appearance crossfade)", async () => {
    const props = await renderGradient(
        <AppSkinPreview skinId="current">
            <ScreenGradient
                skin={APP_SKINS["classic-dark"]}
                fill="window"
                testID="appearance-crossfade-backdrop"
            />
        </AppSkinPreview>,
    );
    expect(props.colors).toEqual(APP_SKINS["classic-dark"].screenGradient);
    expect(props.locations).toEqual(
        APP_SKINS["classic-dark"].screenGradientLocations,
    );
    expect(props.testID).toBe("appearance-crossfade-backdrop");
    expect(props.style).toMatchObject({ position: "absolute" });
    expect(props.style.width).toBeGreaterThan(0);
});
