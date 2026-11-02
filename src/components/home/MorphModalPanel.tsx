import React from "react";
import {
    Animated,
    BackHandler,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    View,
    useWindowDimensions,
} from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    useModalEntryDismissible,
    useModalRequestClose,
} from "@/src/components/ModalStore";
import { useReducedMotionPreference } from "@/src/hooks";

/** Window-coordinate rectangle of the control that opened the modal. */
export interface ModalSourceRect {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

export const MODAL_MORPH_OPEN_MS = 350;
export const MODAL_MORPH_CLOSE_MS = 250;
export const MODAL_REDUCED_MOTION_MS = 150;

/** Bound on waiting for a source measurement before opening without a morph. */
const MODAL_SOURCE_MEASURE_TIMEOUT_MS = 100;

/**
 * Measure a still-mounted source control for the morph; absent or late
 * measurement (no callback within 100ms) falls back to a fade, so opening a
 * modal never waits on a measurement that does not arrive.
 */
export function measureModalSource(
    node: View | null,
): Promise<ModalSourceRect | null> {
    return new Promise((resolve) => {
        if (!node || typeof node.measureInWindow !== "function") {
            resolve(null);
            return;
        }
        const timer = setTimeout(
            () => resolve(null),
            MODAL_SOURCE_MEASURE_TIMEOUT_MS,
        );
        node.measureInWindow((x, y, width, height) => {
            clearTimeout(timer);
            resolve(width > 0 && height > 0 ? { x, y, width, height } : null);
        });
    });
}

/**
 * Centred glass panel rendered inside ModalStore (no separate overlay stack).
 * Opens by morphing out of the still-mounted source over 350ms and closes back
 * into it over 250ms; Reduce Motion uses a 150ms crossfade. Info panels close
 * on X, scrim, Escape (web) and Android back — the latter two through
 * ModalStore's per-entry `useModalRequestClose`; `dismissible: false` panels
 * ignore scrim/Escape/back so pending work cannot be dismissed, unless the
 * caller supplies `onRequestClose` (e.g. Cancel on an idle confirm).
 * `dismissible` defaults to the ModalStore entry's option (true outside an
 * entry), so a panel opened with `{ dismissible: false }` is nondismissible
 * unless it passes `dismissible` explicitly. Once
 * closing starts the panel stops accepting presses (the scrim still absorbs
 * them), so no action can run after Cancel/X during the close morph. Content
 * scrolls inside the 80%-height panel while `actions` stay pinned below it.
 */
export function MorphModalPanel({
    source,
    dismissible: dismissibleOverride,
    onDismissed,
    accessibilityLabel,
    testID,
    children,
    actions,
    onCloseStart,
    onRequestClose,
}: {
    readonly source?: ModalSourceRect | null;
    /** Defaults to the enclosing ModalStore entry's `dismissible` (else true). */
    readonly dismissible?: boolean;
    /** Called after the close animation; the caller releases the ModalStore entry. */
    readonly onDismissed: () => void;
    readonly accessibilityLabel: string;
    readonly testID?: string;
    readonly children: (close: () => void) => React.ReactNode;
    /** Rendered below the scrolling content so buttons stay pinned above 80% height. */
    readonly actions?: (close: () => void) => React.ReactNode;
    /** Called once when closing starts, from any source (X, Cancel, scrim, Back). */
    readonly onCloseStart?: () => void;
    /**
     * Back/Escape for a `dismissible: false` panel; omit (or pass undefined
     * while work is pending) to ignore them.
     */
    readonly onRequestClose?: (close: () => void) => void;
}) {
    const { skin } = useAppAppearance();
    const entryDismissible = useModalEntryDismissible();
    const dismissible = dismissibleOverride ?? entryDismissible ?? true;
    const reducedMotion = useReducedMotionPreference();
    const viewport = useWindowDimensions();
    const progress = React.useRef(new Animated.Value(0)).current;
    const panelRef = React.useRef<View>(null);
    const [panelRect, setPanelRect] = React.useState<ModalSourceRect | null>(
        null,
    );
    const closing = React.useRef(false);
    const [isClosing, setIsClosing] = React.useState(false);
    const onDismissedRef = React.useRef(onDismissed);
    onDismissedRef.current = onDismissed;
    const onCloseStartRef = React.useRef(onCloseStart);
    onCloseStartRef.current = onCloseStart;
    const useNativeDriver = Platform.OS !== "web";

    // Start once the panel geometry is known (or immediately for a crossfade),
    // so the first frame already grows out of the source instead of flashing.
    const opened = React.useRef(false);
    const [measureTimedOut, setMeasureTimedOut] = React.useState(false);
    React.useEffect(() => {
        const timer = setTimeout(() => setMeasureTimedOut(true), 120);
        return () => clearTimeout(timer);
    }, []);
    const canOpen =
        reducedMotion || !source || panelRect !== null || measureTimedOut;
    React.useEffect(() => {
        if (opened.current || !canOpen) return;
        opened.current = true;
        Animated.timing(progress, {
            toValue: 1,
            duration: reducedMotion
                ? MODAL_REDUCED_MOTION_MS
                : MODAL_MORPH_OPEN_MS,
            useNativeDriver,
        }).start();
    }, [canOpen, progress, reducedMotion, useNativeDriver]);

    const close = React.useCallback(() => {
        if (closing.current) return;
        closing.current = true;
        setIsClosing(true);
        onCloseStartRef.current?.();
        Animated.timing(progress, {
            toValue: 0,
            duration: reducedMotion
                ? MODAL_REDUCED_MOTION_MS
                : MODAL_MORPH_CLOSE_MS,
            useNativeDriver,
        }).start(() => onDismissedRef.current());
    }, [progress, reducedMotion, useNativeDriver]);

    const dismiss = React.useCallback(() => {
        if (dismissible) close();
    }, [close, dismissible]);
    const requestClose = React.useMemo(
        () =>
            dismissible
                ? dismiss
                : onRequestClose
                  ? () => {
                        if (!closing.current) onRequestClose(close);
                    }
                  : null,
        [close, dismiss, dismissible, onRequestClose],
    );

    // Inside ModalStore, the host routes Android Back and web Escape to the
    // top entry's registered handler; nondismissible panels register none
    // unless the caller supplies `onRequestClose`.
    const hosted = useModalRequestClose(requestClose);

    // Standalone (isolated tests/lab without a ModalStore entry): own the input.
    React.useEffect(() => {
        if (hosted || Platform.OS !== "android") return;
        const subscription = BackHandler.addEventListener(
            "hardwareBackPress",
            () => {
                requestClose?.();
                return true;
            },
        );
        return () => subscription.remove();
    }, [hosted, requestClose]);

    React.useEffect(() => {
        if (hosted || Platform.OS !== "web") return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") requestClose?.();
        };
        globalThis.addEventListener?.("keydown", onKeyDown, true);
        return () =>
            globalThis.removeEventListener?.("keydown", onKeyDown, true);
    }, [hosted, requestClose]);

