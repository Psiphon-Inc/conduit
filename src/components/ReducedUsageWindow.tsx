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
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import * as Haptics from "expo-haptics";
import React from "react";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
    clamp,
    runOnJS,
    useAnimatedStyle,
    useDerivedValue,
    useSharedValue,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";

import {
    useAppAppearance,
    useAppearanceStyles,
} from "@/src/appearance/AppAppearance";
import { bytesToMB } from "@/src/common/utils";
import { AnimatedText } from "@/src/components/AnimatedText";
import { EditableNumberSlider } from "@/src/components/EditableNumberSlider";
import {
    INPROXY_MAX_CLIENTS_MAX,
    INPROXY_MAX_MBPS_PER_PEER_MAX,
} from "@/src/constants";
import { TIME_STEPS, formatTimeIndex } from "@/src/inproxy/reducedUsageTime";
import type { RuntimeSettingsValues } from "@/src/inproxy/runtimeSettings";
import { lineItemStyle, palette } from "@/src/styles";

interface ReducedUsageWindowProps {
    reducedExpanded: boolean;
    setReducedExpanded: React.Dispatch<React.SetStateAction<boolean>>;
    reducedTimeError: null | "format" | "range";
    reducedStartIndex: SharedValue<number>;
    reducedEndIndex: SharedValue<number>;
    reducedEnabled: SharedValue<boolean>;
    modifiedReducedStartTime: SharedValue<string>;
    modifiedReducedEndTime: SharedValue<string>;
    /** Applied (baseline) values the sliders mark changes against. */
    inproxyParameters: RuntimeSettingsValues;
    stagedParameters?: RuntimeSettingsValues;
    onTimesChange?: () => void;
    /** Time handle released: the Quiet hours page applies through the owner. */
    onTimesCommit?: () => void;
    updateReducedMaxClients: (newValue: number) => Promise<void>;
    updateReducedLimitBytesPerSecond: (newValue: number) => Promise<void>;
    /** Slider released (auto-apply); omitted, the slider only stages. */
    commitReducedMaxClients?: (newValue: number) => void;
    commitReducedLimitBytesPerSecond?: (newValue: number) => void;
    scrollRef: React.RefObject<any>;
    ensureReducedWindowDefaults: () => void;
    disableReducedWindow: () => void;
    showSelector: boolean;
    /** Blocks edits while a change applies or settings could not be loaded. */
    disabled?: boolean;
    /** The page already titles itself “Quiet hours”; hide the inline label. */
    showLabel?: boolean;
    /** The page already describes Quiet hours; hide the legacy paragraph. */
    showDescription?: boolean;
}

