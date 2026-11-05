import React from "react";
import { Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    AppearanceRadioMark,
    type AppearanceRadioRowProps,
} from "@/src/components/settings/AppearanceRadioMark";
import { SettingsDivider } from "@/src/components/settings/SettingsRows";
import { useFocusVisible } from "@/src/components/ui/focusVisible";

/**
 * Web radio row: a real HTML radio (same `name`) supplies Space/arrow-key
 * selection, focus and checked state that RN Web Pressable lacks. The input
 * covers the row transparently so the whole 56px row is the target; the
 * visible ring is the Figma radio. A press on the checked row re-applies it
 * (retrying a failed save), which `change` alone would not report.
 */
export function AppearanceRadioRow({
    id,
    label,
    checked,
    divider,
    onSelect,
}: AppearanceRadioRowProps) {
    const { skin } = useAppAppearance();
    const { focusVisible, onFocus, onBlur } = useFocusVisible();
    const [hovered, setHovered] = React.useState(false);
    return (
        <>
            {divider ? <SettingsDivider /> : null}
            <label
                data-testid={`appearance-${id}`}
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                style={{
                    position: "relative",
                    boxSizing: "border-box",
                    minHeight: 56,
                    padding: "0 8px 0 4px",
                    margin: "0 -4px",
                    borderRadius: 16,
                    display: "flex",
                    alignItems: "center",
                    gap: 11,
                    cursor: "pointer",
                    borderTop: divider
                        ? `0.5px solid ${skin.home.divider}`
                        : "none",
                    background: hovered ? skin.bottomNav.hover : "transparent",
                    outline: focusVisible ? `2px solid ${skin.accent}` : "none",
                    outlineOffset: 2,
                }}
            >
                <input
                    type="radio"
                    name="app-appearance"
                    value={id}
                    checked={checked}
                    aria-label={label}
                    onChange={() => onSelect(id)}
                    onClick={() => {
                        if (checked) onSelect(id);
                    }}
                    onFocus={onFocus}
                    onBlur={onBlur}
                    style={{
                        position: "absolute",
                        inset: 0,
                        width: "100%",
                        height: "100%",
                        margin: 0,
                        opacity: 0,
                        cursor: "pointer",
                    }}
                />
                {/* Visual content lets presses through to the covering input. */}
                <View
                    style={{
                        pointerEvents: "none",
                        flex: 1,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 11,
                    }}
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
                </View>
            </label>
        </>
    );
}
