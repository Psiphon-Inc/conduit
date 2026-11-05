import {
    ActivityIndicator,
    type GestureResponderEvent,
    Pressable,
    Text,
    View,
} from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { rgbFromHexColor, rgbaFromRgb } from "@/src/common/colorUtils";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useReducedMotionPreference } from "@/src/hooks";

/** Figma Button label: Conduit/Body, Jura Medium 16/22, tracking 2% (0.32). */
export const BUTTON_LABEL_FONT = {
    fontFamily: "JuraMedium",
    fontSize: 16,
    lineHeight: 22,
    letterSpacing: 0.32,
} as const;

/** Shared state-layer opacities (hover 8%, press 12%). */
export const BUTTON_HOVER_ALPHA = 0.08;
export const BUTTON_PRESS_ALPHA = 0.12;

/**
 * Accessible action button; loading prevents duplicate submission without
 * hiding its label.
 *
 * `primary` is the Figma Button primary (e.g. setup sign-in `1453:6029`):
 * `home.actionPrimary` fill with the `home.onActionPrimary` label (`#FFFFFF`
 * on `#4E3677` light, `#F1F8FC` on `#23495A` dark), radius 12, no border.
 * Hover/press lay an 8% / 12% wash of the label colour over the fill, which
 * shows on both skins (the old 1→2px border was the fill colour in light, so
 * hover was invisible there). Disabled/loading primary keep the distinct
 * `disabledPrimarySurface` with the skin text colour; disabled adds a dashed
 * outline.
 *
 * `destructive` is the Figma “Danger” style (`1182:522`): 48px, radius 12,
 * 1.5px danger outline and danger label, no fill, using the opaque
 * APCA-checked `skin.home.errorText` in every state (the earlier filled red
 * variant measured Lc 71). Loading keeps the danger paint; disabled adds a
 * dashed outline like disabled Primary.
 *
 * `text` is the Figma “Text” style (Skip tour, Not now, Privacy Policy): no
 * fill or border, label in the text-action colour (`chart.emptyAction`,
 * `#4E3677` light / `#F1F8FC` dark) or `textColor` where the surface needs
 * another opaque colour for APCA; hover/press use the bottom-nav washes.
 */
export function Button({
    label,
    onPress,
    variant = "primary",
    disabled = false,
    loading = false,
    testID,
    textColor,
    accessibilityLabel,
    onPressIn,
    onPressOut,
}: {
    readonly label: string;
    readonly onPress: () => void;
    readonly variant?:
        | "primary"
        | "secondary"
        | "destructive"
        | "ghost"
        | "text";
    readonly disabled?: boolean;
    readonly loading?: boolean;
    readonly testID?: string;
    /** `text` variant only: overrides the label colour. */
    readonly textColor?: string;
    /** Accessible name when it must differ from the visible label. */
    readonly accessibilityLabel?: string;
    /** A pointer or key goes down / up on the button (not on assistive
     * technology activation, which only calls `onPress`). */
    readonly onPressIn?: (event: GestureResponderEvent) => void;
    readonly onPressOut?: () => void;
}) {
    const { skin } = useAppAppearance();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const reducedMotion = useReducedMotionPreference();
    const blocked = disabled || loading;
    const danger = variant === "destructive";
    const textOnly = variant === "text";
    const filledPrimary = variant === "primary" && !blocked;
    const text = danger
        ? skin.home.errorText
        : textOnly
          ? (textColor ?? skin.chart.emptyAction)
          : filledPrimary
            ? skin.home.onActionPrimary
            : skin.text;
    const background =
        danger || textOnly
            ? "transparent"
            : blocked
              ? variant === "primary"
                  ? skin.disabledPrimarySurface
                  : skin.controlSurface
              : variant === "primary"
                ? skin.home.actionPrimary
                : variant === "secondary"
                  ? skin.controlSurface
                  : "transparent";
    return (
        <Pressable
            {...interaction}
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel ?? label}
            accessibilityState={{ disabled: blocked, busy: loading }}
            aria-busy={loading}
            disabled={blocked}
            onPressIn={onPressIn}
            onPressOut={onPressOut}
            onPress={() => {
                if (!blocked) onPress();
            }}
            style={({ pressed }) => [
                {
                    minHeight: 48,
                    minWidth: 44,
                    paddingHorizontal: textOnly ? 8 : 16,
                    paddingVertical: 10,
                    borderRadius: 12,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    overflow: "hidden",
                    backgroundColor:
                        (danger || textOnly) && !blocked && pressed
                            ? skin.bottomNav.pressed
                            : (danger || textOnly) && !blocked && hovered
                              ? skin.bottomNav.hover
                              : background,
                    borderWidth: borderWidthFor({
                        filledPrimary: filledPrimary || textOnly,
                        danger,
                        active: hovered || pressed,
                    }),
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
            {({ pressed }) => (
                <>
                    {filledPrimary && (hovered || pressed) ? (
                        <View
                            pointerEvents="none"
                            style={{
                                position: "absolute",
                                top: 0,
                                right: 0,
                                bottom: 0,
                                left: 0,
                                backgroundColor: rgbaFromRgb(
                                    rgbFromHexColor(skin.home.onActionPrimary),
                                    pressed
                                        ? BUTTON_PRESS_ALPHA
                                        : BUTTON_HOVER_ALPHA,
                                ),
                            }}
                        />
                    ) : null}
                    {loading ? (
                        <ActivityIndicator
                            accessible={false}
                            animating={!reducedMotion}
                            color={text}
                        />
                    ) : null}
                    <Text style={[BUTTON_LABEL_FONT, { color: text }]}>
                        {label}
                    </Text>
                </>
            )}
        </Pressable>
    );
}

/**
 * Filled primary has no border (its hover is the wash); Danger keeps 1.5;
 * the others thicken from 1 to 2 on hover/press.
 */
function borderWidthFor({
    filledPrimary,
    danger,
    active,
}: {
    readonly filledPrimary: boolean;
    readonly danger: boolean;
    readonly active: boolean;
}): number {
    if (filledPrimary) return 0;
    if (danger) return 1.5;
    return active ? 2 : 1;
}
