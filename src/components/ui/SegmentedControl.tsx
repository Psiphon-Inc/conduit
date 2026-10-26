import { Pressable, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { type SegmentedControlProps } from "@/src/components/ui/segmentedControlProps";
import { sharedStyles } from "@/src/styles";

/** Native radio group; selection changes data in place and never starts an animation. */
export function SegmentedControl<Value extends string>({
    label,
    options,
    value,
    onChange,
    disabled = false,
}: SegmentedControlProps<Value>) {
    const { skin } = useAppAppearance();
    return (
        <View
            accessibilityRole="radiogroup"
            accessibilityLabel={label}
            style={{
                flexDirection: "row",
                flexWrap: "wrap",
                gap: 4,
                padding: 4,
                borderRadius: 14,
                backgroundColor: skin.segmentedControl.groupSurface,
            }}
        >
            {options.map((option) => {
                const checked = option.value === value;
                const blocked = disabled || Boolean(option.disabled);
                return (
                    <Pressable
                        key={option.value}
                        accessibilityRole="radio"
                        accessibilityLabel={option.label}
                        accessibilityState={{ checked, disabled: blocked }}
                        disabled={blocked}
                        onPress={() => {
                            if (!blocked) onChange(option.value);
                        }}
                        style={{
                            minWidth: 44,
                            minHeight: 44,
                            flexGrow: 1,
                            alignItems: "center",
                            justifyContent: "center",
                            padding: 8,
                            borderRadius: 10,
                            backgroundColor: checked
                                ? skin.segmentedControl.selectedSurface
                                : skin.segmentedControl.idleSurface,
                        }}
                    >
                        <Text
                            style={[
                                sharedStyles.mediumBodyFont,
                                { color: checked ? "#FFFFFF" : skin.text },
                            ]}
                        >
                            {option.label}
                        </Text>
                    </Pressable>
                );
            })}
        </View>
    );
}
