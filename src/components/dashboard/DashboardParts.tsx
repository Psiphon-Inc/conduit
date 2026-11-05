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
import { Pressable, Text, View, type ViewStyle } from "react-native";
import { Circle, Defs, RadialGradient, Stop, Svg } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { Identicon } from "@/src/components/Identicon";
import {
    DASHBOARD_CHART_PANEL_RADIUS,
    DASHBOARD_CONDUITS_CARD,
    DASHBOARD_CONDUIT_BADGE_SIZE,
    DASHBOARD_CONDUIT_ROW,
    DASHBOARD_CONDUIT_SCOPE_PILL,
    DASHBOARD_CONDUIT_SCOPE_PILLS,
    DASHBOARD_CONDUIT_SCOPE_PILL_TEXT,
    DASHBOARD_CONDUIT_TEXT_COLUMN,
    DASHBOARD_LEGEND_TEXT,
} from "@/src/components/dashboard/dashboardLayout";
import { useGlassCardSurface } from "@/src/components/ui/GlassCardBlur";
import { SKELETON_HIDDEN_PROPS } from "@/src/components/ui/Skeleton";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { glassCardMarker } from "@/src/components/ui/glassCard";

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
    const card = useGlassCardSurface(24);
    return (
        <View
            {...glassCardMarker(skin.id)}
            testID={testID}
            style={[
                {
                    ...card.surfaceStyle,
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
            {card.backdrop}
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
                borderRadius: DASHBOARD_CHART_PANEL_RADIUS,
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

/**
 * Station orb, 40pt (Figma “orb”): a row is one Conduit ID with both scopes
 * merged, so the orb blends the Personal (purple) and Public (peach) orb
 * colours around the white centre.
 */
export function DashboardConduitOrb() {
    const { skin } = useAppAppearance();
    const id = `dash-orb-${skin.id}`;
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
                    <Stop offset="0.6" stopColor={skin.chart.personalOrb} />
                    <Stop offset="1" stopColor={skin.chart.publicOrb} />
                </RadialGradient>
            </Defs>
            <Circle cx={20} cy={20} r={20} fill={`url(#${id})`} />
        </Svg>
    );
}

/**
 * YOUR CONDUITS badge (40pt, Figma `1485:11151` “orb” slot): the generated
 * Identicon of the row's real Conduit ID, as the pre-2.6 Dashboard showed it.
 * Until the ID is known the station orb holds the slot (never a fixture ID).
 * Decorative: the row's single accessible element names the station and short
 * ID (the ID is never spelled out). The outer slot keeps the test ID UI
 * tests look for (`{rowTestID}-identicon` / `-orb`); the drawing inside
 * (`{rowTestID}-badge-art`) is hidden from assistive technology (Android
 * `no-hide-descendants`, iOS `accessibilityElementsHidden`, web
 * `aria-hidden`).
 */
export function DashboardConduitBadge({
    rowTestID,
    conduitId,
}: {
    readonly rowTestID: string;
    readonly conduitId: string | null;
}) {
    return (
        <View
            testID={conduitId ? `${rowTestID}-identicon` : `${rowTestID}-orb`}
            accessible={false}
            style={{
                width: DASHBOARD_CONDUIT_BADGE_SIZE,
                height: DASHBOARD_CONDUIT_BADGE_SIZE,
                borderRadius: DASHBOARD_CONDUIT_BADGE_SIZE / 2,
                overflow: "hidden",
            }}
        >
            <View
                testID={`${rowTestID}-badge-art`}
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
                aria-hidden
            >
                {conduitId ? (
                    <Identicon value={conduitId} size={40} />
                ) : (
                    <DashboardConduitOrb />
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
            <Text style={[DASHBOARD_LEGEND_TEXT, { color: skin.home.text }]}>
                {label}
            </Text>
        </View>
    );
}

/**
 * YOUR CONDUITS card: rows separated by 1pt dividers. Shared by the real
 * rows and the loading skeleton so both have the same card geometry.
 */
export function DashboardConduitsCard({
    children,
}: {
    readonly children: React.ReactNode;
}) {
    const { skin } = useAppAppearance();
    return (
        <DashboardGlassCard style={DASHBOARD_CONDUITS_CARD}>
            {React.Children.toArray(children).map((child, index) => (
                // The row's own key (the Conduit ID) keeps row identity.
                <View key={React.isValidElement(child) ? child.key : index}>
                    {index > 0 ? (
                        <View
                            style={{
                                height: 1,
                                backgroundColor: skin.home.divider,
                            }}
                        />
                    ) : null}
                    {child}
                </View>
            ))}
        </DashboardGlassCard>
    );
}

/**
 * One YOUR CONDUITS row's layout: badge, text column (kind, ID, optional
 * scope split) and trailing count. Used by the real row and the skeleton
 * row (`hidden`: not accessible, not focusable), so their heights match.
 */
export function DashboardConduitRowLayout({
    testID,
    accessibilityLabel,
    hidden = false,
    badge,
    kind,
    id,
    scopes,
    trailing,
}: {
    readonly testID: string;
    readonly accessibilityLabel?: string;
    readonly hidden?: boolean;
    readonly badge: React.ReactNode;
    readonly kind: React.ReactNode;
    readonly id: React.ReactNode;
    readonly scopes: React.ReactNode;
    readonly trailing: React.ReactNode;
}) {
    return (
        <View
            testID={testID}
            {...(hidden
                ? SKELETON_HIDDEN_PROPS
                : { accessible: true, accessibilityLabel })}
            style={DASHBOARD_CONDUIT_ROW}
        >
            {badge}
            <View style={DASHBOARD_CONDUIT_TEXT_COLUMN}>
                {kind}
                {id}
                {scopes}
            </View>
            {trailing}
        </View>
    );
}

/** Personal / Public pill (both for a `mixed` ID) on a Cloud row. */
export function DashboardConduitScopePills({
    labels,
    testID,
}: {
    readonly labels: readonly string[];
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    return (
        <View testID={testID} style={DASHBOARD_CONDUIT_SCOPE_PILLS}>
            {labels.map((label) => (
                <View
                    key={label}
                    style={{
                        ...DASHBOARD_CONDUIT_SCOPE_PILL,
                        borderColor: skin.home.outlineBorder,
                    }}
                >
                    <Text
                        numberOfLines={1}
                        style={{
                            ...DASHBOARD_CONDUIT_SCOPE_PILL_TEXT,
                            color: skin.home.text,
                        }}
                    >
                        {label}
                    </Text>
                </View>
            ))}
        </View>
    );
}
