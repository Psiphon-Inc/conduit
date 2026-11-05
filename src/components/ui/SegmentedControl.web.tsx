import React from "react";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    SEGMENTED_CONTROL_BORDER,
    SEGMENTED_CONTROL_GEOMETRY,
    SEGMENTED_CONTROL_MIN_HIT,
    SEGMENTED_CONTROL_PADDING,
    SEGMENTED_CONTROL_SLIDE_MS,
    type SegmentedControlProps,
} from "@/src/components/ui/segmentedControlProps";

const SEGMENTED_CONTROL_STYLE_ID = "conduit-segmented-control-style";
// The ring is for keyboard focus only: the second rule removes it again
// when the focused radio was clicked or tapped (not `:focus-visible`). A
// browser without `:has()` drops that rule and keeps the ring.
const SEGMENTED_CONTROL_CSS = `
.conduit-segment:focus-within { outline: 2px solid var(--conduit-segment-focus); outline-offset: 2px; box-shadow: 0 0 0 2px var(--conduit-segment-focus-gap); }
.conduit-segment:focus-within:not(:has(:focus-visible)) { outline: none; box-shadow: none; }
@media (hover: hover) { .conduit-segment[data-blocked="false"][data-checked="false"]:hover { background-color: var(--conduit-segment-hover); } }
`;

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/**
 * Live `prefers-reduced-motion`. Kept local so the shared primitive does not
 * import the app-wide hooks module (and its storage/crypto dependencies).
 */
function usePrefersReducedMotion(): boolean {
    const query = React.useMemo(
        () =>
            typeof window !== "undefined" &&
            typeof window.matchMedia === "function"
                ? window.matchMedia(REDUCED_MOTION_QUERY)
                : null,
        [],
    );
    return React.useSyncExternalStore(
        (notify) => {
            query?.addEventListener("change", notify);
            return () => query?.removeEventListener("change", notify);
        },
        () => query?.matches ?? false,
        () => false,
    );
}

/**
 * One shared stylesheet for every segmented control (no per-instance
 * `<style>` elements). Idempotent across instances and remounts.
 */
export function ensureSegmentedControlStyles(doc?: Document): void {
    const target = doc ?? (typeof document === "undefined" ? null : document);
    if (!target || target.getElementById(SEGMENTED_CONTROL_STYLE_ID)) return;
    const style = target.createElement("style");
    style.id = SEGMENTED_CONTROL_STYLE_ID;
    style.textContent = SEGMENTED_CONTROL_CSS;
    target.head.appendChild(style);
}

/**
 * Web connected glass track. Real HTML radios provide roving focus, arrow
 * keys, Space, and disabled-option skipping; the thumb slides 200ms with a
 * CSS transform, instantly with `prefers-reduced-motion`.
 */
export function SegmentedControl<Value extends string>({
    label,
    options,
    value,
    onChange,
    disabled = false,
    size = "default",
    testID,
}: SegmentedControlProps<Value>) {
    const { skin } = useAppAppearance();
    const paint = skin.segmentedControl;
    const geometry = SEGMENTED_CONTROL_GEOMETRY[size];
    const reducedMotion = usePrefersReducedMotion();
    const name = React.useId();
    const inputs = React.useRef(new Map<Value, HTMLInputElement>());
    const selectedIndex = options.findIndex((option) => option.value === value);
    const hitHeight = Math.max(geometry.height, SEGMENTED_CONTROL_MIN_HIT);
    const hitOverflow = (hitHeight - geometry.height) / 2;
    React.useInsertionEffect(() => ensureSegmentedControlStyles(), []);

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
            data-testid={testID}
            style={
                {
                    position: "relative",
                    boxSizing: "border-box",
                    display: "flex",
                    height: geometry.height,
                    margin: `${hitOverflow}px 0`,
                    padding: SEGMENTED_CONTROL_PADDING,
                    borderRadius: geometry.radius,
                    border: `${SEGMENTED_CONTROL_BORDER}px solid ${paint.trackBorder}`,
                    backgroundColor: paint.trackSurface,
                    "--conduit-segment-focus": skin.accent,
                    "--conduit-segment-focus-gap": skin.bottomNav.focusGap,
                    "--conduit-segment-hover": paint.hoverSurface,
                } as React.CSSProperties
            }
        >
            {selectedIndex >= 0 ? (
                <div
                    aria-hidden="true"
                    data-testid={testID ? `${testID}-thumb` : undefined}
                    style={{
                        position: "absolute",
                        top: SEGMENTED_CONTROL_PADDING,
                        bottom: SEGMENTED_CONTROL_PADDING,
                        left: SEGMENTED_CONTROL_PADDING,
                        width: `calc((100% - ${2 * SEGMENTED_CONTROL_PADDING}px) / ${options.length})`,
                        borderRadius: geometry.thumbRadius,
                        backgroundColor: paint.thumbSurface,
                        boxShadow: `0px 2px 6px ${paint.thumbShadow}`,
                        transform: `translateX(${selectedIndex * 100}%)`,
                        transition: reducedMotion
                            ? "none"
                            : `transform ${SEGMENTED_CONTROL_SLIDE_MS}ms ease-out`,
                        pointerEvents: "none",
                    }}
                />
            ) : null}
            {options.map((option) => {
                const checked = option.value === value;
                const blocked = disabled || Boolean(option.disabled);
                return (
                    <label
                        className="conduit-segment"
                        data-checked={checked ? "true" : "false"}
                        data-blocked={blocked ? "true" : "false"}
                        key={option.value}
                        style={{
                            position: "relative",
                            boxSizing: "border-box",
                            minWidth: SEGMENTED_CONTROL_MIN_HIT,
                            flex: "1 1 0",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            padding: "0 6px",
                            borderRadius: geometry.thumbRadius,
                            fontFamily: checked ? "JuraBold" : "JuraMedium",
                            fontSize: geometry.fontSize,
                            lineHeight: "normal",
                            whiteSpace: "nowrap",
                            color: blocked
                                ? paint.disabledText
                                : checked
                                  ? paint.selectedText
                                  : paint.idleText,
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
                            data-testid={option.testID}
                            onKeyDown={(event) => navigate(event, option.value)}
                            onChange={() => onChange(option.value)}
                            aria-label={option.label}
                            style={{
                                position: "absolute",
                                left: 0,
                                right: 0,
                                // Grow the target to 44px beyond the visual track.
                                top: -(
                                    SEGMENTED_CONTROL_PADDING +
                                    SEGMENTED_CONTROL_BORDER +
                                    hitOverflow
                                ),
                                bottom: -(
                                    SEGMENTED_CONTROL_PADDING +
                                    SEGMENTED_CONTROL_BORDER +
                                    hitOverflow
                                ),
                                width: "100%",
                                height: `calc(100% + ${2 * (SEGMENTED_CONTROL_PADDING + SEGMENTED_CONTROL_BORDER + hitOverflow)}px)`,
                                margin: 0,
                                opacity: 0,
                                cursor: "inherit",
                            }}
                        />
                        <span
                            style={{
                                position: "relative",
                                pointerEvents: "none",
                            }}
                        >
                            {option.label}
                        </span>
                    </label>
                );
            })}
        </div>
    );
}
