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
import React from "react";
import {
    I18nManager,
    type LayoutChangeEvent,
    Platform,
    StyleSheet,
    View,
    type ViewStyle,
    useWindowDimensions,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
    Easing,
    ReduceMotion,
    type SharedValue,
    cancelAnimation,
    runOnJS,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    type OnboardingSwipeBounds,
    onboardingDotLevel,
    onboardingDragPosition,
    onboardingPageOffset,
    settleOnboardingSwipe,
} from "@/src/components/onboarding/onboardingSwipe";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";

const PAGE_FADE_MS = 200;
const PAGE_REDUCED_FADE_MS = 150;
/** A full page turn (button, Back, or a slow release); shorter when closer. */
const PAGE_TURN_MS = 320;
const PAGE_TURN_MIN_MS = 120;
/** Horizontal travel before the pan takes over from taps and vertical scroll. */
const PAN_ACTIVE_OFFSET = 12;
/** How long after a swipe a button release is still part of that swipe. */
const SWIPE_TAP_GUARD_MS = 300;

/** The pan gesture's test ID (`getByGestureTestId`, gesture handler mocks). */
export const ONBOARDING_PAGER_GESTURE_ID = "onboarding-pager-gesture";

/**
 * Ignores button presses that end a swipe. A drag that starts on a button
 * and ends on it (a mouse drag on web, where gesture handler does not cancel
 * the press) would otherwise also press it: Accept and continue must only
 * ever be an explicit tap.
 */
export interface SwipeTapGuard {
    /** `onPress` wrapped to do nothing during, and just after, a swipe. */
    readonly guard: (onPress: () => void) => () => void;
    readonly onSwipeStart: () => void;
    readonly onSwipeEnd: () => void;
}

export function useSwipeTapGuard(): SwipeTapGuard {
    const swiping = React.useRef(false);
    const endedAt = React.useRef(-Infinity);
    return React.useMemo(
        () => ({
            guard: (onPress) => () => {
                if (
                    swiping.current ||
                    Date.now() - endedAt.current < SWIPE_TAP_GUARD_MS
                )
                    return;
                onPress();
            },
            onSwipeStart: () => {
                swiping.current = true;
            },
            onSwipeEnd: () => {
                // Every touch ends the pan, taps included: only one that
                // became a swipe counts.
                if (!swiping.current) return;
                swiping.current = false;
                endedAt.current = Date.now();
            },
        }),
        [],
    );
}

/**
 * Horizontal pager of the full-screen first-launch pages (Welcome → Your
 * privacy → Stay up to date): every page is rendered side by side and moved
 * with a Reanimated `translateX` driven by a gesture handler `Pan`, the same
 * on Android, iOS and web. The content (art, title, body) and the actions
 * (buttons) slide together in two strips, with the dots fixed between them;
 * the dots follow the position as it moves.
 *
 * - A swipe settles on the page `onboardingSwipeBounds` allows and
 *   rubber-bands at a gated edge (`onboardingSwipe.ts`). A release that turns
 *   the page reports it with `onSwipeTo`, and the owner sets `index`.
 * - Any other change of `index` (a button, Android Back) slides to the page
 *   the same way, or crossfades with Reduce Motion. Swipes snap with Reduce
 *   Motion: the page follows the finger, then jumps to where it settles.
 * - Only the current page is reachable: the others are hidden from
 *   assistive technology, take no touches and are inert on web (no keyboard
 *   focus). Screen readers move with the buttons; the swipe only adds a way.
 * - Right-to-left layouts mirror the directions (`I18nManager.isRTL`, which
 *   follows the system locale on Android and iOS; web always lays out
 *   left-to-right).
 */
