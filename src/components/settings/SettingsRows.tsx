import React from "react";
import {
    ActivityIndicator,
    Platform,
    Pressable,
    Text,
    View,
} from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    SettingsChevron,
    SettingsIcon,
    type SettingsIconName,
} from "@/src/components/settings/settingsIcons";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { glassCardMarker } from "@/src/components/ui/glassCard";
import { useReducedMotionPreference } from "@/src/hooks";

/**
 * Settings grouped glass card (Figma `1406:20860`): uppercase Jura Bold 14
 * heading, card radius 24 with 12×4 padding and a white 0.5 rim. Paint is
 * the opaque, APCA-measured Home tokens (`#1A0F30` text on light); no
 * text opacity anywhere.
 */
export function SettingsGroup({
    heading,
    testID,
    children,
}: {
    readonly heading?: string;
    readonly testID?: string;
    readonly children: React.ReactNode;
}) {
    const { skin } = useAppAppearance();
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
                    backgroundColor: skin.home.cardSurface,
                    borderColor: skin.home.cardBorder,
                    borderWidth: 0.5,
                    borderRadius: 24,
                    paddingHorizontal: 12,
                    paddingVertical: 4,
                    overflow: "hidden",
                    ...(Platform.OS === "web"
                        ? { backdropFilter: "blur(14px)" }
                        : null),
                }}
            >
                {children}
            </View>
        </View>
    );
}

export interface SettingsRowProps {
    readonly label: string;
    readonly secondary?: string | null;
    /** Current value shown before the chevron (“Classic Light”). */
    readonly value?: string | null;
    /** Test ID of the value text (e.g. `quiet-hours-from-value`). */
    readonly valueTestID?: string;
    readonly icon?: SettingsIconName;
    /** Custom leading content in the 24px well (existing platform assets). */
    readonly leading?: React.ReactNode;
    /** Navigation rows show a chevron; actions (Send Diagnostic) do not. */
    readonly chevron?: boolean;
    /** Static trailing control (switch); the row itself is then not pressable. */
    readonly trailing?: React.ReactNode;
    readonly onPress?: () => void;
    readonly disabled?: boolean;
    readonly loading?: boolean;
    /** Separator above this row (every row after the first in a card). */
    readonly divider?: boolean;
    readonly testID?: string;
    readonly accessibilityRole?: "button" | "link";
    readonly accessibilityHint?: string;
}

/**
 * One Settings row: 56 tall, 72 with a secondary line; 24px icon well,
 * 16/24 Medium label, 14/20 Medium secondary/value, chevron 14.6. Pressable
 * rows get hover 8% / press 12% and the shared focus ring; a 44px+ target.
 */
export const SettingsRow = React.forwardRef<View, SettingsRowProps>(
    function SettingsRow(
        {
            label,
            secondary,
            value,
            valueTestID,
            icon,
            leading,
            chevron = false,
            trailing,
            onPress,
            disabled = false,
            loading = false,
            divider = false,
            testID,
            accessibilityRole = "button",
            accessibilityHint,
        },
        ref,
    ) {
        const { skin } = useAppAppearance();
        const reducedMotion = useReducedMotionPreference();
        const { hovered, focusStyle, ...interaction } = useControlInteraction(
            skin.accent,
        );
        const blocked = disabled || loading;
        const content = (
            <>
                {leading || icon ? (
                    <View
                        style={{
                            width: 24,
                            height: 24,
                            alignItems: "center",
                            justifyContent: "center",
                        }}
                    >
                        {leading ??
                            (icon ? (
                                <SettingsIcon
                                    name={icon}
                                    color={skin.home.text}
                                />
                            ) : null)}
                    </View>
                ) : null}
                <View
                    style={
                        value
                            ? // The value ellipsizes before the label wraps.
                              { flexShrink: 0, maxWidth: "62%", gap: 1 }
                            : { flex: 1, minWidth: 0, gap: 1 }
                    }
                >
                    <Text
                        style={{
                            fontFamily: "JuraMedium",
                            fontSize: 16,
                            lineHeight: 24,
                            color: skin.home.text,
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
                </View>
                {value ? (
                    <Text
                        testID={valueTestID}
                        numberOfLines={1}
                        style={{
                            flex: 1,
                            minWidth: 0,
                            textAlign: "right",
                            fontFamily: "JuraMedium",
                            fontSize: 14,
                            lineHeight: 20,
                            color: skin.home.secondaryText,
                        }}
                    >
                        {value}
                    </Text>
                ) : null}
                {trailing}
                {loading ? (
                    <ActivityIndicator
                        accessible={false}
                        animating={!reducedMotion}
                        color={skin.home.text}
                    />
                ) : chevron ? (
                    <SettingsChevron color={skin.home.secondaryText} />
                ) : null}
            </>
        );
        const rowStyle = {
            minHeight: secondary ? 72 : 56,
            paddingVertical: 8,
            paddingLeft: 4,
            paddingRight: 8,
            marginHorizontal: -4,
            borderRadius: 16,
            flexDirection: "row" as const,
            alignItems: "center" as const,
            gap: 11,
        };
        if (!onPress)
            return (
                <>
                    {divider ? <SettingsDivider /> : null}
                    <View ref={ref} testID={testID} style={rowStyle}>
                        {content}
                    </View>
                </>
            );
        return (
            <>
                {divider ? <SettingsDivider /> : null}
                <Pressable
                    {...interaction}
                    ref={ref}
                    testID={testID}
                    accessibilityRole={accessibilityRole}
                    accessibilityLabel={[label, value, secondary]
                        .filter(Boolean)
                        .join(", ")}
                    accessibilityHint={accessibilityHint}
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
            </>
        );
    },
);

/** Full-width card separator (Figma `Separator`, divider token). */
export function SettingsDivider() {
    const { skin } = useAppAppearance();
    return (
        <View
            accessible={false}
            style={{ height: 0.5, backgroundColor: skin.home.divider }}
        />
    );
}

/** Tab-root title (Figma: Jura 28, 56 tall at inset + 8). */
export function SettingsTitle({ title }: { readonly title: string }) {
    const { skin } = useAppAppearance();
    return (
        <View
            testID="settings-header"
            style={{ height: 56, justifyContent: "center" }}
        >
            <Text
                accessibilityRole="header"
                testID="settings-title"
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
    );
}

/** Caption under a card (helpers, notices); 14/20 opaque text. */
export function SettingsCaption({
    text,
    testID,
    error = false,
}: {
    readonly text: string | null | undefined;
    readonly testID?: string;
    readonly error?: boolean;
}) {
    const { skin } = useAppAppearance();
    if (!text) return null;
    return (
        <Text
            testID={testID}
            accessibilityRole={error ? "alert" : undefined}
            accessibilityLiveRegion={error ? "polite" : undefined}
            style={{
                paddingHorizontal: 18,
                fontFamily: "JuraMedium",
                fontSize: 14,
                lineHeight: 20,
                color: error ? skin.home.errorText : skin.home.text,
            }}
        >
            {text}
        </Text>
    );
}
