import { type ReactNode } from "react";
import { Pressable, Text, View, type ViewStyle } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { sharedStyles } from "@/src/styles";

/** Static rows leave trailing controls accessible; pressable rows must not nest interactive controls. */
export function ListRow({
    label,
    secondary,
    value,
    trailing,
    onPress,
    disabled = false,
}: {
    readonly label: string;
    readonly secondary?: string;
    readonly value?: string;
    readonly trailing?: ReactNode;
    readonly onPress?: () => void;
    readonly disabled?: boolean;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const style: ViewStyle = {
        minHeight: 56,
        paddingVertical: 10,
        paddingHorizontal: 8,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        borderRadius: 10,
        borderBottomWidth: 1,
        borderBottomColor: skin.border,
    };
    const content = (
        <>
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                    style={[sharedStyles.mediumBodyFont, { color: skin.text }]}
                >
                    {label}
                </Text>
                {secondary ? (
                    <Text
                        style={{
                            fontFamily: "JuraRegular",
                            fontSize: 14,
                            lineHeight: 20,
                            color: skin.mutedText,
                        }}
                    >
                        {secondary}
                    </Text>
                ) : null}
            </View>
            {value ? (
                <Text
                    style={[
                        sharedStyles.mediumBodyFont,
                        { color: skin.text, flexShrink: 1, textAlign: "right" },
                    ]}
                >
                    {value}
                </Text>
            ) : null}
            {trailing}
        </>
    );
    return onPress ? (
        <Pressable
            {...interaction}
            accessibilityRole="button"
            accessibilityLabel={[label, secondary, value]
                .filter(Boolean)
                .join(", ")}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={() => {
                if (!disabled) onPress();
            }}
            style={({ pressed }) => [
                style,
                {
                    backgroundColor:
                        !disabled && (hovered || pressed)
                            ? skin.controlSurface
                            : "transparent",
                },
                focusStyle,
            ]}
        >
            {content}
        </Pressable>
    ) : (
        <View style={style}>{content}</View>
    );
}
