import React from "react";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    SWITCH_CONTROL_WEB_TARGET,
    type SwitchControlProps,
} from "@/src/components/ui/switchControlProps";

const VISUAL = { width: 40, height: 20, track: 14 } as const;

/**
 * Web switch (F2). RN Web's Switch is a 40×20 checkbox with the browser
 * outline; this keeps the same 40×20 paint but a real `role="switch"`
 * checkbox (Space toggles natively) covers a 48×44 target whose negative
 * margins leave the row layout unchanged. Hover 8% and the shared 2px
 * accent ring paint the target.
 */
export function SwitchControl({
    accessibilityLabel,
    value,
    onValueChange,
    activeTrackColor,
    thumbColor,
    disabled = false,
    testID,
}: SwitchControlProps) {
    const { skin } = useAppAppearance();
    const [focused, setFocused] = React.useState(false);
    const [hovered, setHovered] = React.useState(false);
    const { width, height } = SWITCH_CONTROL_WEB_TARGET;
    return (
        <label
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            style={{
                position: "relative",
                boxSizing: "border-box",
                flexShrink: 0,
                width,
                height,
                margin: `${-(height - VISUAL.height) / 2}px ${-(width - VISUAL.width) / 2}px`,
                borderRadius: height / 2,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: disabled ? "default" : "pointer",
                background:
                    hovered && !disabled ? skin.bottomNav.hover : "transparent",
                outline: focused ? `2px solid ${skin.accent}` : "none",
                outlineOffset: 2,
            }}
        >
            <input
                type="checkbox"
                role="switch"
                data-testid={testID}
                aria-label={accessibilityLabel}
                checked={value}
                disabled={disabled}
                onChange={(event) => onValueChange(event.target.checked)}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    margin: 0,
                    opacity: 0,
                    cursor: "inherit",
                }}
            />
            <span
                aria-hidden="true"
                style={{
                    position: "relative",
                    width: VISUAL.width,
                    height: VISUAL.height,
                    pointerEvents: "none",
                }}
            >
                <span
                    style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: (VISUAL.height - VISUAL.track) / 2,
                        height: VISUAL.track,
                        borderRadius: VISUAL.track / 2,
                        // Off keeps RN Web's unpainted track (no false colour).
                        background: value ? activeTrackColor : "transparent",
                        transition: "background-color 100ms",
                    }}
                />
                <span
                    style={{
                        position: "absolute",
                        top: 0,
                        left: value ? VISUAL.width - VISUAL.height : 0,
                        width: VISUAL.height,
                        height: VISUAL.height,
                        borderRadius: VISUAL.height / 2,
                        background: thumbColor,
                        boxShadow: "0px 1px 3px rgba(0,0,0,0.5)",
                        transition: "left 100ms",
                    }}
                />
            </span>
        </label>
    );
}
