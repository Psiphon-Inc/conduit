import React from "react";
import { Platform, type ViewStyle } from "react-native";

import {
    type FocusTargetEvent,
    useFocusVisible,
} from "@/src/components/ui/focusVisible";

/**
 * Shared instant hover/focus paint; no motion or opacity changes for reduced
 * motion. The web focus ring follows `:focus-visible` (`useFocusVisible`):
 * keyboard focus paints it, a mouse click or touch tap does not.
 */
export function useControlInteraction(focusColor: string): {
    readonly hovered: boolean;
    readonly focusStyle: ViewStyle;
    readonly onHoverIn: () => void;
    readonly onHoverOut: () => void;
    readonly onFocus: (event?: FocusTargetEvent) => void;
    readonly onBlur: () => void;
} {
    const [hovered, setHovered] = React.useState(false);
    const { focusVisible, onFocus, onBlur } = useFocusVisible();
    return {
        hovered,
        focusStyle:
            focusVisible && Platform.OS === "web"
                ? {
                      outlineWidth: 2,
                      outlineColor: focusColor,
                      outlineStyle: "solid",
                      outlineOffset: 2,
                  }
                : {},
        onHoverIn: () => setHovered(true),
        onHoverOut: () => setHovered(false),
        onFocus,
        onBlur,
    };
}
