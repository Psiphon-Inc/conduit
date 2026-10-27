import { ActivityIndicator, Pressable, Text } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useReducedMotionPreference } from "@/src/hooks";
import { sharedStyles } from "@/src/styles";

/**
 * Figma Button style “Danger” (`1182:522`): 48px, radius 12, 1.5px danger
 * outline and danger label, no fill. Same contract as the shared Button:
 * loading keeps the label, exposes busy/disabled and blocks duplicate
 * presses. Uses the opaque, APCA-checked `skin.home.errorText` colour; the
 * shared Button's filled destructive variant measures Lc 71 (white #E0E0E0
 * on #952C1C) and does not match the Figma Danger style.
 */
export function AccountDangerButton({
    label,
    onPress,
    loading = false,
    testID,
}: {
    readonly label: string;
    readonly onPress: () => void;
    readonly loading?: boolean;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    const reducedMotion = useReducedMotionPreference();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const color = skin.home.errorText;
    return (
        <Pressable
            {...interaction}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled: loading, busy: loading }}
            aria-busy={loading}
            disabled={loading}
            onPress={() => {
                if (!loading) onPress();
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
                    borderWidth: hovered || pressed ? 2 : 1.5,
                    borderColor: color,
                    backgroundColor:
                        !loading && pressed
                            ? skin.bottomNav.pressed
                            : !loading && hovered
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
}
