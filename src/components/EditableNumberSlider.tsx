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

/** Stacked (Home) slider geometry: 24px gesture row, 10px track, 20px thumb. */
const STACKED_HEIGHT = 24;
const STACKED_TRACK_HEIGHT = 10;
const STACKED_THUMB_RADIUS = 10;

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
    /** `stacked`: label/value row above a full-width track (Home station settings). */
    layout?: "row" | "stacked";
    /** Stacked layout's right-hand value text, e.g. “Up to 25”, supplied live by the caller. */
    valueLabel?: string;
    disabled?: boolean;
    /**
     * Dim the track (default: `disabled`). Station settings block input for
     * a whole apply but dim only one that lasts, so a quick apply never
     * blinks every track.
     */
    dimmed?: boolean;
    testID?: string;
}

export function sliderFillWidth(
    thumbCenterX: number,
    trackLeft: number,
    trackWidth: number,
): number {
    "worklet";
    return Math.max(0, Math.min(trackWidth, thumbCenterX - trackLeft));
}

/**
 * After a successful release, keep the committed thumb position until the
 * controlled value changes from the echo present at release. A stale echo
 * (one drag update behind) must not snap the thumb or a later commit back.
 */
export function resolveReleasedPreview(
    heldEcho: number | null,
    stagedValue: number,
): { apply: boolean; heldEcho: number | null } {
    "worklet";
    if (heldEcho !== null && stagedValue === heldEcho) {
        return { apply: false, heldEcho };
    }
    return { apply: true, heldEcho: null };
}

