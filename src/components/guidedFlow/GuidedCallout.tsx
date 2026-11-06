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
    AccessibilityInfo,
    Platform,
    ScrollView,
    Text,
    View,
} from "react-native";
import {
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { FadeView, WEB_FADE_IN } from "@/src/components/guidedFlow/FadeView";
import {
    GUIDED_FLOW_CARET_HEIGHT,
    GUIDED_FLOW_CARET_WIDTH,
    type GuidedFlowLayout,
} from "@/src/components/guidedFlow/geometry";
import type { GuidedFlowStep } from "@/src/components/guidedFlow/types";
import { useReduceTransparency } from "@/src/components/ui/BlurGlass";
import { Button } from "@/src/components/ui/Button";
import { webViewStyle } from "@/src/components/ui/webStyle";

/** Callout fade per step (Reduce Motion: 150ms). */
const CALLOUT_FADE_MS = 200;
const CALLOUT_REDUCED_FADE_MS = 150;
const CARD_BORDER_WIDTH = 0.5;

/**
 * Glass coachmark (Figma `1532:9734`): radius 24, padding 20, step counter,
 * title 20/26, body 14/20, then Skip tour (text) + Next/Done (primary), and a
 * 22 × 11 caret toward the spotlight. Screen readers read title → body →
 * buttons (the counter is folded into the title's name), and focus moves to
 * the callout every step.
 */
export function GuidedCallout({
    flowId,
    step,
    stepIndex,
    stepCount,
    layout,
    counterLabel,
    skipLabel,
    continueLabel,
    doneLabel,
    reducedMotion,
    onNaturalHeight,
    onSkip,
    onNext,
    onDone,
}: {
    flowId: string;
    step: GuidedFlowStep;
    stepIndex: number;
    stepCount: number;
    layout: GuidedFlowLayout;
    counterLabel: string;
    skipLabel: string;
    continueLabel: string;
    doneLabel: string;
    reducedMotion: boolean;
    /**
     * The callout's natural height (its content and border, before any
     * `calloutMaxHeight` cap), so placement never feeds back on its own cap.
     */
    onNaturalHeight: (height: number) => void;
    onSkip: () => void;
    onNext: () => void;
    onDone: () => void;
}) {
    const { skin } = useAppAppearance();
    const paint = skin.firstRun;
    // Figma: white 86% glass with a 30px backdrop blur. Web blurs; native
    // has no blur engine here (a BlurView inside Home would capture itself),
    // so it and Reduce Transparency use the composited opaque surface.
    const reduceTransparency = useReduceTransparency();
    const glass = Platform.OS === "web" && !reduceTransparency;
    const surface = glass ? paint.calloutSurface : paint.calloutOpaqueSurface;
    const isLastStep = stepIndex === stepCount - 1;
    const titleRef = React.useRef<Text>(null);
    const cardRef = React.useRef<View>(null);
    const titleId = `${flowId}-title-${step.id}`;
    const bodyId = `${flowId}-body-${step.id}`;
    const opacity = useSharedValue(0);
    const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

    React.useEffect(() => {
        opacity.value = withTiming(1, {
            duration: reducedMotion ? CALLOUT_REDUCED_FADE_MS : CALLOUT_FADE_MS,
        });
        // Mounted once per step (keyed by the flow): fade in once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Focus moves to the callout every step: web focuses the card (its
    // name/description are the title and body), native screen readers land
    // on the title.
    React.useEffect(() => {
        if (Platform.OS === "web") {
            // Without preventScroll the browser scrolls the card into view.
            // In its first frame the card can reach a few px past the bottom
            // of the host (overflow hidden, so it scrolls anyway), and the
            // spotlight measured in that frame stays shifted once the host
            // scrolls back: the callout sits in the viewport by design.
            (cardRef.current as unknown as HTMLElement | null)?.focus({
                preventScroll: true,
            });
            return;
        }
        const title = titleRef.current;
        if (title) AccessibilityInfo.sendAccessibilityEvent(title, "focus");
    }, []);

    const caretAbove = layout.placement === "below";
    const caretLeft =
        layout.caretX === null
            ? null
            : layout.caretX - layout.callout.x - GUIDED_FLOW_CARET_WIDTH / 2;

    return (
        <FadeView
            testID={`${flowId}-callout`}
            pointerEvents="box-none"
            style={{
                position: "absolute",
                top: layout.callout.y,
                left: layout.callout.x,
                width: layout.callout.width,
                maxHeight: layout.calloutMaxHeight,
                zIndex: 2,
            }}
            webStyle={reducedMotion ? WEB_FADE_IN?.ms150 : WEB_FADE_IN?.ms200}
            nativeStyle={fadeStyle}
        >
            {caretLeft !== null ? (
                <View
                    testID={`${flowId}-caret`}
                    pointerEvents="none"
                    style={{
                        position: "absolute",
                        left: caretLeft,
                        ...(caretAbove
                            ? { top: -GUIDED_FLOW_CARET_HEIGHT }
                            : { bottom: -GUIDED_FLOW_CARET_HEIGHT }),
                        width: 0,
                        height: 0,
                        borderLeftWidth: GUIDED_FLOW_CARET_WIDTH / 2,
                        borderRightWidth: GUIDED_FLOW_CARET_WIDTH / 2,
                        borderLeftColor: "transparent",
                        borderRightColor: "transparent",
                        ...(caretAbove
                            ? {
                                  borderBottomWidth: GUIDED_FLOW_CARET_HEIGHT,
                                  borderBottomColor: surface,
                              }
                            : {
                                  borderTopWidth: GUIDED_FLOW_CARET_HEIGHT,
                                  borderTopColor: surface,
                              }),
                    }}
                />
            ) : null}
            <View
                ref={cardRef}
                testID={`${flowId}-card`}
                // Web: focus target each step, named by title and body
                // (native screen readers land on the title instead).
                {...(Platform.OS === "web"
                    ? {
                          tabIndex: -1 as const,
                          "aria-labelledby": titleId,
                          "aria-describedby": bodyId,
                      }
                    : null)}
                style={[
                    {
                        maxHeight: layout.calloutMaxHeight,
                        backgroundColor: surface,
                        borderColor: paint.calloutBorder,
                        borderWidth: CARD_BORDER_WIDTH,
                        borderRadius: 24,
                        overflow: "hidden",
                        boxShadow: `0px 6px 18px 0px ${paint.calloutShadow}`,
                    },
                    Platform.OS === "web"
                        ? webViewStyle({
                              // A focus target for screen readers, not a
                              // control: no focus ring.
                              outlineStyle: "none",
                              ...(glass
                                  ? {
                                        backdropFilter: "blur(30px)",
                                        WebkitBackdropFilter: "blur(30px)",
                                    }
                                  : null),
                          })
                        : null,
                ]}
            >
                <ScrollView
                    bounces={false}
                    showsVerticalScrollIndicator={false}
                    onContentSizeChange={(_width, height) =>
                        onNaturalHeight(height + CARD_BORDER_WIDTH * 2)
                    }
                    contentContainerStyle={{ padding: 20, gap: 8 }}
                >
                    <Text
                        accessible={false}
                        importantForAccessibility="no"
                        aria-hidden={true}
                        style={{
                            fontFamily: "JuraMedium",
                            fontSize: 12,
                            lineHeight: 16,
                            color: paint.calloutCounter,
                        }}
                    >
                        {counterLabel}
                    </Text>
                    <Text
                        ref={titleRef}
                        nativeID={titleId}
                        testID={`${flowId}-step-${step.id}`}
                        accessibilityRole="header"
                        accessibilityLabel={`${step.title}. ${counterLabel}`}
                        style={{
                            fontFamily: "JuraMedium",
                            fontSize: 20,
                            lineHeight: 26,
                            color: paint.calloutText,
                        }}
                    >
                        {step.title}
                    </Text>
                    <Text
                        nativeID={bodyId}
                        testID={`${flowId}-body`}
                        style={{
                            fontFamily: "JuraRegular",
                            fontSize: 14,
                            lineHeight: 20,
                            color: paint.calloutText,
                        }}
                    >
                        {step.body}
                    </Text>
                    <View
                        style={{
                            marginTop: 4,
                            flexDirection: "row",
                            gap: 8,
                        }}
                    >
                        {isLastStep ? (
                            // Done keeps Next's place; there is no Skip on
                            // the last step.
                            <View style={{ flex: 1 }} />
                        ) : (
                            <View style={{ flex: 1 }}>
                                <Button
                                    testID={`${flowId}-skip`}
                                    variant="text"
                                    label={skipLabel}
                                    onPress={onSkip}
                                />
                            </View>
                        )}
                        <View style={{ flex: 1 }}>
                            <Button
                                testID={`${flowId}-${isLastStep ? "done" : "continue"}`}
                                label={isLastStep ? doneLabel : continueLabel}
                                onPress={isLastStep ? onDone : onNext}
                            />
                        </View>
                    </View>
                </ScrollView>
            </View>
        </FadeView>
    );
}
