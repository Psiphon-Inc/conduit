import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet, useWindowDimensions } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import type { AppSkinTokens } from "@/src/appearance/appSkins";
import { CardBlurTarget } from "@/src/components/ui/GlassCardBlur";

/**
 * Sub-page backdrop: `skin.screenGradient` bottom → top at
 * `skin.screenGradientLocations` (light: the Home sky under a 40% white
 * veil). Rendered absolutely behind the page content.
 *
 * `fill="window"` sizes it to the window from the parent's top-left (the
 * Settings/Account/Personal Pairing geometry, so the backdrop does not
 * rescale when the page's own frame changes); `"container"` fills the parent.
 * `skin` overrides the active skin (the appearance crossfade paints the
 * previous skin). The default `testID` is `sub-page-backdrop-<skin id>`: the
 * web verifiers grant text drawn straight on `sub-page-backdrop-current` the
 * accepted APCA floor (`visual/lib.mjs`, `app-appearance.md`).
 *
 * Inside a `CardBlurScope` on native it is also the glass cards' blur
 * target (`CardBlurTarget`, same geometry); on web it renders alone.
 */
export function ScreenGradient({
    fill = "container",
    skin: skinOverride,
    testID,
}: {
    readonly fill?: "container" | "window";
    readonly skin?: AppSkinTokens;
    readonly testID?: string;
}) {
    const { skin: activeSkin } = useAppAppearance();
    const window = useWindowDimensions();
    const skin = skinOverride ?? activeSkin;
    const style =
        fill === "window"
            ? ({
                  position: "absolute",
                  width: window.width,
                  height: window.height,
              } as const)
            : StyleSheet.absoluteFill;
    return (
        <CardBlurTarget style={style}>
            <LinearGradient
                testID={testID ?? `sub-page-backdrop-${skin.id}`}
                pointerEvents="none"
                style={style}
                start={{ x: 0, y: 1 }}
                end={{ x: 0, y: 0 }}
                colors={skin.screenGradient}
                locations={skin.screenGradientLocations}
            />
        </CardBlurTarget>
    );
}
