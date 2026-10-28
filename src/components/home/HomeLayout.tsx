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
    ActivityIndicator,
    type LayoutChangeEvent,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    type ScrollViewProps,
    View,
} from "react-native";
// Gesture-handler ScrollView so station sliders can block its scroll while dragging.
import { ScrollView } from "react-native-gesture-handler";
import Animated, {
    useAnimatedStyle,
    useSharedValue,
} from "react-native-reanimated";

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
import { APP_MAX_CONTENT_WIDTH } from "@/src/constants";

/** Home cards (ActionsArea) end 12 above the floating nav. */
export const HOME_CARDS_NAV_GAP = 12;
/** Navigation clearance includes a 16 gap above the nav. */
const NAVIGATION_CONTENT_GAP = 16;
/** Minimum gap between the last station card and the Home cards. */
export const HOME_ACTIONS_GAP = 16;

/** Where the orbs sit in the column: directly below the Home header. */
export const HOME_ORB_LAYER_TOP = HOME_HEADER_TOP_GAP + HOME_HEADER_HEIGHT;

/**
 * Bottom padding of the Home scroll content: with Home cards they end 12
 * above the nav (`clearance − 16 + 12`), otherwise the plain clearance.
 */
export function homeScrollPaddingBottom(
    navigationClearance: number,
    hasActions: boolean,
): number {
    return hasActions
        ? navigationClearance - NAVIGATION_CONTENT_GAP + HOME_CARDS_NAV_GAP
        : navigationClearance;
}

/**
 * Home composition (2.6 device review), shared by Home and the visual lab:
 *
 * - The orb scene is a **fixed** layer below the header, behind everything
 *   (the sky is the caller's, behind it). It never scrolls, never re-renders
 *   on scroll and is clipped only at the screen edges, so the glow continues
 *   under the header.
 * - Only the cards scroll. The scroll content starts with a transparent
 *   spacer as tall as the orb stage (so scroll 0 matches the previous
 *   composition), then the station cards, then a flexible gap and the Home
 *   cards (ActionsArea) in normal flow: short content keeps the Home cards
 *   12 above the nav, longer content pushes them down instead of overlaying
 *   a station card.
 * - The orb buttons live in that spacer, translated by the scroll offset so
 *   they stay over the fixed orbs; cards scrolled over an orb also cover its
 *   button, and a drag that starts on an orb still scrolls the cards.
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
    cards,
    onCardsLayout,
    actions,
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
    readonly cards: React.ReactNode;
    readonly onCardsLayout?: (event: LayoutChangeEvent) => void;
    /** `ActionsArea` (renders nothing when there is no Home card). */
    readonly actions: React.ReactNode;
    readonly navigationClearance: number;
}) {
    const motion = useHomeOrbMotion();
    const scrollY = useSharedValue(0);
    const [actionsHeight, setActionsHeight] = React.useState(0);
    const hasActions = actionsHeight > 0;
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
        <View style={{ flex: 1, overflow: "hidden" }}>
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
                        <ActivityIndicator size="small" color={loadingColor} />
                    </View>
                )}
            </View>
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
                        flexGrow: 1,
                        paddingBottom: homeScrollPaddingBottom(
                            navigationClearance,
                            hasActions,
                        ),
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
                                />
                            </Animated.View>
                        ) : null}
                    </View>
                    <View
                        testID="home-station-cards"
                        onLayout={onCardsLayout}
                        style={{ paddingHorizontal: 16, gap: 12 }}
                    >
                        {cards}
                    </View>
                    <View
                        style={{
                            flexGrow: 1,
                            minHeight: hasActions ? HOME_ACTIONS_GAP : 0,
                        }}
                    />
                    <View
                        onLayout={(event) =>
                            setActionsHeight(event.nativeEvent.layout.height)
                        }
                        style={{ paddingHorizontal: 16 }}
                    >
                        {actions}
                    </View>
                </ScrollView>
            </View>
        </View>
    );
}
