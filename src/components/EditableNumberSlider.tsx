/*
 * Copyright (c) 2024, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import React, { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { LayoutChangeEvent, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
    clamp,
    runOnJS,
    useAnimatedReaction,
    useAnimatedStyle,
    useDerivedValue,
    useSharedValue,
} from "react-native-reanimated";

import {
    useAppAppearance,
    useAppearanceStyles,
} from "@/src/appearance/AppAppearance";
import { AnimatedText } from "@/src/components/AnimatedText";
import { lineItemStyle, palette } from "@/src/styles";

interface EditableNumberSliderProps {
    label: string;
    originalValue: number;
    /** Controlled preview; restoring this resets the thumb even when the baseline is unchanged. */
    stagedValue?: number;
    min: number;
    max: number;
    units?: string;
    style?: any;
    onChange: (newValue: number) => Promise<void>;
    /** Optional release action; onChange remains live drag feedback only. */
    onCommit?: (newValue: number) => void;
    scrollRef: RefObject<any>;
}

export function sliderFillWidth(
    thumbCenterX: number,
    trackLeft: number,
    trackWidth: number,
): number {
    "worklet";
    return Math.max(0, Math.min(trackWidth, thumbCenterX - trackLeft));
}

export function EditableNumberSlider({
    label,
    originalValue,
    stagedValue = originalValue,
    min,
    max,
    units = "",
    style = lineItemStyle,
    onChange,
    onCommit,
    scrollRef,
}: EditableNumberSliderProps) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { i18n } = useTranslation();
    const isRTL = i18n.dir() === "rtl" ? true : false;

    const value = useSharedValue(stagedValue);
    const displayText = useDerivedValue(() => {
        const changed = value.value === originalValue ? " " : "*";
        return `${value.value}` + changed;
    });

    const canvasSize = useSharedValue({ width: 0, height: 0 });

    const onSliderLayout = React.useCallback(
        (event: LayoutChangeEvent) => {
            const { width, height } = event.nativeEvent.layout;
            if (
                width > 0 &&
                height > 0 &&
                (canvasSize.value.width !== width ||
                    canvasSize.value.height !== height)
            ) {
                canvasSize.value = { width, height };
            }
        },
        [canvasSize],
    );

    // The circle to slide
    const circleR = useDerivedValue(() => {
        return canvasSize.value.height / 4;
    });
    const usableWidth = useDerivedValue(() => {
        return canvasSize.value.width - circleR.value * 2;
    });
    const prevCircleCxPct = useSharedValue(0);
    const dragging = useSharedValue(false);
    const controlledPreview = useSharedValue({ stagedValue, min, max });
    const circleCxPct = useSharedValue(
        ((stagedValue - min) / (max - min)) * 100,
    );

    React.useEffect(() => {
        controlledPreview.value = { stagedValue, min, max };
    }, [controlledPreview, max, min, stagedValue]);
    useAnimatedReaction(
        () => ({ ...controlledPreview.value, dragging: dragging.value }),
        (preview) => {
            // Keep the continuous finger position during drag. Rounded JS preview
            // echoes (or delayed props) must not snap the thumb to a numeric step.
            if (preview.dragging) return;
            const range = preview.max - preview.min;
            const clamped = Math.min(
                preview.max,
                Math.max(preview.min, preview.stagedValue),
            );
            value.value = range <= 0 ? preview.min : clamped;
            circleCxPct.value =
                range <= 0 ? 0 : ((clamped - preview.min) / range) * 100;
        },
    );

    const circleCx = useDerivedValue(() => {
        // offset circleX by 2x circleR so that it fits nicely in the bar
        const effectiveUsableWidth = usableWidth.value - circleR.value * 2;
        const newValue =
            circleR.value * 2 +
            (circleCxPct.value / 100) * effectiveUsableWidth;
        return newValue;
    });

    const trackStyle = useAnimatedStyle(() => {
        const height = circleR.value * 2;
        return {
            position: "absolute" as const,
            left: circleR.value,
            top: canvasSize.value.height / 4,
            width: usableWidth.value,
            height,
            borderRadius: circleR.value,
            backgroundColor: skin.strongSurface,
            borderWidth: 1,
            borderColor: skin.mutedText,
            overflow: "hidden" as const,
        };
    }, [canvasSize, circleR, usableWidth, skin]);

    // The filled portion clips a full-width gradient to the thumb position.
    const filledClipStyle = useAnimatedStyle(
        () => ({
            width: sliderFillWidth(
                circleCx.value,
                circleR.value,
                usableWidth.value,
            ),
        }),
        [circleCx, circleR, usableWidth],
    );
    const filledGradientStyle = useAnimatedStyle(
        () => ({ width: usableWidth.value }),
        [usableWidth],
    );

    const thumbStyle = useAnimatedStyle(() => {
        const radius = circleR.value;
        return {
            position: "absolute" as const,
            left: circleCx.value - radius,
            top: canvasSize.value.height / 2 - radius,
            width: radius * 2,
            height: radius * 2,
            borderRadius: radius,
            backgroundColor: skin.background,
            borderWidth: 1,
            borderColor: skin.accent,
        };
    }, [canvasSize, circleCx, circleR, skin]);

    const sliderGesture = Gesture.Pan()
        .blocksExternalGesture(scrollRef)
        .minDistance(0)
        .onStart(() => {
            dragging.value = true;
            runOnJS(Haptics.impactAsync)(Haptics.ImpactFeedbackStyle.Soft);
            prevCircleCxPct.value = circleCxPct.value;
        })
        .onUpdate((event) => {
            if (usableWidth.value <= 0 || max <= min) return;
            const rtl = isRTL ? -1 : 1;
            const newCircleCxPct = clamp(
                prevCircleCxPct.value +
                    ((rtl * event.translationX) / usableWidth.value) * 100,
                0,
                100,
            );
            circleCxPct.value = newCircleCxPct;
            value.value =
                min + Math.round((newCircleCxPct / 100) * (max - min));
            runOnJS(onChange)(value.value);
        })
        .onEnd((_event, success) => {
            if (success && onCommit) runOnJS(onCommit)(value.value);
        })
        .onFinalize(() => {
            dragging.value = false;
        });

    return (
        <View style={[...style, ss.flex, ss.justifySpaceBetween]}>
            <Text style={[ss.bodyFont, ss.blackText]}>{label}</Text>
            <View style={[ss.row, ss.flex, { maxWidth: 180 }]}>
                <View
                    onLayout={onSliderLayout}
                    style={[ss.flex, isRTL ? { transform: "scaleX(-1)" } : {}]}
                >
                    <Animated.View style={trackStyle}>
                        <Animated.View
                            style={[
                                StyleSheet.absoluteFill,
                                { overflow: "hidden" },
                                filledClipStyle,
                            ]}
                        >
                            <Animated.View
                                style={[
                                    { height: "100%" },
                                    filledGradientStyle,
                                ]}
                            >
                                <LinearGradient
                                    style={StyleSheet.absoluteFill}
                                    start={{ x: 0, y: 0.5 }}
                                    end={{ x: 1, y: 0.5 }}
                                    colors={[
                                        palette.mauve,
                                        palette.peachyMauve,
                                        palette.peach,
                                    ]}
                                />
                            </Animated.View>
                        </Animated.View>
                    </Animated.View>
                    <Animated.View style={thumbStyle} />
                    <GestureDetector gesture={sliderGesture}>
                        <Animated.View style={StyleSheet.absoluteFill} />
                    </GestureDetector>
                </View>
                <View style={[ss.row, ss.alignCenter]}>
                    <View style={[ss.row, ss.alignCenter, ss.nogap]}>
                        <View
                            style={[
                                ss.circle38,
                                ss.justifyCenter,
                                ss.alignCenter,
                            ]}
                        >
                            <AnimatedText
                                text={displayText}
                                fontFamily={ss.boldFont.fontFamily}
                                fontSize={ss.boldFont.fontSize}
                                color={skin.text}
                            />
                        </View>
                        <Text style={[ss.bodyFont, ss.blackText]}>{units}</Text>
                    </View>
                </View>
            </View>
        </View>
    );
}