function ReducedUsageWindowSelector({
    startIndex,
    endIndex,
    enabled,
    startTime,
    endTime,
    scrollRef,
    onTimesChange,
    onTimesCommit,
    disabled = false,
}: {
    startIndex: SharedValue<number>;
    endIndex: SharedValue<number>;
    enabled: SharedValue<boolean>;
    startTime: SharedValue<string>;
    endTime: SharedValue<string>;
    scrollRef: React.RefObject<any>;
    onTimesChange?: () => void;
    onTimesCommit?: () => void;
    disabled?: boolean;
}) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const segmentWidth = useSharedValue(0);
    const prevStartIndex = useSharedValue(0);
    const prevEndIndex = useSharedValue(0);
    const startDisplayText = useDerivedValue(() => {
        return startTime.value.length > 0 ? startTime.value : "--:--";
    });
    const endDisplayText = useDerivedValue(() => {
        return endTime.value.length > 0 ? endTime.value : "--:--";
    });
    const trackHeight = 20;
    const handleSize = 20;
    const handleOffset = (handleSize - trackHeight) / 2;
    const reducedPrimaryStyle = useAnimatedStyle(() => {
        if (segmentWidth.value <= 0) {
            return { opacity: 0, width: 0, transform: [{ translateX: 0 }] };
        }
        const startValue = startIndex.value;
        const endValue = endIndex.value;
        const isEnabled = enabled.value && startValue !== endValue;
        if (!isEnabled) {
            return { opacity: 0, width: 0, transform: [{ translateX: 0 }] };
        }
        const left = startValue * segmentWidth.value;
        const width =
            startValue < endValue
                ? (endValue - startValue) * segmentWidth.value
                : (TIME_STEPS - startValue) * segmentWidth.value;
        return {
            opacity: width > 0 ? 1 : 0,
            width,
            transform: [{ translateX: left }],
        };
    });
    const reducedSecondaryStyle = useAnimatedStyle(() => {
        if (segmentWidth.value <= 0) {
            return { opacity: 0, width: 0, transform: [{ translateX: 0 }] };
        }
        const startValue = startIndex.value;
        const endValue = endIndex.value;
        const isEnabled = enabled.value && startValue !== endValue;
        if (!isEnabled || startValue < endValue) {
            return { opacity: 0, width: 0, transform: [{ translateX: 0 }] };
        }
        const width = endValue * segmentWidth.value;
        return {
            opacity: width > 0 ? 1 : 0,
            width,
            transform: [{ translateX: 0 }],
        };
    });
    const startHandleStyle = useAnimatedStyle(() => {
        const offset =
            segmentWidth.value * startIndex.value +
            segmentWidth.value / 2 -
            handleSize / 2;
        return {
            opacity: segmentWidth.value > 0 ? 1 : 0,
            transform: [{ translateX: offset }],
        };
    });
    const endHandleStyle = useAnimatedStyle(() => {
        const offset =
            segmentWidth.value * endIndex.value +
            segmentWidth.value / 2 -
            handleSize / 2;
        return {
            opacity: segmentWidth.value > 0 ? 1 : 0,
            transform: [{ translateX: offset }],
        };
    });
    const startHandleGesture = Gesture.Pan()
        .enabled(!disabled)
        .blocksExternalGesture(scrollRef)
        .minDistance(0)
        .hitSlop({ top: 10, bottom: 10, left: 10, right: 10 })
        .onStart(() => {
            runOnJS(Haptics.impactAsync)(Haptics.ImpactFeedbackStyle.Soft);
            prevStartIndex.value = startIndex.value;
            enabled.value = true;
        })
        .onUpdate((event) => {
            if (segmentWidth.value <= 0) {
                return;
            }
            const delta = Math.round(event.translationX / segmentWidth.value);
            const nextIndex = clamp(
                prevStartIndex.value + delta,
                0,
                TIME_STEPS - 1,
            );
            startIndex.value = nextIndex;
            startTime.value = formatTimeIndex(nextIndex);
            if (onTimesChange) runOnJS(onTimesChange)();
        })
        .onEnd(() => {
            if (onTimesCommit) runOnJS(onTimesCommit)();
        });
    const endHandleGesture = Gesture.Pan()
        .enabled(!disabled)
        .blocksExternalGesture(scrollRef)
        .minDistance(0)
        .hitSlop({ top: 10, bottom: 10, left: 10, right: 10 })
        .onStart(() => {
            runOnJS(Haptics.impactAsync)(Haptics.ImpactFeedbackStyle.Soft);
            prevEndIndex.value = endIndex.value;
            enabled.value = true;
        })
        .onUpdate((event) => {
            if (segmentWidth.value <= 0) {
                return;
            }
            const delta = Math.round(event.translationX / segmentWidth.value);
            const nextIndex = clamp(
                prevEndIndex.value + delta,
                0,
                TIME_STEPS - 1,
            );
            endIndex.value = nextIndex;
            endTime.value = formatTimeIndex(nextIndex);
            if (onTimesChange) runOnJS(onTimesChange)();
        })
        .onEnd(() => {
            if (onTimesCommit) runOnJS(onTimesCommit)();
        });

    return (
        <View style={[ss.fullWidth, ss.column, ss.halfGap]}>
            <View style={[ss.row, ss.fullWidth, ss.justifySpaceBetween]}>
                <View style={[ss.column, ss.nogap]}>
                    <Text style={[ss.greyText, ss.tinyFont]}>
                        {t("REDUCED_START_TIME_I18N.string")}
                    </Text>
                    <AnimatedText
                        text={startDisplayText}
                        color={skin.text}
                        fontFamily={ss.boldFont.fontFamily}
                        fontSize={ss.bodyFont.fontSize}
                    />
                </View>
                <View style={[ss.column, ss.nogap, ss.alignFlexEnd]}>
                    <Text style={[ss.greyText, ss.tinyFont]}>
                        {t("REDUCED_END_TIME_I18N.string")}
                    </Text>
                    <AnimatedText
                        text={endDisplayText}
                        color={skin.text}
                        fontFamily={ss.boldFont.fontFamily}
                        fontSize={ss.bodyFont.fontSize}
                    />
                </View>
            </View>
            <View
                style={{
                    width: "100%",
                    height: handleSize + handleOffset * 2,
                    position: "relative",
                }}
                onLayout={(event) => {
                    segmentWidth.value =
                        event.nativeEvent.layout.width / TIME_STEPS;
                }}
            >
                <View
                    style={{
                        width: "100%",
                        height: trackHeight,
                        borderRadius: 8,
                        overflow: "hidden",
                        borderWidth: 1,
                        borderColor: skin.mutedText,
                        backgroundColor: skin.strongSurface,
                        position: "absolute",
                        top: handleOffset,
                    }}
                >
                    <Animated.View
                        style={[
                            {
                                position: "absolute",
                                top: 0,
                                bottom: 0,
                                left: 0,
                                backgroundColor: palette.mauve,
                            },
                            reducedPrimaryStyle,
                        ]}
                    />
                    <Animated.View
                        style={[
                            {
                                position: "absolute",
                                top: 0,
                                bottom: 0,
                                left: 0,
                                backgroundColor: palette.mauve,
                            },
                            reducedSecondaryStyle,
                        ]}
                    />
                </View>
                <GestureDetector gesture={startHandleGesture}>
                    <Animated.View
                        testID="quiet-hours-start-handle"
                        style={[
                            {
                                position: "absolute",
                                top: handleOffset,
                                width: handleSize,
                                height: handleSize,
                                borderRadius: handleSize / 2,
                                borderWidth: 2,
                                borderColor: skin.accent,
                                backgroundColor: skin.background,
                            },
                            startHandleStyle,
                        ]}
                    />
                </GestureDetector>
                <GestureDetector gesture={endHandleGesture}>
                    <Animated.View
                        testID="quiet-hours-end-handle"
                        style={[
                            {
                                position: "absolute",
                                top: handleOffset,
                                width: handleSize,
                                height: handleSize,
                                borderRadius: handleSize / 2,
                                borderWidth: 2,
                                borderColor: palette.peachyMauve,
                                backgroundColor: skin.background,
                            },
                            endHandleStyle,
                        ]}
                    />
                </GestureDetector>
            </View>
            <View style={[ss.row, ss.fullWidth, ss.justifySpaceBetween]}>
                {["0h", "6h", "12h", "18h", "24h"].map((label) => (
                    <Text
                        key={`tick-${label}`}
                        style={[ss.greyText, ss.tinyFont]}
                    >
                        {label}
                    </Text>
                ))}
            </View>
        </View>
    );
}