    const morph =
        !reducedMotion && source && panelRect
            ? {
                  translateX:
                      source.x +
                      source.width / 2 -
                      (panelRect.x + panelRect.width / 2),
                  translateY:
                      source.y +
                      source.height / 2 -
                      (panelRect.y + panelRect.height / 2),
                  scaleX: Math.max(0.05, source.width / panelRect.width),
                  scaleY: Math.max(0.05, source.height / panelRect.height),
              }
            : null;
    const maxWidth = Platform.OS === "web" ? 400 : 360;

    return (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
            <Animated.View
                style={[
                    StyleSheet.absoluteFill,
                    { backgroundColor: skin.home.scrim, opacity: progress },
                ]}
            >
                <Pressable
                    testID={testID ? `${testID}-scrim` : undefined}
                    accessible={false}
                    focusable={false}
                    tabIndex={-1}
                    aria-hidden
                    style={StyleSheet.absoluteFill}
                    onPress={dismiss}
                />
            </Animated.View>
            <View
                style={{
                    flex: 1,
                    justifyContent: "center",
                    alignItems: "center",
                    padding: 16,
                }}
                pointerEvents="box-none"
            >
                <Animated.View
                    ref={panelRef}
                    testID={testID}
                    pointerEvents={isClosing ? "none" : "auto"}
                    accessibilityViewIsModal
                    accessibilityLabel={accessibilityLabel}
                    aria-label={accessibilityLabel}
                    onLayout={() => {
                        panelRef.current?.measureInWindow(
                            (x, y, width, height) => {
                                if (width > 0 && height > 0)
                                    setPanelRect({ x, y, width, height });
                            },
                        );
                    }}
                    style={{
                        width: "100%",
                        maxWidth,
                        maxHeight: viewport.height * 0.8,
                        borderRadius: 32,
                        borderWidth: 0.5,
                        borderColor: skin.home.cardBorder,
                        backgroundColor: skin.home.modalSurface,
                        overflow: "hidden",
                        // Figma glass blur 14 where the platform supports it.
                        ...(Platform.OS === "web"
                            ? { backdropFilter: "blur(14px)" }
                            : null),
                        opacity: morph
                            ? progress.interpolate({
                                  inputRange: [0, 0.35, 1],
                                  outputRange: [0, 1, 1],
                              })
                            : progress,
                        transform: morph
                            ? [
                                  {
                                      translateX: progress.interpolate({
                                          inputRange: [0, 1],
                                          outputRange: [morph.translateX, 0],
                                      }),
                                  },
                                  {
                                      translateY: progress.interpolate({
                                          inputRange: [0, 1],
                                          outputRange: [morph.translateY, 0],
                                      }),
                                  },
                                  {
                                      scaleX: progress.interpolate({
                                          inputRange: [0, 1],
                                          outputRange: [morph.scaleX, 1],
                                      }),
                                  },
                                  {
                                      scaleY: progress.interpolate({
                                          inputRange: [0, 1],
                                          outputRange: [morph.scaleY, 1],
                                      }),
                                  },
                              ]
                            : [],
                    }}
                >
                    <ScrollView
                        testID={testID ? `${testID}-content` : undefined}
                        bounces={false}
                        // Taps on controls (e.g. a text field's clear ×)
                        // keep the keyboard; empty space still dismisses it.
                        keyboardShouldPersistTaps="handled"
                        style={{ flexGrow: 0, flexShrink: 1 }}
                        contentContainerStyle={{
                            padding: 24,
                            paddingBottom: actions ? 12 : 24,
                            gap: 20,
                        }}
                    >
                        {children(close)}
                    </ScrollView>
                    {actions ? (
                        <View
                            testID={testID ? `${testID}-actions` : undefined}
                            style={{
                                paddingHorizontal: 24,
                                paddingTop: 8,
                                paddingBottom: 24,
                                gap: 12,
                            }}
                        >
                            {actions(close)}
                        </View>
                    ) : null}
                </Animated.View>
            </View>
        </View>
    );
}
