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
import { Image } from "expo-image";
import React from "react";
import { View } from "react-native";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { HomeOrbStill } from "@/src/components/home/orb/HomeOrbs";

/** Figma's illustration panel height: the art below is drawn for it. */
export const ONBOARDING_ART_PANEL_HEIGHT = 268;

export type OnboardingArtKind = "privacy" | "notifications";

/**
 * Figma “Art · Privacy” (`1621:12497`) and “Art · Stay up to date”
 * (`1626:12667`), in their own frame units: an orb with a soft halo, and a
 * glass badge (shield with the network glyph, or a bell) over its lower
 * right. The badges are exported art (`assets/images/onboarding`, @3x);
 * the orb and halo are drawn with the skin's Home orb paint.
 */
const ART: Readonly<
    Record<
        OnboardingArtKind,
        {
            readonly width: number;
            readonly height: number;
            readonly badge: number;
            readonly badgeFrame: {
                readonly x: number;
                readonly y: number;
                readonly width: number;
                readonly height: number;
            };
        }
    >
> = {
    privacy: {
        width: 217.5,
        height: 207.5,
        badge: require("@/assets/images/onboarding/privacy-shield.webp"),
        badgeFrame: { x: 132, y: 104, width: 85.5, height: 100.24 },
    },
    notifications: {
        width: 222.65,
        height: 207.52,
        badge: require("@/assets/images/onboarding/notifications-bell.webp"),
        badgeFrame: { x: 128, y: 95, width: 94.65, height: 109 },
    },
};
/** Halo (207.5) and orb (152.6, inset 27.5) in frame units. */
const HALO_DIAMETER = 207.5;
const ORB_INSET = 27.5;
const ORB_DIAMETER = 152.6;

/**
 * The art for Your privacy and Stay up to date, scaled with the
 * illustration panel (`panelHeight` / 268, as drawn) and centred in it by
 * the caller. Decorative and static: the panel hides it from assistive
 * technology, and nothing moves (Reduce Motion needs nothing).
 */
export function OnboardingArt({
    kind,
    panelHeight,
}: {
    readonly kind: OnboardingArtKind;
    readonly panelHeight: number;
}) {
    const { skin } = useAppAppearance();
    const art = ART[kind];
    const scale = panelHeight / ONBOARDING_ART_PANEL_HEIGHT;
    const haloId = `onboardingHalo${React.useId().replace(/[^a-zA-Z0-9]/g, "")}`;
    const halo = HALO_DIAMETER * scale;
    return (
        <View
            testID={`onboarding-art-${kind}`}
            pointerEvents="none"
            style={{ width: art.width * scale, height: art.height * scale }}
        >
            <Svg
                width={halo}
                height={halo}
                style={{ position: "absolute", left: 0, top: 0 }}
            >
                <Defs>
                    <RadialGradient id={haloId} cx="50%" cy="50%" r="50%">
                        <Stop
                            offset={0.55}
                            stopColor={skin.home.orb.ring}
                            stopOpacity={0.45}
                        />
                        <Stop
                            offset={1}
                            stopColor={skin.home.orb.ring}
                            stopOpacity={0}
                        />
                    </RadialGradient>
                </Defs>
                <Circle
                    cx={halo / 2}
                    cy={halo / 2}
                    r={halo / 2}
                    fill={`url(#${haloId})`}
                />
            </Svg>
            <View
                style={{
                    position: "absolute",
                    left: ORB_INSET * scale,
                    top: ORB_INSET * scale,
                }}
            >
                <HomeOrbStill radius={(ORB_DIAMETER / 2) * scale} />
            </View>
            <Image
                testID={`onboarding-art-${kind}-badge`}
                source={art.badge}
                contentFit="contain"
                accessible={false}
                style={{
                    position: "absolute",
                    left: art.badgeFrame.x * scale,
                    top: art.badgeFrame.y * scale,
                    width: art.badgeFrame.width * scale,
                    height: art.badgeFrame.height * scale,
                }}
            />
        </View>
    );
}