export function EditableNumberSlider({
    label,
    originalValue,
    stagedValue = originalValue,
    min,
    max,
    units = "",
    style,
    onChange,
    onCommit,
    scrollRef,
    layout = "row",
    valueLabel,
    disabled = false,
    dimmed = disabled,
    testID,
}: EditableNumberSliderProps) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { i18n } = useTranslation();
    const isRTL = i18n.dir() === "rtl" ? true : false;
    const stacked = layout === "stacked";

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

    // Row layout keeps its original geometry; stacked uses a larger thumb on a thin track.
    const circleR = useDerivedValue(() => {
        return stacked ? STACKED_THUMB_RADIUS : canvasSize.value.height / 4;
    });
    const usableWidth = useDerivedValue(() => {
        return canvasSize.value.width - circleR.value * 2;
    });
    const prevCircleCxPct = useSharedValue(0);
    const dragging = useSharedValue(false);
    const heldEcho = useSharedValue<number | null>(null);
    const controlledPreview = useSharedValue({ stagedValue, min, max });
    const circleCxPct = useSharedValue(
        max > min ? ((stagedValue - min) / (max - min)) * 100 : 0,
    );

    React.useEffect(() => {
        controlledPreview.value = { stagedValue, min, max };
    }, [controlledPreview, max, min, stagedValue]);
    useAnimatedReaction(
        () => ({ ...controlledPreview.value, dragging: dragging.value }),
        (preview, previous) => {
            // Keep the continuous finger position during drag. Rounded JS preview
            // echoes (or delayed props) must not snap the thumb to a numeric step.
            if (preview.dragging) return;
            const rangeChanged =
                previous != null &&
                (previous.min !== preview.min || previous.max !== preview.max);
            const released = rangeChanged
                ? { apply: true, heldEcho: null }
                : resolveReleasedPreview(heldEcho.value, preview.stagedValue);
            heldEcho.value = released.heldEcho;
            if (!released.apply) return;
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
        if (stacked) {
            return (
                circleR.value + (circleCxPct.value / 100) * usableWidth.value
            );
        }
        // offset circleX by 2x circleR so that it fits nicely in the bar
        const effectiveUsableWidth = usableWidth.value - circleR.value * 2;
        const newValue =
            circleR.value * 2 +
            (circleCxPct.value / 100) * effectiveUsableWidth;
        return newValue;
    });

    const trackStyle = useAnimatedStyle(() => {
        if (stacked) {
            return {
                position: "absolute" as const,
                left: 0,
                top: (canvasSize.value.height - STACKED_TRACK_HEIGHT) / 2,
                width: canvasSize.value.width,
                height: STACKED_TRACK_HEIGHT,
                borderRadius: STACKED_TRACK_HEIGHT / 2,
                backgroundColor: skin.home.sliderTrack,
                overflow: "hidden" as const,
            };
        }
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
    }, [canvasSize, circleR, usableWidth, skin, stacked]);

    // The filled portion clips a full-width gradient to the thumb position.
    const filledClipStyle = useAnimatedStyle(
        () => ({
            width: stacked
                ? Math.max(0, circleCx.value)
                : sliderFillWidth(
                      circleCx.value,
                      circleR.value,
                      usableWidth.value,
                  ),
        }),
        [circleCx, circleR, usableWidth, stacked],
    );
    const filledGradientStyle = useAnimatedStyle(
        () => ({
            width: stacked ? canvasSize.value.width : usableWidth.value,
        }),
        [canvasSize, usableWidth, stacked],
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
            backgroundColor: stacked ? skin.home.sliderThumb : skin.background,
            borderWidth: stacked ? 0 : 1,
            borderColor: skin.accent,
            ...(stacked
                ? {
                      shadowColor: "#000000",
                      shadowOpacity: 0.2,
                      shadowRadius: 2,
                      shadowOffset: { width: 0, height: 1 },
                      elevation: 2,
                  }
                : {}),
        };
    }, [canvasSize, circleCx, circleR, skin, stacked]);

    function commitStep(direction: 1 | -1) {
        if (disabled) return;
        const next = Math.max(min, Math.min(max, stagedValue + direction));
        if (next === stagedValue) return;
        void onChange(next);
        onCommit?.(next);
    }

    const sliderGesture = Gesture.Pan()
        .enabled(!disabled)
        .blocksExternalGesture(scrollRef)
        .minDistance(0)
        .onStart(() => {
            dragging.value = true;
            heldEcho.value = null;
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
            if (!success) return;
            // Hold the committed position against the controlled echo present now.
            heldEcho.value = controlledPreview.value.stagedValue;
            if (onCommit) runOnJS(onCommit)(value.value);
        })
        .onFinalize(() => {
            dragging.value = false;
        });

    const track = (
        <View
            testID={testID ? `${testID}-track` : undefined}
            onLayout={onSliderLayout}
            style={[
                stacked
                    ? {
                          height: STACKED_HEIGHT,
                          width: "100%",
                          // Dim only the track (never label text).
                          opacity: dimmed ? 0.45 : 1,
                      }
                    : ss.flex,
                isRTL ? { transform: "scaleX(-1)" } : {},
            ]}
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
                        style={[{ height: "100%" }, filledGradientStyle]}
                    >
                        {stacked ? (
                            <View
                                style={[
                                    StyleSheet.absoluteFill,
                                    { backgroundColor: skin.home.sliderFill },
                                ]}
                            />
                        ) : (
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
                        )}
                    </Animated.View>
                </Animated.View>
            </Animated.View>
            <Animated.View style={thumbStyle} />
            <GestureDetector gesture={sliderGesture}>
                <Animated.View style={StyleSheet.absoluteFill} />
            </GestureDetector>
        </View>
    );

    if (stacked) {
        return (
            <View
                testID={testID}
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel={label}
                accessibilityValue={{
                    min,
                    max,
                    now: stagedValue,
                    text: valueLabel,
                }}
                accessibilityState={{ disabled }}
                accessibilityActions={[
                    { name: "increment" },
                    { name: "decrement" },
                ]}
                onAccessibilityAction={(event) => {
                    if (event.nativeEvent.actionName === "increment")
                        commitStep(1);
                    if (event.nativeEvent.actionName === "decrement")
                        commitStep(-1);
                }}
                style={[{ gap: 12, width: "100%" }, style]}
            >
                <View
                    style={{
                        flexDirection: "row",
                        alignItems: "baseline",
                        justifyContent: "space-between",
                        gap: 12,
                    }}
                >
                    <Text
                        style={{
                            fontFamily: "JuraMedium",
                            fontSize: 15,
                            color: skin.home.text,
                            flexShrink: 1,
                        }}
                    >
                        {label}
                    </Text>
                    <Text
                        testID={testID ? `${testID}-value` : undefined}
                        style={{
                            fontFamily: "JuraMedium",
                            fontSize: 15,
                            color: skin.home.text,
                            textAlign: "right",
                            fontVariant: ["tabular-nums"],
                        }}
                    >
                        {valueLabel}
                    </Text>
                </View>
                {track}
            </View>
        );
    }

    return (
        <View
            style={[
                ...(style ?? lineItemStyle),
                ss.flex,
                ss.justifySpaceBetween,
            ]}
        >
            <Text style={[ss.bodyFont, ss.blackText]}>{label}</Text>
            <View style={[ss.row, ss.flex, { maxWidth: 180 }]}>
                {track}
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
