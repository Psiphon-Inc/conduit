import { Pressable, Text } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    AppearanceRadioMark,
    type AppearanceRadioRowProps,
} from "@/src/components/settings/AppearanceRadioMark";
import { SettingsDivider } from "@/src/components/settings/SettingsRows";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";

/**
 * Native radio row: the whole 56px row is one screen-reader radio with
 * checked state; selecting applies at once (no Save). Selecting the checked
 * row again re-applies it, which retries a failed save.
 */
export function AppearanceRadioRow({
    id,
    label,
    checked,
    divider,
    onSelect,
}: AppearanceRadioRowProps) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    return (
        <>
            {divider ? <SettingsDivider /> : null}
            <Pressable
                {...interaction}
                testID={`appearance-${id}`}
                accessibilityRole="radio"
                accessibilityState={{ checked }}
                accessibilityLabel={label}
                onPress={() => onSelect(id)}
                style={({ pressed }) => [
                    {
                        minHeight: 56,
                        paddingLeft: 4,
                        paddingRight: 8,
                        marginHorizontal: -4,
                        borderRadius: 16,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 11,
                        backgroundColor: pressed
                            ? skin.bottomNav.pressed
                            : hovered
                              ? skin.bottomNav.hover
                              : "transparent",
                    },
                    focusStyle,
                ]}
            >
                <Text
                    style={{
                        flex: 1,
                        fontFamily: "JuraMedium",
                        fontSize: 16,
                        lineHeight: 24,
                        color: skin.home.text,
                    }}
                >
                    {label}
                </Text>
                <AppearanceRadioMark checked={checked} />
            </Pressable>
        </>
    );
}
