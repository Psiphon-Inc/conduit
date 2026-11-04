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
import { Platform, StyleSheet, View, useWindowDimensions } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { HomeOrbStill } from "@/src/components/home/orb/HomeOrbs";

/**
 * Figma “Illustration” (`1634:12702`) of Cloud setup · Sign in
 * (`1453:6029`), in its 393×852 frame units: layered clouds along the
 * bottom (a 957.94×540 frame centred on the screen, from y 312), the orb
 * resting in them (147px at 123/476.5, between the middle and front
 * clouds) and a hand reaching down to it from the right (372.3×221.85 at
 * 104/260.75, over everything). Clouds and hand are exported art
 * (`assets/images/cloud-setup`); the orb is the skin's Home orb paint.
 */
const ORB = { cx: 196.5, cy: 550, r: 73.5 } as const;
const HAND = { x: 104, y: 260.75, width: 372.3, height: 221.85 } as const;
const FRAME_WIDTH = 393;
const FRAME_HEIGHT = 852;
/**
 * The cloud images: Figma's cloud vectors rendered without the frame's
 * clip (x −300…1260, y −150…540 of the clouds frame, which starts at
 * −282.47/312), so wide windows show no cut edges. Bottom edge opaque white.
 */
const CLOUDS = { x: -582.47, y: 162, width: 1560, height: 690 } as const;
/**
 * The room the hand and orb need between the card and the footer: from the
 * hand's top to the orb's bottom (362.75) plus Figma's 82.5 from the orb to
 * the footer. Figma's own room (284–706, 422) lets the hand's transparent
 * top reach 23.25 above it; here the hand stays inside, so nothing it draws
 * can meet the card on any width.
 */
const SLOT = { height: 445.25, orbBottomGap: 82.5 } as const;
/** Below this the hand and orb no longer read; only the clouds remain. */
export const CLOUD_SETUP_ART_MIN_SCALE = 0.4;

/**
 * Web only: fades the arm's last fifth (CSS mask). Native windows that wide
 * (tablets) show the end as drawn.
 */
const HAND_END_FADE =
    Platform.OS === "web"
        ? ({
              maskImage: "linear-gradient(to right, #000 80%, transparent)",
              WebkitMaskImage:
                  "linear-gradient(to right, #000 80%, transparent)",
          } as object)
        : null;

const CLOUDS_BACK = require("@/assets/images/cloud-setup/clouds-back.webp");
const CLOUDS_FRONT = require("@/assets/images/cloud-setup/clouds-front.webp");
const HAND_ART = require("@/assets/images/cloud-setup/hand.webp");

/** Where the content leaves room for the art, in this layer's coordinates. */
export interface CloudSetupArtSlot {
    readonly top: number;
    readonly height: number;
}

/**
 * Full-screen illustration behind the sign-in step's content. Scaled so
 * the hand and orb fit the measured room between the card and the footer
 * (never up), centred, the orb's bottom kept 82.5 (scaled) above the
 * footer as drawn. When there is too little room (short screens, large
 * text) only the clouds remain. The clouds cover at least the screen width
 * and continue as plain white down to the screen bottom (their lower edge
 * is opaque white), so a taller footer never uncovers the backdrop.
 * Decorative: no touches, hidden from assistive technology, static.
 */
export function CloudSetupArt({
    slot,
}: {
    readonly slot: CloudSetupArtSlot | null;
}) {
    const { skin } = useAppAppearance();
    const window = useWindowDimensions();
    const scale = slot ? Math.min(1, slot.height / SLOT.height) : 0;
    const showFigure = slot !== null && scale >= CLOUD_SETUP_ART_MIN_SCALE;
    const figureScale = showFigure
        ? scale
        : Math.min(1, window.width / FRAME_WIDTH);
    // Design frame → layer: the orb's bottom is the anchor.
    const orbBottom = showFigure
        ? slot.top + slot.height - SLOT.orbBottomGap * scale
        : window.height - (FRAME_HEIGHT - (ORB.cy + ORB.r)) * figureScale;
    const centreX = window.width / 2;
    const at = (x: number, y: number) => ({
        left: centreX + (x - ORB.cx) * figureScale,
        top: orbBottom + (y - (ORB.cy + ORB.r)) * figureScale,
    });
    // Wider than the cloud images at this scale: grow them about their
    // bottom centre (the figure keeps its scale).
    const cloudScale = Math.max(figureScale, window.width / CLOUDS.width);
    const cloudsOrigin = at(CLOUDS.x, CLOUDS.y);
    const cloudsBottom = cloudsOrigin.top + CLOUDS.height * figureScale;
    const cloudsCentre = cloudsOrigin.left + (CLOUDS.width * figureScale) / 2;
    const clouds = {
        position: "absolute" as const,
        left: cloudsCentre - (CLOUDS.width * cloudScale) / 2,
        top: cloudsBottom - CLOUDS.height * cloudScale,
        width: CLOUDS.width * cloudScale,
        height: CLOUDS.height * cloudScale,
    };
    const orb = at(ORB.cx - ORB.r, ORB.cy - ORB.r);
    const hand = at(HAND.x, HAND.y);
    const cloudOpacity = skin.firstRun.cloudArtOpacity;
    // The hand image ends where Figma's phone frame cuts the arm; in a
    // window wide enough to show that end, it fades out instead.
    const handEndVisible =
        hand.left + HAND.width * figureScale < window.width - 0.5;
    return (
        <View
            testID="cloud-setup-art"
            pointerEvents="none"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            aria-hidden
            style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}
        >
            <Image
                source={CLOUDS_BACK}
                contentFit="fill"
                style={[clouds, { opacity: cloudOpacity }]}
            />
            {showFigure ? (
                <View
                    testID="cloud-setup-art-orb"
                    style={{ position: "absolute", ...orb }}
                >
                    <HomeOrbStill radius={ORB.r * figureScale} />
                </View>
            ) : null}
            <Image
                source={CLOUDS_FRONT}
                contentFit="fill"
                style={[clouds, { opacity: cloudOpacity }]}
            />
            <View
                style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: cloudsBottom - 1,
                    bottom: 0,
                    backgroundColor: "#FFFFFF",
                    opacity: cloudOpacity,
                }}
            />
            {showFigure ? (
                <Image
                    testID="cloud-setup-art-hand"
                    source={HAND_ART}
                    contentFit="fill"
                    style={[
                        {
                            position: "absolute",
                            ...hand,
                            width: HAND.width * figureScale,
                            height: HAND.height * figureScale,
                        },
                        handEndVisible ? HAND_END_FADE : null,
                    ]}
                />
            ) : null}
        </View>
    );
}
