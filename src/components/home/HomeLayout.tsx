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
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import {
    ActivityIndicator,
    type LayoutChangeEvent,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    type ScrollViewProps,
    StyleSheet,
    View,
    useWindowDimensions,
} from "react-native";
// Gesture-handler ScrollView so station sliders can block its scroll while dragging.
import { ScrollView } from "react-native-gesture-handler";
import Animated, {
    useAnimatedStyle,
    useSharedValue,
} from "react-native-reanimated";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    HOME_HEADER_HEIGHT,
    HOME_HEADER_TOP_GAP,
} from "@/src/components/home/HomeHeader";
import { HomeOrbs, useHomeOrbMotion } from "@/src/components/home/orb/HomeOrbs";
import {
    homeOrbScale,
    homeOrbStageHeight,
} from "@/src/components/home/orb/homeOrbGeometry";
import {
    type HomeOrb,
    type HomeOrbFocusTarget,
} from "@/src/components/home/orb/homeOrbSemantics";
import {
    CardBlurScope,
    CardBlurTarget,
    useCardBlurTargetActive,
} from "@/src/components/ui/GlassCardBlur";
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";

/** Where the orbs sit in the column: directly below the Home header. */
export const HOME_ORB_LAYER_TOP = HOME_HEADER_TOP_GAP + HOME_HEADER_HEIGHT;

/**
 * Home composition, shared by Home and the visual lab:
 *
 * - The orb scene is a **fixed** layer below the header, behind everything
 *   (the sky is the caller's, behind it). It never scrolls, never re-renders
 *   on scroll and is clipped only at the screen edges, so the glow continues
 *   under the header.
 * - Only the feed scrolls. The scroll content starts with a transparent
 *   spacer as tall as the orb stage (so scroll 0 matches the previous
 *   composition), then the Home feed in normal flow: Home action card (e.g. the “Keep your station on
 *   24/7” Cloud CTA) on top, the global Personal Pairing card, This Device,
 *   Cloud. Nothing overlays the feed but the nav.
 * - The orb buttons live in that spacer, translated by the scroll offset so
 *   they stay over the fixed orbs; cards scrolled over an orb also cover its
 *   button, and a drag that starts on an orb still scrolls the cards (the
 *   orb's hold gesture gives way to this scroll view's).
 */
