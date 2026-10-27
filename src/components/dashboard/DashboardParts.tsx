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
import { useTranslation } from "react-i18next";
import {
    ActivityIndicator,
    Pressable,
    Text,
    View,
    type ViewStyle,
} from "react-native";
import { Circle, Defs, RadialGradient, Stop, Svg } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { Identicon } from "@/src/components/Identicon";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useReducedMotionPreference } from "@/src/hooks";

/** Glass card (Figma “Glass card · data shared”): radius 24, 0.5 white rim. */
export function DashboardGlassCard({
    children,
    style,
    testID,
}: {
    readonly children: React.ReactNode;
    readonly style?: ViewStyle;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <View
            testID={testID}
            style={[
                {
                    backgroundColor: skin.home.cardSurface,
                    borderColor: skin.home.cardBorder,
                    borderWidth: 0.5,
                    borderRadius: 24,
                    padding: 16,
                    gap: 12,
                    overflow: "hidden",
                },
                style,
            ]}
        >
            {children}
        </View>
    );
}

/** Uppercase section heading (Jura Bold 14, 8pt inset). */
export function DashboardSectionHeading({
    children,
}: {
    readonly children: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <Text
            accessibilityRole="header"
            style={{
                paddingLeft: 8,
                fontFamily: "JuraBold",
                fontSize: 14,
                lineHeight: 18,
                textTransform: "uppercase",
                color: skin.home.text,
            }}
        >
            {children}
        </Text>
    );
}

/** 48pt Outline or text action used by the Dashboard empty states. */
export function DashboardActionButton({
    label,
    onPress,
    testID,
    variant,
}: {
    readonly label: string;
    readonly onPress: () => void;
    readonly testID: string;
    readonly variant: "outline" | "text";
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const outline = variant === "outline";
    return (
        <Pressable
            {...interaction}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            style={[
                {
                    minHeight: 48,
                    minWidth: 44,
                    borderRadius: 12,
                    paddingHorizontal: outline ? 16 : 8,
                    alignItems: "center",
                    justifyContent: "center",
                    alignSelf: outline ? "stretch" : "center",
                    backgroundColor: outline
                        ? hovered
                            ? skin.home.homeCardSurface
                            : skin.home.outlineSurface
                        : hovered
                          ? skin.segmentedControl.hoverSurface
                          : "transparent",
                    borderWidth: outline ? 1.5 : 0,
                    borderColor: skin.home.outlineBorder,
                },
                focusStyle,
            ]}
        >
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 16,
                    lineHeight: 22,
                    letterSpacing: 0.32,
                    color: outline ? skin.home.text : skin.chart.emptyAction,
                }}
            >
                {label}
            </Text>
        </Pressable>
    );
}

/** Message box that replaces the chart (never an empty grid). */
export function DashboardEmptyPanel({
    message,
    action,
    testID,
}: {
    readonly message: string;
    readonly action?: React.ReactNode;
    readonly testID: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <View
            testID={testID}
            style={{
                backgroundColor: skin.chart.emptySurface,
                borderRadius: 14,
                padding: 16,
                gap: 6,
                alignItems: "center",
            }}
        >
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 14,
                    lineHeight: 20,
                    textAlign: "center",
                    color: skin.home.text,
                }}
            >
                {message}
            </Text>
            {action}
        </View>
    );
}

/** Chart-sized loading placeholder; announces progress, keeps layout. */
export function DashboardLoadingPanel() {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    const reducedMotion = useReducedMotionPreference();
    return (
        <View
            testID="dash-loading"
            accessibilityRole="progressbar"
            accessibilityLabel={t("DASHBOARD_LOADING_I18N.string")}
            style={{
                height: 160,
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
            }}
        >
            <ActivityIndicator
                accessible={false}
                animating={!reducedMotion}
                color={skin.home.text}
            />
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 14,
                    color: skin.home.text,
                }}
            >
                {t("DASHBOARD_LOADING_I18N.string")}
            </Text>
        </View>
    );
}

/** Personal (purple) / Public (peach) station orb, 40pt (Figma “orb”). */
export function DashboardConduitOrb({
    scope,
}: {
    readonly scope: "personal" | "public";
}) {
    const { skin } = useAppAppearance();
    const id = `dash-orb-${scope}-${skin.id}`;
    return (
        <Svg width={40} height={40} viewBox="0 0 40 40">
            <Defs>
                <RadialGradient
                    id={id}
                    cx="20"
                    cy="20"
                    r="20"
                    gradientUnits="userSpaceOnUse"
                >
                    <Stop offset="0" stopColor={skin.chart.orbCenter} />
                    <Stop
                        offset="1"
                        stopColor={
                            scope === "personal"
                                ? skin.chart.personalOrb
                                : skin.chart.publicOrb
                        }
                    />
                </RadialGradient>
            </Defs>
            <Circle cx={20} cy={20} r={20} fill={`url(#${id})`} />
        </Svg>
    );
}

/**
 * YOUR CONDUITS badge (40pt, Figma `1485:11151` “orb” slot): the generated
 * Identicon of the row's real Conduit ID, as the pre-2.6 Dashboard showed it.
 * Until the ID is known the scope orb holds the slot (never a fixture ID).
 * Decorative: the row's single accessible element names the scope and short
 * ID (the ID is never spelled out). The outer slot keeps the test ID UI
 * tests look for; the drawing inside is hidden from assistive technology
 * (Android `no-hide-descendants`, iOS `accessibilityElementsHidden`, web
 * `aria-hidden`).
 */
export function DashboardConduitBadge({
    scope,
    conduitId,
}: {
    readonly scope: "personal" | "public";
    readonly conduitId: string | null;
}) {
    return (
        <View
            testID={
                conduitId
                    ? `dash-conduit-${scope}-identicon`
                    : `dash-conduit-${scope}-orb`
            }
            accessible={false}
            style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                overflow: "hidden",
            }}
        >
            <View
                testID={`dash-conduit-${scope}-badge-art`}
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
                aria-hidden
            >
                {conduitId ? (
                    <Identicon value={conduitId} size={40} />
                ) : (
                    <DashboardConduitOrb scope={scope} />
                )}
            </View>
        </View>
    );
}

/** Legend item: 14×3 swatch in the series colour plus its name. */
export function DashboardLegendItem({
    label,
    color,
}: {
    readonly label: string;
    readonly color: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View
                style={{
                    width: 14,
                    height: 3,
                    borderRadius: 2,
                    backgroundColor: color,
                }}
            />
            <Text
                style={{
                    fontFamily: "JuraMedium",
                    fontSize: 12,
                    lineHeight: 16,
                    color: skin.home.text,
                }}
            >
                {label}
            </Text>
        </View>
    );
}
