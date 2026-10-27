import { ActivityIndicator, Pressable, Text } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useReducedMotionPreference } from "@/src/hooks";
import { palette, sharedStyles } from "@/src/styles";

/**
 * Accessible action button; loading prevents duplicate submission without
 * hiding its label. `destructive` is the Figma “Danger” style (`1182:522`):
 * 48px, radius 12, 1.5px danger outline and danger label, no fill, using the
 * opaque APCA-checked `skin.home.errorText` in every state (the earlier
 * filled red variant measured Lc 71). Loading keeps the danger paint;
 * disabled adds a dashed outline like disabled Primary.
 */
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
    const danger = variant === "destructive";
    const text = danger
        ? skin.home.errorText
        : blocked
          ? skin.text
          : variant === "primary"
            ? palette.white
            : skin.text;
    const background = danger
        ? "transparent"
        : blocked
          ? variant === "primary"
              ? skin.disabledPrimarySurface
              : skin.controlSurface
          : variant === "primary"
            ? skin.action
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
                    backgroundColor:
                        danger && !blocked && pressed
                            ? skin.bottomNav.pressed
                            : danger && !blocked && hovered
                              ? skin.bottomNav.hover
                              : background,
                    borderWidth: hovered || pressed ? 2 : danger ? 1.5 : 1,
                    borderStyle:
                        disabled &&
                        (variant === "primary" || variant === "destructive")
                            ? "dashed"
                            : "solid",
                    borderColor: danger ? skin.home.errorText : skin.accent,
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