export function ReducedUsageWindow({
    reducedExpanded,
    setReducedExpanded,
    reducedTimeError,
    reducedStartIndex,
    reducedEndIndex,
    reducedEnabled,
    modifiedReducedStartTime,
    modifiedReducedEndTime,
    inproxyParameters,
    stagedParameters,
    onTimesChange,
    onTimesCommit,
    updateReducedMaxClients,
    updateReducedLimitBytesPerSecond,
    commitReducedMaxClients,
    commitReducedLimitBytesPerSecond,
    scrollRef,
    ensureReducedWindowDefaults,
    disableReducedWindow,
    showSelector,
    disabled = false,
    showLabel = true,
    showDescription = true,
}: ReducedUsageWindowProps) {
    const ss = useAppearanceStyles();
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const notConfiguredLabel = t("REDUCED_WINDOW_NOT_CONFIGURED_I18N.string");
    const summaryPrefix = t("REDUCED_WINDOW_SUMMARY_PREFIX_I18N.string");
    const summaryText = useDerivedValue(() => {
        const startValue = modifiedReducedStartTime.value;
        const endValue = modifiedReducedEndTime.value;
        if (startValue.length === 0 || endValue.length === 0) {
            return notConfiguredLabel;
        }
        return `${summaryPrefix} ${startValue} -> ${endValue}`;
    });
    const reducedErrorText =
        reducedTimeError === "format"
            ? t("REDUCED_TIME_FORMAT_I18N.string")
            : reducedTimeError === "range"
              ? t("REDUCED_TIME_RANGE_I18N.string")
              : null;

    if (!reducedExpanded) {
        return (
            <View style={[ss.column, ss.padded, ss.fullWidth, ss.halfGap]}>
                <View
                    style={[
                        ss.row,
                        ss.fullWidth,
                        ss.justifySpaceBetween,
                        ss.alignCenter,
                    ]}
                >
                    {showLabel ? (
                        <Text style={[ss.bodyFont, ss.blackText]}>
                            {t("HOME_QUIET_HOURS_I18N.string")}
                        </Text>
                    ) : (
                        <View />
                    )}
                    <Pressable
                        testID="quiet-hours-edit"
                        accessibilityRole="button"
                        disabled={disabled}
                        accessibilityState={{ disabled }}
                        onPress={() => {
                            ensureReducedWindowDefaults();
                            setReducedExpanded(true);
                        }}
                        accessibilityLabel={t("EDIT_I18N.string")}
                    >
                        <View
                            style={[
                                ss.row,
                                ss.alignCenter,
                                ss.rounded5,
                                ss.halfPadded,
                                {
                                    backgroundColor: skin.background,
                                    borderWidth: 1,
                                    borderColor: skin.accent,
                                },
                            ]}
                        >
                            <Text style={[ss.bodyFont, ss.purpleText]}>
                                {t("EDIT_I18N.string")}
                            </Text>
                        </View>
                    </Pressable>
                </View>
                <AnimatedText
                    text={summaryText}
                    color={skin.mutedText}
                    fontFamily={ss.tinyFont.fontFamily}
                    fontSize={14}
                />
            </View>
        );
    }

    return (
        <View style={[ss.column, ss.padded, ss.fullWidth]}>
            <View
                style={[
                    ss.row,
                    ss.fullWidth,
                    ss.justifySpaceBetween,
                    ss.alignCenter,
                ]}
            >
                {showLabel ? (
                    <Text style={[ss.bodyFont, ss.blackText]}>
                        {t("HOME_QUIET_HOURS_I18N.string")}
                    </Text>
                ) : (
                    <View />
                )}
                <View style={[ss.row, ss.alignCenter, ss.halfGap]}>
                    <Pressable
                        testID="quiet-hours-hide"
                        accessibilityRole="button"
                        onPress={() => setReducedExpanded(false)}
                        accessibilityLabel={t("HIDE_I18N.string")}
                    >
                        <View
                            style={[
                                ss.row,
                                ss.alignCenter,
                                ss.rounded5,
                                ss.halfPadded,
                                {
                                    backgroundColor: skin.background,
                                    borderWidth: 1,
                                    borderColor: skin.accent,
                                },
                            ]}
                        >
                            <Text style={[ss.bodyFont, ss.purpleText]}>
                                {t("HIDE_I18N.string")}
                            </Text>
                        </View>
                    </Pressable>
                </View>
            </View>
            {showDescription ? (
                <Text style={[ss.greyText, ss.bodyFont, { fontSize: 14 }]}>
                    {t("REDUCED_WINDOW_DESCRIPTION_I18N.string")}
                </Text>
            ) : null}
            {showSelector ? (
                <ReducedUsageWindowSelector
                    startIndex={reducedStartIndex}
                    endIndex={reducedEndIndex}
                    enabled={reducedEnabled}
                    startTime={modifiedReducedStartTime}
                    endTime={modifiedReducedEndTime}
                    scrollRef={scrollRef}
                    onTimesChange={onTimesChange}
                    onTimesCommit={onTimesCommit}
                    disabled={disabled}
                />
            ) : (
                <View style={[ss.fullWidth, ss.height100]} />
            )}
            {reducedErrorText && (
                <View style={[ss.fullWidth, ss.halfPadded]}>
                    <Text style={[ss.tinyFont, { color: palette.peachyMauve }]}>
                        {reducedErrorText}
                    </Text>
                </View>
            )}
            <View
                style={{
                    gap: 0,
                    padding: 0,
                }}
            >
                <EditableNumberSlider
                    label={t("MAX_PUBLIC_PEERS_I18N.string")}
                    originalValue={
                        inproxyParameters.reducedMaxClients ??
                        inproxyParameters.maxClients
                    }
                    stagedValue={stagedParameters?.reducedMaxClients}
                    min={1}
                    max={INPROXY_MAX_CLIENTS_MAX}
                    style={[
                        ...lineItemStyle,
                        ss.alignCenter,
                        { paddingVertical: 6 },
                        { borderBottomWidth: 0 },
                    ]}
                    onChange={updateReducedMaxClients}
                    onCommit={commitReducedMaxClients}
                    disabled={disabled}
                    testID="quiet-hours-peers"
                    scrollRef={scrollRef}
                />
                <EditableNumberSlider
                    label={t("MAX_MBPS_PER_PEER_I18N.string")}
                    originalValue={bytesToMB(
                        inproxyParameters.reducedLimitUpstreamBytesPerSecond ??
                            inproxyParameters.limitUpstreamBytesPerSecond,
                    )}
                    stagedValue={
                        stagedParameters?.reducedLimitUpstreamBytesPerSecond ===
                        undefined
                            ? undefined
                            : bytesToMB(
                                  stagedParameters.reducedLimitUpstreamBytesPerSecond,
                              )
                    }
                    min={2}
                    max={INPROXY_MAX_MBPS_PER_PEER_MAX}
                    style={[
                        ...lineItemStyle,
                        ss.alignCenter,
                        { paddingVertical: 6 },
                        { borderBottomWidth: 0 },
                    ]}
                    onChange={updateReducedLimitBytesPerSecond}
                    onCommit={commitReducedLimitBytesPerSecond}
                    disabled={disabled}
                    testID="quiet-hours-speed"
                    scrollRef={scrollRef}
                />
            </View>
            <View style={[ss.column, ss.halfGap, ss.fullWidth]}>
                <View style={[ss.row, ss.fullWidth, ss.alignCenter]}>
                    <AnimatedText
                        text={summaryText}
                        color={skin.text}
                        fontFamily={ss.bodyFont.fontFamily}
                        fontSize={14}
                    />
                    <Pressable
                        style={[
                            ss.flex,
                            ss.row,
                            ss.alignCenter,
                            ss.justifyCenter,
                            {
                                borderRadius: 5,
                                borderWidth: 1,
                                borderColor: skin.accent,
                                paddingVertical: 6,
                            },
                        ]}
                        testID="quiet-hours-clear"
                        accessibilityRole="button"
                        disabled={disabled}
                        accessibilityState={{ disabled }}
                        onPress={disableReducedWindow}
                        accessibilityLabel={t(
                            "REDUCED_WINDOW_CLEAR_I18N.string",
                        )}
                    >
                        <Text style={[ss.purpleText, ss.bodyFont]}>
                            {t("REDUCED_WINDOW_CLEAR_I18N.string")}
                        </Text>
                    </Pressable>
                </View>
            </View>
        </View>
    );
}
