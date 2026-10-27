import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { Animated, Platform, StyleSheet } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import type { AppSkinTokens } from "@/src/appearance/appSkins";
import {
    appearanceCrossfadeMs,
    isSnapshotTransitionActive,
} from "@/src/appearance/appearanceTransition";
import { useReducedMotionPreference } from "@/src/hooks";

/**
 * Whole-app appearance crossfade without a snapshot dependency: when the
 * resolved skin changes (Settings › Appearance or live Match system), the
 * previous skin's screen gradient is laid over the new paint at full opacity
 * in the same frame and fades out over 300ms (Reduce Motion 150ms). It never
 * intercepts input. Skipped while a web View Transition crossfades real
 * snapshots of the old and new frames instead.
 */
export function AppearanceCrossfade() {
    const { skin } = useAppAppearance();
    const reducedMotion = useReducedMotionPreference();
    const previous = React.useRef(skin);
    const opacity = React.useRef(new Animated.Value(0)).current;
    const [fading, setFading] = React.useState<AppSkinTokens | null>(null);

    React.useLayoutEffect(() => {
        const from = previous.current;
        if (from === skin) return;
        previous.current = skin;
        if (isSnapshotTransitionActive()) return;
        opacity.stopAnimation();
        opacity.setValue(1);
        setFading(from);
        const animation = Animated.timing(opacity, {
            toValue: 0,
            duration: appearanceCrossfadeMs(reducedMotion),
            useNativeDriver: Platform.OS !== "web",
        });
        animation.start(({ finished }) => {
            if (finished) setFading(null);
        });
        return () => {
            animation.stop();
            setFading(null);
        };
    }, [skin, opacity, reducedMotion]);

    if (!fading) return null;
    return (
        <Animated.View
            testID="appearance-crossfade"
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[StyleSheet.absoluteFill, { opacity }]}
        >
            <LinearGradient
                style={StyleSheet.absoluteFill}
                start={{ x: 0, y: 1 }}
                end={{ x: 0, y: 0 }}
                colors={fading.screenGradient}
                locations={[0.08, 0.19, 0.33, 0.78]}
            />
        </Animated.View>
    );
}
