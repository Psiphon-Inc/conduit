import { BlurTargetView, BlurView } from "expo-blur";
import React from "react";
import {
    PixelRatio,
    Platform,
    type StyleProp,
    StyleSheet,
    View,
    type ViewProps,
    type ViewStyle,
} from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useReduceTransparency } from "@/src/components/ui/BlurGlass";
import { androidBlurProps } from "@/src/components/ui/blurMapping";
import { webViewStyle } from "@/src/components/ui/webStyle";

/**
 * Kill switch for the glass cards' real backdrop blur. Set to
 * `false` to drop every card blur at once on web and native; cards keep their
 * `home.cardSurface` fill, so text contrast is unchanged either way.
 */
export const CARD_BACKDROP_BLUR_ENABLED = true;

const CardBlurTargetContext = React.createContext<
    React.RefObject<View | null> | undefined
>(undefined);

/**
 * Screen root for glass cards: a `View` that owns the card blur target ref.
 * Inside it, the screen's backdrop (sub-page `ScreenGradient`, Home sky copy
 * plus orb scene) mounts in a `CardBlurTarget`, and the cards — siblings of
 * that target, never inside it — blur it (a Dimezis BlurView may not sit in
 * the BlurTarget it samples). Retained Stack screens each own their scope.
 * A removed screen's target keeps painting while it fades out only with
 * `patches/expo-blur+57.0.3.patch`, which needs expo-blur built from source
 * (package.json `expo.autolinking.android.buildFromSource`, not the prebuilt
 * AAR); without it its cards sample nothing and flash the dark window
 * background.
 */
export function CardBlurScope({ children, ...props }: ViewProps) {
    const target = React.useRef<View>(null);
    return (
        <CardBlurTargetContext.Provider value={target}>
            <View {...props}>{children}</View>
        </CardBlurTargetContext.Provider>
    );
}

/**
 * True when native card blur can run: the switch is on and the platform is
 * Android 12+ (Dimezis RenderEffect path, as the nav). Web blurs with CSS
 * `backdrop-filter` instead and never mounts a target. iOS keeps the plain
 * fill: UIVisualEffectView's intensity has no σ we can match to Figma, and
 * its material tint would break the exact 40% composite.
 */
function nativeCardBlurSupported(): boolean {
    if (!CARD_BACKDROP_BLUR_ENABLED) return false;
    return Platform.OS === "android" && Number(Platform.Version) >= 31;
}

/** True when this scope's `CardBlurTarget` mounts a native blur target. */
export function useCardBlurTargetActive(): boolean {
    const target = React.useContext(CardBlurTargetContext);
    return Boolean(target) && nativeCardBlurSupported();
}

/**
 * The backdrop the cards blur. On native with card blur available inside a
 * `CardBlurScope` it is an expo-blur `BlurTargetView` (nested in the app's
 * nav target, which Dimezis allows); elsewhere it renders its children
 * without a wrapper, so the web DOM (and the APCA backdrop classifier, which
 * expects the `ScreenGradient` marker as a direct child) is unchanged.
 */
export function CardBlurTarget({
    style,
    children,
}: {
    readonly style?: StyleProp<ViewStyle>;
    readonly children: React.ReactNode;
}) {
    const target = React.useContext(CardBlurTargetContext);
    if (!target || !nativeCardBlurSupported()) return <>{children}</>;
    return (
        <BlurTargetView ref={target} pointerEvents="none" style={style}>
            {children}
        </BlurTargetView>
    );
}

/**
 * Paint for one glass card. `surfaceStyle` goes on the card view (the one
 * carrying `glassCardMarker`); `backdrop` is rendered as its first child.
 *
 * - Web: the card keeps its `cardSurface` fill and adds CSS
 *   `backdrop-filter: blur(<cardBackdropBlurCssPx>px)`; `backdrop` is null.
 * - Android 12+ with blur: the card view is transparent and `backdrop`
 *   stacks a tint-free expo-blur `BlurView` (σ matched to the CSS length,
 *   `androidBlurProps` in `blurMapping.ts`) sampling the scope's target under the same
 *   `cardSurface` fill, clipped to `radius`: exactly 40% white over the blur.
 * - Otherwise (switch off, Reduce Transparency, Android < 12, iOS, Classic
 *   Dark's 0, no scope): the plain fill.
 *
 * The fill token never changes, so APCA (measured on web, computed without
 * blur on native) is conservative: blur only averages the backdrop.
 */
export function useGlassCardSurface(radius: number): {
    readonly surfaceStyle: ViewStyle;
    readonly backdrop: React.ReactNode;
} {
    const { skin } = useAppAppearance();
    const target = React.useContext(CardBlurTargetContext);
    const reduced = useReduceTransparency();
    const blur = CARD_BACKDROP_BLUR_ENABLED
        ? skin.home.cardBackdropBlurCssPx
        : 0;
    const fill = skin.home.cardSurface;
    if (Platform.OS === "web") {
        return {
            surfaceStyle: {
                backgroundColor: fill,
                ...(blur > 0 && !reduced
                    ? webViewStyle({
                          backdropFilter: `blur(${blur}px)`,
                          WebkitBackdropFilter: `blur(${blur}px)`,
                      })
                    : null),
            },
            backdrop: null,
        };
    }
    if (blur <= 0 || reduced || !target || !nativeCardBlurSupported())
        return { surfaceStyle: { backgroundColor: fill }, backdrop: null };
    const android = androidBlurProps(blur, PixelRatio.get());
    return {
        surfaceStyle: { backgroundColor: "transparent" },
        backdrop: (
            <View
                pointerEvents="none"
                style={[
                    StyleSheet.absoluteFill,
                    { borderRadius: radius, overflow: "hidden" },
                ]}
            >
                <BlurView
                    style={StyleSheet.absoluteFill}
                    intensity={android.intensity}
                    blurReductionFactor={android.blurReductionFactor}
                    // At intensity 0.5 the default tint's overlay is 0.
                    tint="default"
                    blurMethod="dimezisBlurViewSdk31Plus"
                    blurTarget={target}
                />
                <View
                    style={[StyleSheet.absoluteFill, { backgroundColor: fill }]}
                />
            </View>
        ),
    };
}
