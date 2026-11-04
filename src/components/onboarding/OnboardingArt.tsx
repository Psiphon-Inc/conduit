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
import Svg, {
    Circle,
    ClipPath,
    Defs,
    Ellipse,
    G,
    LinearGradient,
    Path,
    RadialGradient,
    Stop,
} from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    HomeOrbStill,
    HomeOrbStillShapes,
} from "@/src/components/home/orb/HomeOrbs";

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

/** Figma “Art · Welcome” (`1621:12474`) fills the 361×268 panel. */
const WELCOME_FRAME = { width: 361, height: 268 } as const;
/**
 * Everything under the orb, as one image: the soft white glow, the floor
 * ripples, the hole glow, the tunnel opening and depth, the light beam.
 */
const WELCOME_TUNNEL = require("@/assets/images/onboarding/welcome-tunnel.webp");
/** The tunnel's front rim (over the orb), at 95–265 × 185–242. */
const WELCOME_FRONT_RIM = require("@/assets/images/onboarding/welcome-front-rim.webp");
const WELCOME_FRONT_RIM_FRAME = { x: 95, y: 185, width: 170, height: 57 };
/** The orb rising out of the tunnel: everything above the rim's centre line
 * plus the rim's lower half (Figma's “Orb mask (above front rim)”). */
const WELCOME_ORB_MASK =
    "M361 212H255C255 223.046 221.421 232 180 232C138.579 232 105 223.046 105 212H0V0H361V212Z";
const WELCOME_ORB = { cx: 180, cy: 174, r: 56, haloR: 76 } as const;
const WELCOME_PARTICLES = [
    { cx: 120, cy: 120, r: 7 },
    { cx: 248, cy: 104, r: 5 },
    { cx: 226, cy: 52, r: 6 },
] as const;
const WELCOME_SPARKS = [
    { cx: 215.5, cy: 129.5, r: 1.5, color: "#D9C4FA" },
    { cx: 111.5, cy: 97.5, r: 1.5, color: "#F59E87" },
    { cx: 252, cy: 74, r: 2, color: "#D9C4FA" },
] as const;

/**
 * Welcome's art: an orb rising out of a glowing tunnel in a rippling floor,
 * under a beam of light, with a few small orbs and sparks around it. The
 * tunnel and its front rim are exported art; the orb (with its halo, drawn
 * over it as in Figma) and the small orbs use the skin's Home orb paint, so
 * Classic Dark gets its own orbs. Scaled to fit the panel (never past
 * Figma's size relative to it) and centred; static, decorative.
 */
export function WelcomeArt({
    panelWidth,
    panelHeight,
}: {
    readonly panelWidth: number;
    readonly panelHeight: number;
}) {
    const { skin } = useAppAppearance();
    const id = React.useId().replace(/[^a-zA-Z0-9]/g, "");
    const scale = Math.min(
        panelWidth / WELCOME_FRAME.width,
        panelHeight / WELCOME_FRAME.height,
    );
    const width = WELCOME_FRAME.width * scale;
    const height = WELCOME_FRAME.height * scale;
    const viewBox = `0 0 ${WELCOME_FRAME.width} ${WELCOME_FRAME.height}`;
    const layer = { position: "absolute" as const, left: 0, top: 0 };
    return (
        <View
            testID="onboarding-art-welcome"
            pointerEvents="none"
            style={{ width, height }}
        >
            <Image
                testID="onboarding-art-welcome-tunnel"
                source={WELCOME_TUNNEL}
                contentFit="fill"
                accessible={false}
                style={[layer, { width, height }]}
            />
            <Svg width={width} height={height} viewBox={viewBox} style={layer}>
                <Defs>
                    <ClipPath id={`welcomeMask${id}`}>
                        <Path d={WELCOME_ORB_MASK} />
                    </ClipPath>
                    <RadialGradient
                        id={`welcomeHalo${id}`}
                        cx={WELCOME_ORB.cx}
                        cy={WELCOME_ORB.cy}
                        r={WELCOME_ORB.haloR}
                        gradientUnits="userSpaceOnUse"
                    >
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
                    {/* Figma's tunnel shade on the orb's lower edge. */}
                    <LinearGradient
                        id={`welcomeShade${id}`}
                        x1={0}
                        y1={192}
                        x2={0}
                        y2={232}
                        gradientUnits="userSpaceOnUse"
                    >
                        <Stop
                            offset={0.35}
                            stopColor="#4A2E7A"
                            stopOpacity={0}
                        />
                        <Stop
                            offset={1}
                            stopColor="#4A2E7A"
                            stopOpacity={0.7}
                        />
                    </LinearGradient>
                </Defs>
                <G clipPath={`url(#welcomeMask${id})`}>
                    <HomeOrbStillShapes
                        cx={WELCOME_ORB.cx}
                        cy={WELCOME_ORB.cy}
                        radius={WELCOME_ORB.r}
                    />
                    <Circle
                        cx={WELCOME_ORB.cx}
                        cy={WELCOME_ORB.cy}
                        r={WELCOME_ORB.haloR}
                        fill={`url(#welcomeHalo${id})`}
                    />
                    <Ellipse
                        cx={180}
                        cy={212}
                        rx={75}
                        ry={20}
                        fill={`url(#welcomeShade${id})`}
                    />
                </G>
            </Svg>
            <Image
                source={WELCOME_FRONT_RIM}
                contentFit="fill"
                accessible={false}
                style={{
                    position: "absolute",
                    left: WELCOME_FRONT_RIM_FRAME.x * scale,
                    top: WELCOME_FRONT_RIM_FRAME.y * scale,
                    width: WELCOME_FRONT_RIM_FRAME.width * scale,
                    height: WELCOME_FRONT_RIM_FRAME.height * scale,
                }}
            />
            <Svg width={width} height={height} viewBox={viewBox} style={layer}>
                {WELCOME_PARTICLES.map((particle) => (
                    <HomeOrbStillShapes
                        key={`${particle.cx}:${particle.cy}`}
                        cx={particle.cx}
                        cy={particle.cy}
                        radius={particle.r}
                    />
                ))}
                {WELCOME_SPARKS.map((spark) => (
                    <Circle
                        key={`${spark.cx}:${spark.cy}`}
                        cx={spark.cx}
                        cy={spark.cy}
                        r={spark.r}
                        fill={spark.color}
                        fillOpacity={0.85}
                    />
                ))}
            </Svg>
        </View>
    );
}
