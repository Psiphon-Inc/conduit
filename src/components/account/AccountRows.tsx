import React from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    AccountIcon,
    type AccountIconName,
} from "@/src/components/account/accountIcons";
import { SettingsIcon } from "@/src/components/settings/settingsIcons";
import { useGlassCardSurface } from "@/src/components/ui/GlassCardBlur";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { glassCardMarker } from "@/src/components/ui/glassCard";
import { useReducedMotionPreference } from "@/src/hooks";

/**
 * Account grouped glass rows (Figma `1427:9534` / `1427:9263`): optional
 * uppercase heading, glass card (radius 24, padding 12×4), rows 72 tall with
 * a secondary line or 56 without, 24px icon well, 16/24 label and 14/20
 * secondary text. Colours are the opaque Home tokens (APCA-checked),
 * so no text opacity is used.
 */
export function AccountGroup({
    heading,
    testID,
    children,
}: {
    readonly heading?: string;
    readonly testID?: string;
    readonly children: React.ReactNode;
}) {
    const { skin } = useAppAppearance();
    const card = useGlassCardSurface(24);
    return (
        <View testID={testID} style={{ gap: 6 }}>
            {heading ? (
                <Text
                    accessibilityRole="header"
                    style={{
                        paddingHorizontal: 18,
                        fontFamily: "JuraBold",
                        fontSize: 14,
                        lineHeight: 18,
                        textTransform: "uppercase",
                        color: skin.home.text,
                    }}
                >
                    {heading}
                </Text>
            ) : null}
            <View
                {...glassCardMarker(skin.id)}
                style={{
                    ...card.surfaceStyle,
                    borderColor: skin.home.cardBorder,
                    borderWidth: 0.5,
                    borderRadius: 24,
                    paddingHorizontal: 12,
                    paddingVertical: 4,
                    overflow: "hidden",
                }}
            >
                {card.backdrop}
                {children}
            </View>
        </View>
    );
}

/** `monogram: null` (no email) draws the generic person glyph in the avatar. */
export type AccountRowLeading =
    | { readonly icon: AccountIconName }
    | { readonly monogram: string | null };

/**
 * One Account row. With `onPress` it is a button (hover 8%, press 12%, 2px
 * focus ring); without, a static row. `loading` keeps the row's size, shows a
 * spinner in place of the chevron and blocks presses.
 */
export const AccountRow = React.forwardRef<
    View,
    {
        readonly label: string;
        readonly secondary?: string | null;
        readonly leading: AccountRowLeading;
        readonly chip?: string | null;
        readonly danger?: boolean;
        readonly chevron?: boolean;
        readonly onPress?: () => void;
        readonly disabled?: boolean;
        readonly loading?: boolean;
        readonly divider?: boolean;
        readonly testID?: string;
    }
>(function AccountRow(
    {
        label,
        secondary,
        leading,
        chip,
        danger = false,
        chevron = false,
        onPress,
        disabled = false,
        loading = false,
        divider = false,
        testID,
    },
    ref,
) {
    const { skin } = useAppAppearance();
    const reducedMotion = useReducedMotionPreference();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const color = danger ? skin.home.errorText : skin.home.text;
    const blocked = disabled || loading;
    const tall = Boolean(secondary || chip || "monogram" in leading);
    const content = (
        <>
            {"icon" in leading ? (
                <View
                    style={{
                        width: 24,
                        height: 24,
                        alignItems: "center",
                        justifyContent: "center",
                    }}
                >
                    <AccountIcon name={leading.icon} size={20} color={color} />
                </View>
            ) : (
                <View
                    style={{
                        width: 36,
                        height: 36,
                        borderRadius: 18,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: skin.home.actionPrimary,
                    }}
                >
                    {leading.monogram ? (
                        <Text
                            accessible={false}
                            style={{
                                fontFamily: "JuraBold",
                                fontSize: 17,
                                lineHeight: 22,
                                color: skin.home.onActionPrimary,
                            }}
                        >
                            {leading.monogram}
                        </Text>
                    ) : (
                        <View testID="account-avatar-person">
                            <SettingsIcon
                                name="account"
                                color={skin.home.onActionPrimary}
                            />
                        </View>
                    )}
                </View>
            )}
            <View style={{ flex: 1, minWidth: 0, gap: chip ? 4 : 1 }}>
                <Text
                    style={{
                        fontFamily: "JuraMedium",
                        fontSize: 16,
                        lineHeight: 24,
                        color,
                    }}
                >
                    {label}
                </Text>
                {secondary ? (
                    <Text
                        style={{
                            fontFamily: "JuraMedium",
                            fontSize: 14,
                            lineHeight: 20,
                            color: skin.home.secondaryText,
                        }}
                    >
                        {secondary}
                    </Text>
                ) : null}
                {chip ? <AccountChip label={chip} /> : null}
            </View>
            {loading ? (
                <ActivityIndicator
                    accessible={false}
                    animating={!reducedMotion}
                    color={color}
                />
            ) : chevron ? (
                <AccountIcon
                    name="chevron"
                    size={14.6336}
                    color={skin.home.secondaryText}
                />
            ) : null}
        </>
    );
    const rowStyle = {
        minHeight: tall ? 72 : 56,
        paddingVertical: 8,
        paddingLeft: 4,
        paddingRight: 8,
        marginHorizontal: -4,
        borderRadius: 16,
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 11,
        borderTopWidth: divider ? 0.5 : 0,
        borderTopColor: skin.home.divider,
    };
    if (!onPress)
        return (
            <View ref={ref} testID={testID} style={rowStyle}>
                {content}
            </View>
        );
    return (
        <Pressable
            {...interaction}
            ref={ref}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={[label, secondary, chip]
                .filter(Boolean)
                .join(", ")}
            accessibilityState={{ disabled: blocked, busy: loading }}
            aria-busy={loading}
            disabled={blocked}
            onPress={() => {
                if (!blocked) onPress();
            }}
            style={({ pressed }) => [
                rowStyle,
                {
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
            {content}
        </Pressable>
    );
});

/** Status pill (Figma Badge `1183:116`); 12px minimum caption, opaque text. */
export function AccountChip({ label }: { readonly label: string }) {
    const { skin } = useAppAppearance();
    return (
        <View
            style={{
                alignSelf: "flex-start",
                borderWidth: 1,
                borderColor: skin.home.outlineBorder,
                borderRadius: 999,
                paddingHorizontal: 8,
                paddingVertical: 2,
            }}
        >
            <Text
                style={{
                    fontFamily: "JuraBold",
                    fontSize: 12,
                    lineHeight: 16,
                    letterSpacing: 0.2,
                    color: skin.home.text,
                }}
            >
                {label}
            </Text>
        </View>
    );
}
