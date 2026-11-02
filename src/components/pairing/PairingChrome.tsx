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
import { type Href, router, useLocalSearchParams } from "expo-router";
import React from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { AccountIcon } from "@/src/components/account/accountIcons";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useReducedMotionPreference } from "@/src/hooks";
import { sharedStyles } from "@/src/styles";

const SETTINGS_HREF: Href = "/(app)/settings";
const HOME_HREF: Href = "/(app)";

/**
 * Sub-page header matching Account: back row “‹ Settings” above the
 * Jura 28/36 title (Figma `1440:8588`). Kept local until folds the back
 * row into the shared `ScreenHeader` (a review finding). Opened from
 * Home's Personal Pairing card (`?from=home`) the row reads “‹ Home”.
 */
export function PairingHeader({ title }: { readonly title: string }) {
    const { t } = useTranslation();
    const { from } = useLocalSearchParams<{ from?: string }>();
    const fromHome = from === "home";
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <View>
            <Pressable
                {...interaction}
                testID="pairing-back"
                accessibilityRole="button"
                accessibilityLabel={t(
                    fromHome
                        ? "HOME_BACK_ACCESSIBILITY_I18N.string"
                        : "PAIRING_BACK_ACCESSIBILITY_I18N.string",
                )}
                onPress={() => {
                    if (router.canGoBack()) router.back();
                    else router.replace(fromHome ? HOME_HREF : SETTINGS_HREF);
                }}
                style={({ pressed }) => [
                    {
                        alignSelf: "flex-start",
                        minHeight: 44,
                        minWidth: 44,
                        marginLeft: -8,
                        paddingRight: 8,
                        borderRadius: 12,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 2,
                        backgroundColor: pressed
                            ? skin.bottomNav.pressed
                            : hovered
                              ? skin.bottomNav.hover
                              : "transparent",
                    },
                    focusStyle,
                ]}
            >
                <AccountIcon name="back" size={29} color={skin.home.text} />
                <Text
                    style={{
                        fontFamily: "JuraMedium",
                        fontSize: 17,
                        lineHeight: 22,
                        color: skin.home.text,
                    }}
                >
                    {t(fromHome ? "HOME_I18N.string" : "SETTINGS_I18N.string")}
                </Text>
            </Pressable>
            <View style={{ minHeight: 44, justifyContent: "center" }}>
                <Text
                    accessibilityRole="header"
                    style={{
                        fontFamily: "JuraRegular",
                        fontSize: 28,
                        lineHeight: 36,
                        color: skin.home.text,
                    }}
                >
                    {title}
                </Text>
            </View>
        </View>
    );
}

/** Figma `icon/link` (20px frame, stroke 1.875); colour from the skin. */
export function PairingLinkIcon({
    size,
    color,
}: {
    readonly size: number;
    readonly color: string;
}) {
    return (
        <Svg
            width={size}
            height={size}
            viewBox="0 0 20 20"
            fill="none"
            aria-hidden
        >
            <Path
                d="M8.125 11.875L11.875 8.125M8.75 5.625L10 4.375C11.25 3.125 13.125 3.125 14.375 4.375C15.625 5.625 15.625 7.5 14.375 8.75L13.125 10M11.25 14.375L10 15.625C8.75 16.875 6.875 16.875 5.625 15.625C4.375 14.375 4.375 12.5 5.625 11.25L6.875 10"
                stroke={color}
                strokeWidth={1.875}
                strokeLinecap="round"
            />
        </Svg>
    );
}

/**
 * Danger outline button (Figma Button Style=Danger) with a disabled state:
 * the `AccountDangerButton` paint (APCA-checked `errorText`), plus a
 * dashed outline when there is no acknowledged link to reset.
 */
export const PairingDangerButton = React.forwardRef<
    View,
    {
        readonly label: string;
        readonly onPress: () => void;
        readonly disabled?: boolean;
        readonly loading?: boolean;
        readonly testID?: string;
    }
>(function PairingDangerButton(
    { label, onPress, disabled = false, loading = false, testID },
    ref,
) {
    const { skin } = useAppAppearance();
    const reducedMotion = useReducedMotionPreference();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const blocked = disabled || loading;
    const color = disabled ? skin.home.text : skin.home.errorText;
    return (
        <Pressable
            {...interaction}
            ref={ref}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled: blocked, busy: loading }}
            aria-busy={loading}
            disabled={blocked}
            onPress={() => {
                if (!blocked) onPress();
            }}
            style={({ pressed }) => [
                {
                    minHeight: 48,
                    minWidth: 44,
                    paddingHorizontal: 16,
                    paddingVertical: 10,
                    borderRadius: 12,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    borderWidth: !blocked && (hovered || pressed) ? 2 : 1.5,
                    borderStyle: disabled ? "dashed" : "solid",
                    borderColor: disabled ? skin.home.outlineBorder : color,
                    backgroundColor:
                        !blocked && pressed
                            ? skin.bottomNav.pressed
                            : !blocked && hovered
                              ? skin.bottomNav.hover
                              : "transparent",
                },
                focusStyle,
            ]}
        >
            {loading ? (
                <ActivityIndicator
                    accessible={false}
                    animating={!reducedMotion}
                    color={color}
                />
            ) : null}
            <Text style={[sharedStyles.mediumBodyFont, { color }]}>
                {label}
            </Text>
        </Pressable>
    );
});
