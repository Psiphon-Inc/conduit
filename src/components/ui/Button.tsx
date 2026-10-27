import { ActivityIndicator, Pressable, Text } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useReducedMotionPreference } from "@/src/hooks";
import { palette, sharedStyles } from "@/src/styles";

/** Accessible action button; loading prevents duplicate submission without hiding its label. */
export function Button({
    label,
    onPress,
    variant = "primary",
    disabled = false,
    loading = false,
    testID,
}: {
    readonly label: string;
    readonly onPress: () => void;
    readonly variant?: "primary" | "secondary" | "destructive" | "ghost";
    readonly disabled?: boolean;
    readonly loading?: boolean;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const reducedMotion = useReducedMotionPreference();
    const blocked = disabled || loading;
    const filled = variant === "primary" || variant === "destructive";
    const text = blocked ? skin.text : filled ? palette.white : skin.text;
    const background = blocked
        ? variant === "primary"
            ? skin.disabledPrimarySurface
            : skin.controlSurface
        : variant === "primary"
          ? skin.action
          : variant === "destructive"
            ? palette.redShade2
            : variant === "secondary"
              ? skin.controlSurface
              : "transparent";
    return (
        <Pressable
            {...interaction}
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
                    backgroundColor: background,
                    borderWidth: hovered || pressed ? 2 : 1,
                    borderStyle:
                        disabled && variant === "primary" ? "dashed" : "solid",
                    borderColor:
                        variant === "destructive" && !blocked
                            ? palette.redShade2
                            : skin.accent,
                },
                focusStyle,
            ]}
        >
            {loading ? (
                <ActivityIndicator
                    accessible={false}
                    animating={!reducedMotion}
                    color={text}
                />
            ) : null}
            <Text style={[sharedStyles.mediumBodyFont, { color: text }]}>
                {label}
            </Text>
        </Pressable>
    );
}