export function OnboardingPager({
    testID,
    pageCount,
    index,
    bounds,
    swipeEnabled,
    reducedMotion,
    onSwipeTo,
    tapGuard,
    dots,
    renderPage,
    renderActions,
}: {
    /** On the whole pager (content, dots and actions). */
    readonly testID: string;
    /** Pages rendered (the dots show `dots.count`). */
    readonly pageCount: number;
    /** The current page. */
    readonly index: number;
    /** Where a swipe from `index` may settle. */
    readonly bounds: OnboardingSwipeBounds;
    readonly swipeEnabled: boolean;
    readonly reducedMotion: boolean;
    readonly onSwipeTo: (index: number) => void;
    readonly tapGuard: SwipeTapGuard;
    readonly dots: {
        /** False until the page count is known: the dots' space stays empty. */
        readonly known: boolean;
        readonly count: number;
        readonly accessibilityLabel: string;
    };
    /** The page's scrolling content; `active` only on the current page. */
    readonly renderPage: (index: number, active: boolean) => React.ReactNode;
    /** The page's buttons; `active` only on the current page. */
    readonly renderActions: (index: number, active: boolean) => React.ReactNode;
}) {
    const win = useWindowDimensions();
    const rtl = I18nManager.isRTL;
    const position = useSharedValue(index);
    const width = useSharedValue(win.width);
    const opacity = useSharedValue(0);
    const dragStart = useSharedValue(index);
    const boundsValue = useSharedValue(bounds);
    const reducedMotionValue = useSharedValue(reducedMotion);
    React.useEffect(() => {
        boundsValue.value = { min: bounds.min, max: bounds.max };
    }, [bounds.min, bounds.max, boundsValue]);
    React.useEffect(() => {
        reducedMotionValue.value = reducedMotion;
    }, [reducedMotion, reducedMotionValue]);

    // The page a swipe just settled on: its change of `index` is already
    // animating (or snapped), so the effect below leaves it alone.
    const swipedTo = React.useRef<number | null>(null);
    const firstIndex = React.useRef(true);
    React.useEffect(() => {
        if (firstIndex.current) {
            // The pages fade in once.
            firstIndex.current = false;
            position.value = index;
            opacity.value = withTiming(1, {
                duration: reducedMotion ? PAGE_REDUCED_FADE_MS : PAGE_FADE_MS,
                reduceMotion: ReduceMotion.Never,
            });
            return;
        }
        if (swipedTo.current === index) {
            swipedTo.current = null;
            return;
        }
        swipedTo.current = null;
        cancelAnimation(position);
        if (reducedMotion) {
            // A button with Reduce Motion: the new page fades in in place.
            // A fade is not motion: it runs even though Reanimated would
            // skip animations under the system setting.
            position.value = index;
            opacity.value = 0;
            opacity.value = withTiming(1, {
                duration: PAGE_REDUCED_FADE_MS,
                reduceMotion: ReduceMotion.Never,
            });
        } else {
            opacity.value = 1;
            position.value = withTiming(index, {
                duration: PAGE_TURN_MS,
                easing: Easing.out(Easing.cubic),
            });
        }
        // Only index changes move the pager (Reduce Motion is read then).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [index]);

    const settled = React.useCallback(
        (target: number) => {
            if (target === index) return;
            swipedTo.current = target;
            onSwipeTo(target);
        },
        [index, onSwipeTo],
    );

    const pan = Gesture.Pan()
        .withTestId(ONBOARDING_PAGER_GESTURE_ID)
        .enabled(swipeEnabled)
        .activeOffsetX([-PAN_ACTIVE_OFFSET, PAN_ACTIVE_OFFSET])
        .failOffsetY([-PAN_ACTIVE_OFFSET, PAN_ACTIVE_OFFSET])
        .onStart(() => {
            cancelAnimation(position);
            dragStart.value = position.value;
            runOnJS(tapGuard.onSwipeStart)();
        })
        .onUpdate((event) => {
            position.value = onboardingDragPosition({
                start: dragStart.value,
                translationX: event.translationX,
                width: width.value,
                rtl,
                bounds: boundsValue.value,
            });
        })
        .onEnd((event) => {
            const target = settleOnboardingSwipe({
                position: position.value,
                velocityX: event.velocityX,
                rtl,
                bounds: boundsValue.value,
            });
            if (reducedMotionValue.value) position.value = target;
            else {
                const distance = Math.min(1, Math.abs(target - position.value));
                position.value = withTiming(target, {
                    duration: Math.max(
                        PAGE_TURN_MIN_MS,
                        PAGE_TURN_MS * distance,
                    ),
                    easing: Easing.out(Easing.cubic),
                });
            }
            runOnJS(settled)(target);
        })
        .onFinalize(() => {
            runOnJS(tapGuard.onSwipeEnd)();
        });

    const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
    const onLayout = (event: LayoutChangeEvent) => {
        width.value = event.nativeEvent.layout.width;
    };
    const pages = Array.from({ length: pageCount }, (_, page) => page);

    return (
        <GestureDetector gesture={pan} touchAction="pan-y">
            <Animated.View
                testID={testID}
                onLayout={onLayout}
                style={[styles.fill, fadeStyle]}
            >
                <View style={[styles.fill, styles.clip]}>
                    {pages.map((page) => (
                        <PagerCell
                            key={page}
                            index={page}
                            active={page === index}
                            position={position}
                            width={width}
                            rtl={rtl}
                            style={StyleSheet.absoluteFill}
                        >
                            <View style={[styles.column, styles.fill]}>
                                {renderPage(page, page === index)}
                            </View>
                        </PagerCell>
                    ))}
                </View>
                <View style={styles.footer}>
                    <PagerDots dots={dots} position={position} />
                    <View style={styles.clip}>
                        {pages.map((page) => (
                            <PagerCell
                                key={page}
                                index={page}
                                active={page === index}
                                position={position}
                                width={width}
                                rtl={rtl}
                                // The current page's buttons size the strip;
                                // the others lie over them.
                                style={
                                    page === index
                                        ? undefined
                                        : styles.stackedActions
                                }
                            >
                                <View style={[styles.column, styles.actions]}>
                                    {renderActions(page, page === index)}
                                </View>
                            </PagerCell>
                        ))}
                    </View>
                </View>
            </Animated.View>
        </GestureDetector>
    );
}

/**
 * One page's slot in a strip, offset by its distance from the position. The
 * pages a page or more away are transparent; only the current one takes
 * touches and is exposed to assistive technology and keyboard focus.
 */
function PagerCell({
    index,
    active,
    position,
    width,
    rtl,
    style,
    children,
}: {
    readonly index: number;
    readonly active: boolean;
    readonly position: SharedValue<number>;
    readonly width: SharedValue<number>;
    readonly rtl: boolean;
    readonly style: ViewStyle | undefined;
    readonly children: React.ReactNode;
}) {
    const ref = React.useRef<View>(null);
    const slide = useAnimatedStyle(() => ({
        opacity: Math.abs(index - position.value) >= 1 ? 0 : 1,
        transform: [
            {
                translateX: onboardingPageOffset(
                    index,
                    position.value,
                    width.value,
                    rtl,
                ),
            },
        ],
    }));
    // aria-hidden leaves the page's buttons in the tab order: `inert` takes
    // them out (React Native Web has no prop for it).
    React.useEffect(() => {
        if (Platform.OS !== "web") return;
        const node = ref.current as unknown as { inert?: boolean } | null;
        if (node) node.inert = !active;
    }, [active]);
    return (
        <Animated.View
            pointerEvents={active ? "auto" : "none"}
            style={[style, slide]}
        >
            <View
                ref={ref}
                style={styles.fillCell}
                accessibilityElementsHidden={!active}
                importantForAccessibility={
                    active ? "auto" : "no-hide-descendants"
                }
                aria-hidden={active ? undefined : true}
            >
                {children}
            </View>
        </Animated.View>
    );
}

/** The page dots; each lights up as the position nears its page. */
function PagerDots({
    dots,
    position,
}: {
    readonly dots: {
        readonly known: boolean;
        readonly count: number;
        readonly accessibilityLabel: string;
    };
    readonly position: SharedValue<number>;
}) {
    const { skin } = useAppAppearance();
    if (!dots.known)
        return (
            <View
                testID="onboarding-dots-pending"
                accessible={false}
                importantForAccessibility="no-hide-descendants"
                aria-hidden={true}
                style={[styles.dots, styles.dotsPending]}
            />
        );
    if (dots.count <= 1) return null;
    return (
        <View
            testID="onboarding-dots"
            accessible={true}
            accessibilityLabel={dots.accessibilityLabel}
            style={styles.dots}
        >
            {Array.from({ length: dots.count }, (_, index) => (
                <View
                    key={index}
                    style={[
                        styles.dot,
                        { backgroundColor: skin.firstRun.dotIdle },
                    ]}
                >
                    <PagerDotLight
                        index={index}
                        last={dots.count - 1}
                        position={position}
                        color={skin.firstRun.dotActive}
                    />
                </View>
            ))}
        </View>
    );
}

function PagerDotLight({
    index,
    last,
    position,
    color,
}: {
    readonly index: number;
    readonly last: number;
    readonly position: SharedValue<number>;
    readonly color: string;
}) {
    const light = useAnimatedStyle(() => ({
        // A rubber band past either end keeps the end dot lit.
        opacity: onboardingDotLevel(
            index,
            Math.min(last, Math.max(0, position.value)),
        ),
    }));
    return (
        <Animated.View
            testID={`onboarding-dot-${index}`}
            style={[styles.dotLight, { backgroundColor: color }, light]}
        />
    );
}

const styles = StyleSheet.create({
    fill: {
        flex: 1,
    },
    fillCell: {
        flexGrow: 1,
    },
    clip: {
        overflow: "hidden",
    },
    column: {
        width: "100%",
        maxWidth: APP_MAX_CONTENT_WIDTH,
        alignSelf: "center",
        paddingHorizontal: 16,
    },
    footer: {
        paddingTop: 16,
        paddingBottom: 8,
        gap: 4,
    },
    actions: {
        gap: 4,
    },
    stackedActions: {
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
    },
    dots: {
        flexDirection: "row",
        gap: 8,
        alignSelf: "center",
        marginBottom: 12,
    },
    dot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        overflow: "hidden",
    },
    dotLight: {
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
    },
    /** Same footprint as the dots row while the page count is unknown. */
    dotsPending: {
        height: 8,
    },
});
