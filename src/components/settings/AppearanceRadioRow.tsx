import { Pressable, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { type AppAppearancePreference } from "@/src/appearance/appearancePreference";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";

export interface AppearanceRadioRowProps {
    readonly id: AppAppearancePreference;
    readonly label: string;
    readonly checked: boolean;
    readonly divider: boolean;
    readonly onSelect: (id: AppAppearancePreference) => void;
}

/** Figma radio (`1406:21180`): 20px ring, 2px outline, filled when checked. */
export function AppearanceRadioMark({
    checked,
}: {
    readonly checked: boolean;
}) {
    const { skin } = useAppAppearance();
    return (
        <View
            style={{
                width: 20,
                height: 20,
                borderRadius: 10,
                borderWidth: 2,
                borderColor: skin.home.outlineBorder,
                backgroundColor: checked
                    ? skin.home.outlineBorder
                    : "transparent",
            }}
        />
    );
}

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
                    borderTopWidth: divider ? 0.5 : 0,
                    borderTopColor: skin.home.divider,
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
    );
}
