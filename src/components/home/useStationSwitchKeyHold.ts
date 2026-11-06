import React from "react";

/** The fields of a (React or DOM) keydown event the key hold reads. */
export interface KeyHoldEvent {
    readonly key: string;
    readonly repeat?: boolean;
    readonly preventDefault: () => void;
}

/**
 * Web keyboard press-and-hold for the Home LIVE switch and the live This
 * Device orb. react-native-web
 * never long-presses from keys (and only Enter presses a `switch`), so a held
 * Space/Enter is timed here: held `holdMs` → `onComplete`; released earlier →
 * `onCancel` + `onHint`. Key repeats are ignored. Space while off turns on.
 * The keyup listener lives in a ref and is removed (with the timer) on
 * unmount, so an unmount mid-hold never hints or completes.
 *
 * `keyDriven()` is true from keydown until just after keyup, so the
 * Pressable's own key press (fired on Enter keyup) can be ignored.
 * `cancel()` abandons a hold in progress (timer and keyup listener) without
 * completing or hinting, e.g. when the app leaves the foreground; the key
 * has to be pressed again for a new hold.
 */
export function useStationSwitchKeyHold({
    value,
    disabled,
    holdMs,
    onStart,
    onCancel,
    onComplete,
    onHint,
    onTurnOn,
}: {
    readonly value: boolean;
    readonly disabled: boolean;
    readonly holdMs: number;
    readonly onStart: () => void;
    readonly onCancel: () => void;
    readonly onComplete: () => void;
    readonly onHint?: () => void;
    readonly onTurnOn: () => void;
}): {
    readonly onKeyDown: (event: KeyHoldEvent) => void;
    readonly keyDriven: () => boolean;
    readonly cancel: () => void;
} {
    const active = React.useRef<{
        timer: ReturnType<typeof setTimeout> | null;
        release: ((event: { key: string }) => void) | null;
    } | null>(null);
    const latest = React.useRef({
        onStart,
        onCancel,
        onComplete,
        onHint,
        onTurnOn,
    });
    latest.current = { onStart, onCancel, onComplete, onHint, onTurnOn };

    /** Drops the hold in progress, if any; true when there was one. */
    const abandon = React.useCallback((): boolean => {
        const state = active.current;
        active.current = null;
        if (!state) return false;
        if (state.timer) clearTimeout(state.timer);
        state.timer = null;
        if (state.release) document.removeEventListener("keyup", state.release);
        state.release = null;
        return true;
    }, []);
    React.useEffect(() => () => void abandon(), [abandon]);

    const onKeyDown = (event: KeyHoldEvent) => {
        const space = event.key === " " || event.key === "Spacebar";
        if (disabled || (!space && event.key !== "Enter")) return;
        if (space) event.preventDefault();
        if (event.repeat || active.current) return;
        if (!value) {
            if (space) latest.current.onTurnOn();
            return;
        }
        latest.current.onStart();
        const state: {
            timer: ReturnType<typeof setTimeout> | null;
            release: ((up: { key: string }) => void) | null;
        } = { timer: null, release: null };
        state.timer = setTimeout(() => {
            state.timer = null;
            latest.current.onComplete();
        }, holdMs);
        state.release = (up) => {
            if (up.key !== event.key) return;
            if (state.release)
                document.removeEventListener("keyup", state.release);
            state.release = null;
            if (state.timer) {
                clearTimeout(state.timer);
                state.timer = null;
                latest.current.onCancel();
                latest.current.onHint?.();
            }
            // After the Pressable's own keyup press has been ignored.
            setTimeout(() => {
                if (active.current === state) active.current = null;
            }, 0);
        };
        active.current = state;
        document.addEventListener("keyup", state.release);
    };

    return {
        onKeyDown,
        keyDriven: () => active.current != null,
        cancel: () => {
            if (abandon()) latest.current.onCancel();
        },
    };
}
