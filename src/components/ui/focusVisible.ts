import React from "react";
import { Platform } from "react-native";

/**
 * Whether a focused element shows keyboard focus, using the browser's own
 * `:focus-visible` heuristics: Tab, arrow keys and script focus that
 * follows keyboard input match; a mouse click or touch tap on a button-like
 * element does not (React Native Web gives every Pressable `tabIndex=0`, so
 * a pointer press focuses it). Text fields always match. When the target
 * can't be checked (no DOM element, or a browser without `:focus-visible`)
 * the focus is treated as visible, so keyboard users never lose the ring.
 */
export function isFocusVisible(target: unknown): boolean {
    if (
        typeof target !== "object" ||
        target === null ||
        !("matches" in target) ||
        typeof target.matches !== "function"
    )
        return true;
    try {
        return Boolean(target.matches(":focus-visible"));
    } catch {
        return true;
    }
}

/** The part of a React / React Native Web focus event this module reads. */
export type FocusTargetEvent = { readonly target?: unknown };

/**
 * Keyboard-focus state for one control. `onFocus` sets `focusVisible` only
 * when the event target matches `:focus-visible` on web, so a pointer
 * press never leaves the focus ring behind; `onBlur` clears it. Focus is
 * never moved or blurred here. Native keeps plain focus/blur tracking.
 */
export function useFocusVisible(): {
    readonly focusVisible: boolean;
    readonly onFocus: (event?: FocusTargetEvent) => void;
    readonly onBlur: () => void;
} {
    const [focusVisible, setFocusVisible] = React.useState(false);
    const onFocus = React.useCallback(
        (event?: FocusTargetEvent) =>
            setFocusVisible(
                Platform.OS !== "web" || isFocusVisible(event?.target),
            ),
        [],
    );
    const onBlur = React.useCallback(() => setFocusVisible(false), []);
    return { focusVisible, onFocus, onBlur };
}