export function HomeLayout({
    testID,
    header,
    orbs,
    loadingColor,
    stageWidth,
    orbsActive = true,
    frozen = false,
    onFocusStation,
    scrollRef,
    scrollProps,
    onScroll,
    onScrollViewLayout,
    stageAccessory,
    feed,
    onFeedLayout,
    onTurnOn,
    onTurnOff,
    navigationClearance,
}: {
    readonly testID?: string;
    readonly header: React.ReactNode;
    /** `null` while Home is still loading: a spinner takes the orbs' place. */
    readonly orbs: readonly HomeOrb[] | null;
    readonly loadingColor?: string;
    readonly stageWidth: number;
    readonly orbsActive?: boolean;
    readonly frozen?: boolean;
    readonly onFocusStation: (target: HomeOrbFocusTarget) => void;
    readonly scrollRef: React.RefObject<ScrollView | null>;
    /** e.g. `useNavigationScroll` (its `onScroll` is chained before ours). */
    readonly scrollProps?: Pick<
        ScrollViewProps,
        | "onContentSizeChange"
        | "onScrollBeginDrag"
        | "onScroll"
        | "scrollEventThrottle"
    >;
    readonly onScroll?: (
        event: NativeSyntheticEvent<NativeScrollEvent>,
    ) => void;
    readonly onScrollViewLayout?: (event: LayoutChangeEvent) => void;
    /** Extra markers inside the orb stage spacer (e.g. `hosted-active`). */
    readonly stageAccessory?: React.ReactNode;
    /** Feed cards in order; direct children (card focus measures them). */
    readonly feed: React.ReactNode;
    readonly onFeedLayout?: (event: LayoutChangeEvent) => void;
    /** Main orb tap while This Device is off (see `HomeOrbs`). */
    readonly onTurnOn?: () => void;
    /** Main orb hold while This Device is live (see `HomeOrbs`). */
    readonly onTurnOff?: () => void;
    readonly navigationClearance: number;
}) {
    const motion = useHomeOrbMotion();
    const scrollY = useSharedValue(0);
    const stageHeight = homeOrbStageHeight(homeOrbScale(stageWidth));
    const targetsStyle = useAnimatedStyle(() => ({
        transform: [{ translateY: scrollY.value }],
    }));

    function handleScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
        // A shared-value write: no React render while scrolling.
        scrollY.value = event.nativeEvent.contentOffset.y;
        scrollProps?.onScroll?.(event);
        onScroll?.(event);
    }

    return (
        // Full-width root: the glow may spill past the 600 column (wide
        // screens) but is clipped at the screen edges, so the page never
        // scrolls sideways. It starts at the safe-area top, above any glow
        // (the stage begins 64 below it; the glow reaches 52 above an orb).
        <CardBlurScope style={{ flex: 1, overflow: "hidden" }}>
            <HomeCardBlurBackdrop>
                <View
                    testID="home-orb-layer"
                    pointerEvents="none"
                    style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: HOME_ORB_LAYER_TOP,
                        alignItems: "center",
                    }}
                >
                    {orbs ? (
                        <HomeOrbs
                            layer="scene"
                            motion={motion}
                            orbs={orbs}
                            width={stageWidth}
                            active={orbsActive}
                            frozen={frozen}
                            onFocusStation={onFocusStation}
                        />
                    ) : (
                        <View
                            style={{
                                width: stageWidth,
                                height: stageHeight,
                                justifyContent: "center",
                                alignItems: "center",
                            }}
                        >
                            <ActivityIndicator
                                size="small"
                                color={loadingColor}
                            />
                        </View>
                    )}
                </View>
            </HomeCardBlurBackdrop>
            <View
                testID={testID}
                style={{
                    flex: 1,
                    width: "100%",
                    maxWidth: APP_MAX_CONTENT_WIDTH,
                    alignSelf: "center",
                }}
            >
                {header}
                <ScrollView
                    ref={scrollRef}
                    {...scrollProps}
                    scrollEventThrottle={scrollProps?.scrollEventThrottle ?? 16}
                    onScroll={handleScroll}
                    onLayout={onScrollViewLayout}
                    contentContainerStyle={{
                        paddingBottom: navigationClearance,
                    }}
                    showsVerticalScrollIndicator={false}
                >
                    <View
                        testID="home-orb-stage"
                        pointerEvents="box-none"
                        style={{ height: stageHeight }}
                    >
                        {stageAccessory}
                        {orbs ? (
                            <Animated.View
                                pointerEvents="box-none"
                                style={[
                                    { position: "absolute", left: 0, top: 0 },
                                    targetsStyle,
                                ]}
                            >
                                <HomeOrbs
                                    layer="targets"
                                    motion={motion}
                                    orbs={orbs}
                                    width={stageWidth}
                                    active={orbsActive}
                                    frozen={frozen}
                                    onFocusStation={onFocusStation}
                                    onTurnOn={onTurnOn}
                                    onTurnOff={onTurnOff}
                                />
                            </Animated.View>
                        ) : null}
                    </View>
                    <View
                        testID="home-feed"
                        onLayout={onFeedLayout}
                        style={{ paddingHorizontal: 16, gap: 12 }}
                    >
                        {feed}
                    </View>
                </ScrollView>
            </View>
        </CardBlurScope>
    );
}

/**
 * What the Home glass cards blur: on native with card blur, a
 * `CardBlurTarget` holding a copy of the Home sky (aligned to the window,
 * since the real `HomeSky` sits above the safe area outside this layout)
 * and the fixed orb scene. The feed's cards are siblings of the target, so
 * they never sample themselves. On web (CSS `backdrop-filter`) or with blur
 * off it renders the orb layer alone, exactly as before.
 */
function HomeCardBlurBackdrop({
    children,
}: {
    readonly children: React.ReactNode;
}) {
    const active = useCardBlurTargetActive();
    const { skin } = useAppAppearance();
    // Context, not the hook: tests render Home without a provider.
    const insets = React.useContext(SafeAreaInsetsContext);
    const window = useWindowDimensions();
    return (
        <CardBlurTarget style={StyleSheet.absoluteFill}>
            {active ? (
                <LinearGradient
                    pointerEvents="none"
                    colors={skin.home.sky}
                    locations={skin.home.skyLocations}
                    start={{ x: 0.5, y: 1 }}
                    end={{ x: 0.5, y: 0 }}
                    style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: -(insets?.top ?? 0),
                        height: window.height,
                    }}
                />
            ) : null}
            {children}
        </CardBlurTarget>
    );
}
