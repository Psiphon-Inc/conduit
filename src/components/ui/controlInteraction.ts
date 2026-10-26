import React from "react";
import { Platform, type ViewStyle } from "react-native";

/** Shared instant hover/focus paint; no motion or opacity changes for reduced motion. */
export function useControlInteraction(focusColor: string): {
    readonly hovered: boolean;
    readonly focusStyle: ViewStyle;
    readonly onHoverIn: () => void;
    readonly onHoverOut: () => void;
    readonly onFocus: () => void;
    readonly onBlur: () => void;
} {
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    return {
        hovered,
        focusStyle:
            focused && Platform.OS === "web"
                ? {
                      outlineWidth: 2,
                      outlineColor: focusColor,
                      outlineStyle: "solid",
                      outlineOffset: 2,
                  }
                : {},
        onHoverIn: () => setHovered(true),
        onHoverOut: () => setHovered(false),
        onFocus: () => setFocused(true),
        onBlur: () => setFocused(false),
    };
}
