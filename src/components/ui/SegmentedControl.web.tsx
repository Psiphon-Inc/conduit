import React from "react";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { type SegmentedControlProps } from "@/src/components/ui/segmentedControlProps";

/** Real HTML radios provide roving focus, arrow keys, Space, and disabled-option skipping. */
export function SegmentedControl<Value extends string>({
    label,
    options,
    value,
    onChange,
    disabled = false,
}: SegmentedControlProps<Value>) {
    const { skin } = useAppAppearance();
    const name = React.useId();
    const inputs = React.useRef(new Map<Value, HTMLInputElement>());
    function navigate(
        event: React.KeyboardEvent<HTMLInputElement>,
        current: Value,
    ) {
        if (
            !["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(
                event.key,
            )
        )
            return;
        event.preventDefault();
        const enabled = options.filter(
            (option) => !disabled && !option.disabled,
        );
        const index = enabled.findIndex((option) => option.value === current);
        const direction =
            event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
        const next =
            enabled[(index + direction + enabled.length) % enabled.length];
        if (next) {
            inputs.current.get(next.value)?.focus();
            onChange(next.value);
        }
    }
    return (
        <div
            role="radiogroup"
            aria-label={label}
            style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 4,
                padding: 4,
                borderRadius: 14,
                backgroundColor: skin.segmentedControl.groupSurface,
            }}
        >
            <style>{`.conduit-segment:focus-within { outline: 2px solid; outline-offset: 2px; } .conduit-segment:hover { box-shadow: inset 0 0 0 1px currentColor; }`}</style>
            {options.map((option) => {
                const checked = option.value === value;
                const blocked = disabled || Boolean(option.disabled);
                return (
                    <label
                        className="conduit-segment"
                        key={option.value}
                        style={{
                            position: "relative",
                            boxSizing: "border-box",
                            minWidth: 44,
                            minHeight: 44,
                            flexGrow: 1,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            padding: 8,
                            borderRadius: 10,
                            fontFamily: "JuraMedium",
                            fontSize: 16,
                            lineHeight: "24px",
                            color: checked ? "#FFFFFF" : skin.text,
                            outlineColor: skin.accent,
                            backgroundColor: checked
                                ? skin.segmentedControl.selectedSurface
                                : skin.segmentedControl.idleSurface,
                            cursor: blocked ? "default" : "pointer",
                        }}
                    >
                        <input
                            ref={(input) => {
                                if (input)
                                    inputs.current.set(option.value, input);
                                else inputs.current.delete(option.value);
                            }}
                            type="radio"
                            name={name}
                            value={option.value}
                            checked={checked}
                            disabled={blocked}
                            onKeyDown={(event) => navigate(event, option.value)}
                            onChange={() => onChange(option.value)}
                            aria-label={option.label}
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
                        {option.label}
                    </label>
                );
            })}
        </div>
    );
}
