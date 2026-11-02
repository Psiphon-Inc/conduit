/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */
import React from "react";
import {
    type LayoutChangeEvent,
    Platform,
    type StyleProp,
    StyleSheet,
    View,
    type ViewStyle,
} from "react-native";
import Animated, { type AnimatedStyle } from "react-native-reanimated";

import { webViewStyle } from "@/src/components/ui/webStyle";

function fadeIn(ms: number): ViewStyle {
    return webViewStyle({
        animationKeyframes: [{ "0%": { opacity: 0 }, "100%": { opacity: 1 } }],
        animationDuration: `${ms}ms`,
        animationTimingFunction: "ease-out",
    });
}

/**
 * Web fades as CSS keyframes (react-native-web compiles `animationKeyframes`
 * only in `StyleSheet.create`). An animated inline `opacity` — even settled
 * at 1 — leaves Chrome treating the element as a backdrop root, which turns
 * the callout's backdrop blur off; a finished CSS animation leaves nothing
 * behind.
 */
export const WEB_FADE_IN =
    Platform.OS === "web"
        ? StyleSheet.create({ ms150: fadeIn(150), ms200: fadeIn(200) })
        : null;

/**
 * A view that fades: Reanimated (`nativeStyle`) on native, a plain view with
 * a CSS style (`webStyle`) on web — Reanimated's web views drop compiled
 * class styles such as keyframes.
 */
export function FadeView({
    style,
    webStyle,
    nativeStyle,
    children,
    testID,
    onLayout,
    pointerEvents,
}: {
    readonly style: StyleProp<ViewStyle>;
    readonly webStyle?: StyleProp<ViewStyle>;
    readonly nativeStyle: AnimatedStyle<ViewStyle>;
    readonly children?: React.ReactNode;
    readonly testID?: string;
    readonly onLayout?: (event: LayoutChangeEvent) => void;
    readonly pointerEvents?: "box-none" | "none" | "box-only" | "auto";
}) {
    if (Platform.OS === "web")
        return (
            <View
                testID={testID}
                onLayout={onLayout}
                pointerEvents={pointerEvents}
                style={[style, webStyle]}
            >
                {children}
            </View>
        );
    return (
        <Animated.View
            testID={testID}
            onLayout={onLayout}
            pointerEvents={pointerEvents}
            style={[style, nativeStyle]}
        >
            {children}
        </Animated.View>
    );
}
