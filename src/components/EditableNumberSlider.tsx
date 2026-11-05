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
import {
    AccessibilityInfo,
    LayoutChangeEvent,
    Platform,
    StyleSheet,
    Text,
    View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
    clamp,
    runOnJS,
    useAnimatedReaction,
    useAnimatedStyle,
    useDerivedValue,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";

import {
    useAppAppearance,
    useAppearanceStyles,
} from "@/src/appearance/AppAppearance";
import { AnimatedText } from "@/src/components/AnimatedText";
import {
    sliderAdjacentStep,
    sliderCeilingIndex,
    sliderDragStep,
    sliderNearestIndex,
    sliderPositionOf,
    sliderStepDots,
    sliderStepValues,
} from "@/src/components/sliderSteps";
import { lineItemStyle, palette } from "@/src/styles";

/** Stacked (Home) slider geometry: 24px gesture row, 10px track, 20px thumb. */
const STACKED_HEIGHT = 24;
const STACKED_TRACK_HEIGHT = 10;
const STACKED_THUMB_RADIUS = 10;
/** Step dot diameter (stacked layout, shown while the thumb is held). */
const STEP_DOT_SIZE = 4;
/** How long the ceiling hint stays after the push ends, so it can be read. */
export const SLIDER_CEILING_HINT_LINGER_MS = 2500;

/** A light tick per step while dragging; none on the web (vibration). */
function stepTick() {
    if (Platform.OS === "web") return;
    Haptics.selectionAsync().catch(() => {});
}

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
     * Selectable values in order, evenly spaced along the track (default:
     * every integer from `min` to `max`). Must start at `min` and end at
     * `max`.
     */
    steps?: readonly number[];
    /**
     * Stacked layout: a labelled notch on the track, e.g. the value used
     * outside a schedule (“Normal: 2”). Also read with the value by screen
     * readers.
     */
    marker?: { readonly value: number; readonly label: string };
    /**
     * Highest selectable value. The track still runs to `max`; the thumb and
     * the adjust actions stop here.
     */
    ceiling?: number;
    /**
     * Stacked layout: shown while the thumb is pushed past `ceiling` (and for
     * a moment after), and announced when an increment is refused there.
     */
    ceilingHint?: string;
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
    steps,
    marker,
    ceiling,
    ceilingHint,
    testID,
}: EditableNumberSliderProps) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { i18n } = useTranslation();
    const isRTL = i18n.dir() === "rtl" ? true : false;
    const stacked = layout === "stacked";
    const stepsKey = steps?.join(",");
    const stepValues = React.useMemo(
        () => sliderStepValues(min, max, steps),
        [min, max, stepsKey],
    );
    const ceilingIndex = sliderCeilingIndex(stepValues, ceiling);
    const ceilingValue = stepValues[ceilingIndex];

    const value = useSharedValue(stagedValue);
    const displayText = useDerivedValue(() => {
        const changed = value.value === originalValue ? " " : "*";
        return `${value.value}` + changed;
    });

    const canvasSize = useSharedValue({ width: 0, height: 0 });
    /** Track width for the JS-positioned dots, marker and its label. */
    const [trackWidth, setTrackWidth] = React.useState(0);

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
            if (width > 0) setTrackWidth(width);
        },
        [canvasSize],
    );

    const [ceilingHintShown, setCeilingHintShown] = React.useState(false);
    const hintTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    React.useEffect(
        () => () => {
            if (hintTimer.current) clearTimeout(hintTimer.current);
        },
        [],
    );
    /** Pushing past the ceiling shows the hint; it lingers after the push. */
    const showCeilingHint = React.useCallback((pushing: boolean) => {
        if (hintTimer.current) clearTimeout(hintTimer.current);
        hintTimer.current = null;
        if (pushing) {
            setCeilingHintShown(true);
            return;
        }
        hintTimer.current = setTimeout(() => {
            hintTimer.current = null;
            setCeilingHintShown(false);
        }, SLIDER_CEILING_HINT_LINGER_MS);
    }, []);

    // Row layout keeps its original geometry; stacked uses a larger thumb on a thin track.
    const circleR = useDerivedValue(() => {
        return stacked ? STACKED_THUMB_RADIUS : canvasSize.value.height / 4;
    });
    const usableWidth = useDerivedValue(() => {
        return canvasSize.value.width - circleR.value * 2;
    });
    const prevCircleCxPct = useSharedValue(0);
    const dragging = useSharedValue(false);
    const pushing = useSharedValue(false);
    const lastIndex = useSharedValue(0);
    const heldEcho = useSharedValue<number | null>(null);
    const controlledPreview = useSharedValue({
        stagedValue,
        min,
        max,
        steps: stepValues,
        ceilingIndex,
    });
    const circleCxPct = useSharedValue(
        Math.min(
            sliderPositionOf(stagedValue, stepValues),
            ceilingIndex / Math.max(1, stepValues.length - 1),
        ) * 100,
    );

    React.useEffect(() => {
        controlledPreview.value = {
            stagedValue,
            min,
            max,
            steps: stepValues,
            ceilingIndex,
        };
    }, [controlledPreview, max, min, stagedValue, stepValues, ceilingIndex]);
    useAnimatedReaction(
        () => ({ ...controlledPreview.value, dragging: dragging.value }),
        (preview, previous) => {
            // Keep the continuous finger position during drag. Rounded JS preview
            // echoes (or delayed props) must not snap the thumb to a numeric step.
            if (preview.dragging) return;
            const rangeChanged =
                previous != null &&
                (previous.min !== preview.min ||
                    previous.max !== preview.max ||
                    previous.steps.length !== preview.steps.length ||
                    previous.ceilingIndex !== preview.ceilingIndex);
            const released = rangeChanged
                ? { apply: true, heldEcho: null }
                : resolveReleasedPreview(heldEcho.value, preview.stagedValue);
            heldEcho.value = released.heldEcho;
            if (!released.apply) return;
            const last = preview.steps.length - 1;
            const highest = preview.steps[preview.ceilingIndex];
            const clamped = Math.min(
                highest,
                Math.max(preview.min, preview.stagedValue),
            );
            value.value = last <= 0 ? preview.min : clamped;
            circleCxPct.value =
                last <= 0 ? 0 : sliderPositionOf(clamped, preview.steps) * 100;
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
        const step = sliderAdjacentStep(
            stagedValue,
            direction,
            stepValues,
            ceilingIndex,
        );
        if (step.blocked && ceilingHint) {
            setCeilingHintShown(true);
            showCeilingHint(false);
            AccessibilityInfo.announceForAccessibility(ceilingHint);
        }
        if (step.value === stagedValue) return;
        void onChange(step.value);
        onCommit?.(step.value);
    }

    const stepCount = stepValues.length;
    const sliderGesture = Gesture.Pan()
        .enabled(!disabled)
        .blocksExternalGesture(scrollRef)
        .minDistance(0)
        .onStart(() => {
            dragging.value = true;
            heldEcho.value = null;
            pushing.value = false;
            lastIndex.value = sliderNearestIndex(value.value, stepValues);
            runOnJS(Haptics.impactAsync)(Haptics.ImpactFeedbackStyle.Soft);
            prevCircleCxPct.value = circleCxPct.value;
        })
        .onUpdate((event) => {
            if (usableWidth.value <= 0 || stepCount <= 1) return;
            const rtl = isRTL ? -1 : 1;
            const finger = clamp(
                prevCircleCxPct.value +
                    ((rtl * event.translationX) / usableWidth.value) * 100,
                0,
                100,
            );
            const step = sliderDragStep(finger / 100, stepCount, ceilingIndex);
            circleCxPct.value = step.position * 100;
            if (step.pushing !== pushing.value) {
                pushing.value = step.pushing;
                if (ceilingHint) runOnJS(showCeilingHint)(step.pushing);
            }
            // Only a step change is news: the tick and the live preview.
            if (step.index === lastIndex.value) return;
            lastIndex.value = step.index;
            value.value = stepValues[step.index];
            runOnJS(stepTick)();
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
            if (pushing.value) {
                pushing.value = false;
                if (ceilingHint) runOnJS(showCeilingHint)(false);
            }
        });

    // Step dots fade in while the thumb is held (one style per dot layer:
    // an animated style drives one view).
    const trackDotsStyle = useAnimatedStyle(
        () => ({
            opacity: withTiming(dragging.value ? 1 : 0, { duration: 120 }),
        }),
        [dragging],
    );
    const fillDotsStyle = useAnimatedStyle(
        () => ({
            opacity: withTiming(dragging.value ? 1 : 0, { duration: 120 }),
        }),
        [dragging],
    );
    const usable = Math.max(0, trackWidth - STACKED_THUMB_RADIUS * 2);
    const centerOf = (position: number) =>
        STACKED_THUMB_RADIUS + position * usable;
    const markerPosition = marker
        ? sliderPositionOf(marker.value, stepValues)
        : null;
    // Dot geometry and elements change only with the steps, the track width,
    // the ceiling or the skin, never while dragging.
    const dots = React.useMemo(
        () => (stacked ? sliderStepDots(stepValues, usable) : []),
        [stacked, stepValues, usable],
    );
    const dotLayers = React.useMemo(() => {
        const layer = (color: string) =>
            dots.map((dot) => (
                <View
                    key={dot.index}
                    style={{
                        position: "absolute",
                        left:
                            STACKED_THUMB_RADIUS +
                            dot.position * usable -
                            STEP_DOT_SIZE / 2,
                        top: (STACKED_TRACK_HEIGHT - STEP_DOT_SIZE) / 2,
                        width: STEP_DOT_SIZE,
                        height: STEP_DOT_SIZE,
                        borderRadius: STEP_DOT_SIZE / 2,
                        backgroundColor: color,
                        // Steps past the ceiling cannot be chosen.
                        opacity: dot.index > ceilingIndex ? 0.35 : 0.8,
                    }}
                />
            ));
        return {
            // On the empty track, and on the fill (clipped to it).
            track: layer(skin.home.sliderThumb),
            fill: layer(skin.home.sliderTrack),
        };
    }, [
        dots,
        usable,
        ceilingIndex,
        skin.home.sliderThumb,
        skin.home.sliderTrack,
    ]);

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
                {dots.length > 0 ? (
                    <Animated.View
                        testID={testID ? `${testID}-dots` : undefined}
                        pointerEvents="none"
                        style={[StyleSheet.absoluteFill, trackDotsStyle]}
                    >
                        {dotLayers.track}
                    </Animated.View>
                ) : null}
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
                            >
                                {dots.length > 0 ? (
                                    <Animated.View
                                        pointerEvents="none"
                                        style={[
                                            StyleSheet.absoluteFill,
                                            fillDotsStyle,
                                        ]}
                                    >
                                        {dotLayers.fill}
                                    </Animated.View>
                                ) : null}
                            </View>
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
            {stacked && markerPosition !== null && trackWidth > 0 ? (
                <View
                    testID={testID ? `${testID}-marker` : undefined}
                    pointerEvents="none"
                    style={{
                        position: "absolute",
                        left: centerOf(markerPosition) - 1,
                        top: 2,
                        bottom: 2,
                        width: 2,
                        borderRadius: 1,
                        backgroundColor: skin.home.text,
                    }}
                />
            ) : null}
            <Animated.View style={thumbStyle} />
            <GestureDetector gesture={sliderGesture}>
                <Animated.View style={StyleSheet.absoluteFill} />
            </GestureDetector>
        </View>
    );

    // The clamp is the maximum; the normal value is read with the value.
    const accessibleValue = {
        min,
        max: ceilingValue,
        now: Math.min(stagedValue, ceilingValue),
        text: [valueLabel, marker?.label].filter(Boolean).join(", "),
    };

    if (stacked) {
        return (
            <View
                testID={testID}
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel={label}
                accessibilityValue={accessibleValue}
                // React Native Web reads the value from the ARIA props only.
                {...(Platform.OS === "web"
                    ? {
                          "aria-valuemin": accessibleValue.min,
                          "aria-valuemax": accessibleValue.max,
                          "aria-valuenow": accessibleValue.now,
                          "aria-valuetext": accessibleValue.text,
                      }
                    : null)}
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
                {marker || ceilingHint ? (
                    <View style={{ gap: 4 }}>
                        {track}
                        {marker && markerPosition !== null ? (
                            <MarkerLabel
                                testID={
                                    testID
                                        ? `${testID}-marker-label`
                                        : undefined
                                }
                                label={marker.label}
                                // The label row is not mirrored: place it
                                // from the right edge in RTL.
                                center={
                                    isRTL
                                        ? trackWidth - centerOf(markerPosition)
                                        : centerOf(markerPosition)
                                }
                                width={trackWidth}
                                color={skin.home.text}
                            />
                        ) : null}
                        {ceilingHint && ceilingHintShown ? (
                            <Text
                                testID={
                                    testID
                                        ? `${testID}-ceiling-hint`
                                        : undefined
                                }
                                style={{
                                    fontFamily: "JuraMedium",
                                    fontSize: 12,
                                    lineHeight: 16,
                                    color: skin.home.text,
                                }}
                            >
                                {ceilingHint}
                            </Text>
                        ) : null}
                    </View>
                ) : (
                    track
                )}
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

/** “Normal: 2” under the marker notch, kept inside the track's width. */
function MarkerLabel({
    label,
    center,
    width,
    color,
    testID,
}: {
    readonly label: string;
    readonly center: number;
    readonly width: number;
    readonly color: string;
    readonly testID?: string;
}) {
    const [labelWidth, setLabelWidth] = React.useState(0);
    const left = Math.max(
        0,
        Math.min(center - labelWidth / 2, width - labelWidth),
    );
    return (
        <View style={{ height: 16 }}>
            <Text
                testID={testID}
                numberOfLines={1}
                onLayout={(event) =>
                    setLabelWidth(event.nativeEvent.layout.width)
                }
                style={{
                    position: "absolute",
                    left,
                    top: 0,
                    fontFamily: "JuraMedium",
                    fontSize: 12,
                    lineHeight: 16,
                    color,
                    // Hidden until measured, so it never flashes off-centre.
                    opacity: labelWidth > 0 && width > 0 ? 1 : 0,
                }}
            >
                {label}
            </Text>
        </View>
    );
}
