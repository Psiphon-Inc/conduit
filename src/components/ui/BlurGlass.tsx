import { BlurTargetView, BlurView } from "expo-blur";
import React from "react";
import {
    AccessibilityInfo,
    PixelRatio,
    Platform,
    StyleSheet,
    View,
    type ViewProps,
    type ViewStyle,
} from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { androidBlurProps } from "@/src/components/ui/blurMapping";

const BlurTargetContext = React.createContext<
    React.RefObject<View | null> | undefined
>(undefined);

/** Mount content before sibling glass overlays; never include the blur in its own target. */
export function BlurGlassScope({
    children,
    overlay,
}: {
    readonly children: React.ReactNode;
    readonly overlay: React.ReactNode;
}) {
    const target = React.useRef<View>(null);
    return (
        <BlurTargetContext.Provider value={target}>
            <BlurTargetView ref={target} style={{ flex: 1 }}>
                {children}
            </BlurTargetView>
            {overlay}
        </BlurTargetContext.Provider>
    );
}

/** Live reduce transparency preference, including browsers that expose the media query. */
export function useReduceTransparency(): boolean {
    const [reduced, setReduced] = React.useState(false);
    React.useEffect(() => {
        let current = true;
        void AccessibilityInfo.isReduceTransparencyEnabled?.()
            .then((value) => {
                if (current) setReduced(value);
            })
            .catch(() => {});
        const subscription = AccessibilityInfo.addEventListener(
            "reduceTransparencyChanged",
            setReduced,
        );
        const media =
            Platform.OS === "web" &&
            typeof window !== "undefined" &&
            typeof window.matchMedia === "function"
                ? window.matchMedia("(prefers-reduced-transparency: reduce)")
                : null;
        const update = () => setReduced(media?.matches ?? false);
        if (media) {
            update();
            media.addEventListener("change", update);
        }
        return () => {
            current = false;
            subscription.remove();
            media?.removeEventListener("change", update);
        };
    }, []);
    return reduced;
}

/**
 * Opt-in backdrop blur with separate fill and half-pixel gradient rim;
 * GlassSurface stays unchanged. `blurCssPx` is a CSS `blur()` length (=
 * Figma BACKGROUND_BLUR ÷ 2): verbatim `backdrop-filter` on web, and on
 * Android a density-matched, tint-free expo-blur radius (`blurMapping.ts`),
 * so blur ⊕ `fill` is exactly the token fill. `markerProps` are spread on
 * the root view (e.g. the web APCA marker of the nav glass).
 */
export function BlurGlass({
    blurCssPx,
    fill,
    opaqueFill,
    border,
    radius = 28,
    style,
    children,
    testID,
    markerProps,
}: {
    readonly blurCssPx: number;
    readonly fill: string;
    readonly opaqueFill: string;
    readonly border: readonly [string, string, ...string[]];
    readonly radius?: number;
    readonly style?: ViewStyle;
    readonly children?: React.ReactNode;
    readonly testID?: string;
    readonly markerProps?: ViewProps;
}) {
    const target = React.useContext(BlurTargetContext);
    const { skin } = useAppAppearance();
    const reduced = useReduceTransparency();
    const gradientId = React.useId().replace(/:/g, "");
    const [size, setSize] = React.useState({ width: 0, height: 0 });
    const opaque =
        reduced ||
        (Platform.OS === "android" &&
            (Number(Platform.Version) < 31 || !target));
    const webBackdrop: ViewStyle & {
        backdropFilter: string;
        WebkitBackdropFilter: string;
    } = {
        ...StyleSheet.absoluteFill,
        backdropFilter: `blur(${blurCssPx}px)`,
        WebkitBackdropFilter: `blur(${blurCssPx}px)`,
    };
    const android = androidBlurProps(blurCssPx, PixelRatio.get());
    return (
        <View
            {...markerProps}
            testID={testID}
            style={style}
            onLayout={(event) => setSize(event.nativeEvent.layout)}
        >
            <View
                pointerEvents="none"
                style={[
                    StyleSheet.absoluteFill,
                    { borderRadius: radius, overflow: "hidden" },
                ]}
            >
                {!opaque &&
                    (Platform.OS === "web" ? (
                        <View style={webBackdrop} />
                    ) : (
                        <BlurView
                            style={StyleSheet.absoluteFill}
                            intensity={android.intensity}
                            blurReductionFactor={android.blurReductionFactor}
                            tint={
                                skin.navigationMode === "dark"
                                    ? "dark"
                                    : "default"
                            }
                            blurMethod="dimezisBlurViewSdk31Plus"
                            blurTarget={target}
                        />
                    ))}
                <View
                    style={[
                        StyleSheet.absoluteFill,
                        { backgroundColor: opaque ? opaqueFill : fill },
                    ]}
                />
            </View>
            {size.width > 0 && (
                <Svg
                    pointerEvents="none"
                    width={size.width}
                    height={size.height}
                    style={StyleSheet.absoluteFill}
                >
                    <Defs>
                        <LinearGradient
                            id={gradientId}
                            x1="0"
                            y1="0"
                            x2="1"
                            y2="1"
                        >
                            {border.map((color, index) => (
                                <Stop
                                    key={index}
                                    offset={index / (border.length - 1)}
                                    stopColor={color}
                                />
                            ))}
                        </LinearGradient>
                    </Defs>
                    <Rect
                        x={0.25}
                        y={0.25}
                        width={size.width - 0.5}
                        height={size.height - 0.5}
                        rx={radius}
                        fill="none"
                        stroke={`url(#${gradientId})`}
                        strokeWidth={0.5}
                    />
                </Svg>
            )}
            {children}
        </View>
    );
}
