import React from "react";
import {
    AccessibilityInfo,
    Animated,
    type LayoutChangeEvent,
    Platform,
    type StyleProp,
    StyleSheet,
    Text,
    View,
    type ViewStyle,
    useWindowDimensions,
} from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    ANCHORED_HINT_ARROW,
    ANCHORED_HINT_MAX_WIDTH,
    ANCHORED_HINT_RADIUS,
    type AnchoredHintPlacement,
    type AnchoredHintRect,
    type AnchoredHintSize,
    anchoredHintBounds,
    planAnchoredHint,
    positionAnchoredHint,
} from "@/src/components/ui/anchoredHintPosition";

export type { AnchoredHintPlacement } from "@/src/components/ui/anchoredHintPosition";

/** How long an anchored hint stays up unless a touch dismisses it first. */
export const ANCHORED_HINT_DURATION_MS = 3500;
const FADE_IN_MS = 150;

/** Anything `measureInWindow` can locate (a host `View` instance). */
export interface AnchoredHintAnchor {
    measureInWindow: (
        callback: (x: number, y: number, width: number, height: number) => void,
    ) => void;
}

export interface ShowAnchoredHintOptions {
    /** The control the hint explains (e.g. `ref.current`). */
    readonly anchor: AnchoredHintAnchor | null | undefined;
    readonly message: string;
    /** Preferred side; it flips when that side has no room. */
    readonly placement: AnchoredHintPlacement;
    readonly testID?: string;
    readonly durationMs?: number;
}

export interface AnchoredHintActions {
    readonly showHint: (options: ShowAnchoredHintOptions) => void;
    readonly dismissHint: () => void;
}

const NO_HINTS: AnchoredHintActions = {
    showHint: () => {},
    dismissHint: () => {},
};

const AnchoredHintContext = React.createContext<AnchoredHintActions>(NO_HINTS);

/**
 * Shows a short hint next to a control (“Hold to turn off” beside the Home
 * switch, above the orb). A no-op without an `AnchoredHintProvider`, so
 * controls can ask for hints wherever they are rendered.
 */
export function useAnchoredHint(): AnchoredHintActions {
    return React.useContext(AnchoredHintContext);
}

interface HintState {
    readonly sequence: number;
    readonly message: string;
    readonly testID: string;
    readonly durationMs: number;
    readonly requested: AnchoredHintPlacement;
    readonly anchor?: AnchoredHintRect;
    readonly bounds?: AnchoredHintRect;
    /** Measured size, and the `maxWidth` it was laid out with. */
    readonly bubble?: AnchoredHintSize & { readonly maxWidth: number };
}

function measure(
    target: AnchoredHintAnchor | null | undefined,
): Promise<AnchoredHintRect | null> {
    return new Promise((resolve) => {
        if (!target?.measureInWindow) {
            resolve(null);
            return;
        }
        target.measureInWindow((x, y, width, height) =>
            resolve(width > 0 && height > 0 ? { x, y, width, height } : null),
        );
    });
}

/**
 * Host for anchored hints over a screen: renders `children` and, above
 * them, at most one hint bubble placed beside its anchor inside the safe
 * area (`anchoredHintPosition`). A new hint replaces the current one. It
 * dismisses itself after a few seconds, on any touch inside the host and
 * when the window is resized or rotated.
 * Screen readers hear it once: an announcement on iOS (no live regions
 * there), a polite live region on Android and a polite status region on
 * web. The bubble stays readable (and visible to UI tests) but takes no
 * touches.
 * While `suppressed` (e.g. a guided tour is showing) no hint shows or is
 * announced: `showHint` does nothing, and a hint already up, or still
 * measuring its anchor, is dismissed for good.
 */
export function AnchoredHintProvider({
    children,
    style,
    suppressed = false,
}: {
    readonly children: React.ReactNode;
    readonly style?: StyleProp<ViewStyle>;
    readonly suppressed?: boolean;
}) {
    const { skin } = useAppAppearance();
    // Context, not the hook: some hosts render without a safe-area provider.
    const insets = React.useContext(SafeAreaInsetsContext);
    const window = useWindowDimensions();
    const hostRef = React.useRef<View>(null);
    const sequence = React.useRef(0);
    const [hint, setHint] = React.useState<HintState | null>(null);
    const opacity = React.useRef(new Animated.Value(0)).current;
    const geometry = React.useRef({ window, insets });
    geometry.current = { window, insets };
    const suppressedRef = React.useRef(suppressed);
    suppressedRef.current = suppressed;

    const dismissHint = React.useCallback(() => {
        sequence.current += 1;
        setHint(null);
    }, []);

    const showHint = React.useCallback(
        ({
            anchor,
            message,
            placement,
            testID = "anchored-hint",
            durationMs = ANCHORED_HINT_DURATION_MS,
        }: ShowAnchoredHintOptions) => {
            if (suppressedRef.current) return;
            const current = ++sequence.current;
            opacity.setValue(0);
            setHint({
                sequence: current,
                message,
                testID,
                durationMs,
                requested: placement,
            });
            if (Platform.OS === "ios")
                AccessibilityInfo.announceForAccessibility(message);
            void Promise.all([measure(anchor), measure(hostRef.current)]).then(
                ([anchorRect, hostRect]) => {
                    if (!anchorRect || !hostRect) return;
                    const { window: size, insets: safe } = geometry.current;
                    const bounds = anchoredHintBounds({
                        host: hostRect,
                        window: size,
                        insets: safe ?? {
                            top: 0,
                            right: 0,
                            bottom: 0,
                            left: 0,
                        },
                    });
                    setHint((previous) =>
                        previous?.sequence === current
                            ? {
                                  ...previous,
                                  bounds,
                                  anchor: {
                                      x: anchorRect.x - hostRect.x,
                                      y: anchorRect.y - hostRect.y,
                                      width: anchorRect.width,
                                      height: anchorRect.height,
                                  },
                              }
                            : previous,
                    );
                },
            );
        },
        [opacity],
    );

    // Suppression drops the hint in progress (measuring or shown); it
    // doesn't come back when suppression ends.
    React.useEffect(() => {
        if (suppressed) dismissHint();
    }, [dismissHint, suppressed]);

    // A resize or rotation moves the anchor: drop the hint rather than
    // leave it pointing at stale geometry.
    const lastWindow = React.useRef({
        width: window.width,
        height: window.height,
    });
    React.useEffect(() => {
        const last = lastWindow.current;
        if (last.width === window.width && last.height === window.height)
            return;
        lastWindow.current = { width: window.width, height: window.height };
        dismissHint();
    }, [dismissHint, window.width, window.height]);

    React.useEffect(() => {
        if (!hint) return;
        const timer = setTimeout(dismissHint, hint.durationMs);
        return () => clearTimeout(timer);
    }, [dismissHint, hint?.sequence, hint?.durationMs]); // eslint-disable-line react-hooks/exhaustive-deps

    const plan =
        hint?.anchor && hint.bounds
            ? planAnchoredHint({
                  anchor: hint.anchor,
                  bounds: hint.bounds,
                  placement: hint.requested,
              })
            : null;
    const maxWidth = plan?.maxWidth ?? ANCHORED_HINT_MAX_WIDTH;
    const position =
        plan &&
        hint?.anchor &&
        hint.bounds &&
        hint.bubble &&
        hint.bubble.maxWidth === maxWidth
            ? positionAnchoredHint({
                  anchor: hint.anchor,
                  bubble: hint.bubble,
                  bounds: hint.bounds,
                  placement: plan.placement,
              })
            : null;
    const positioned = position != null;

    React.useEffect(() => {
        if (!positioned) return;
        const animation = Animated.timing(opacity, {
            toValue: 1,
            duration: FADE_IN_MS,
            useNativeDriver: Platform.OS !== "web",
        });
        animation.start();
        return () => animation.stop();
    }, [opacity, positioned, hint?.sequence]); // eslint-disable-line react-hooks/exhaustive-deps

    const onBubbleLayout = (event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout;
        const current = hint?.sequence;
        setHint((previous) => {
            if (!previous || previous.sequence !== current) return previous;
            const { bubble } = previous;
            if (
                bubble?.width === width &&
                bubble.height === height &&
                bubble.maxWidth === maxWidth
            )
                return previous;
            return { ...previous, bubble: { width, height, maxWidth } };
        });
    };

    const actions = React.useMemo(
        () => ({ showHint, dismissHint }),
        [showHint, dismissHint],
    );
    const dismissOnTouch = () => {
        if (hint) dismissHint();
    };
    const web = Platform.OS === "web";

    return (
        <AnchoredHintContext.Provider value={actions}>
            <View
                ref={hostRef}
                testID="anchored-hint-host"
                collapsable={false}
                style={[{ flex: 1 }, style]}
                {...(web
                    ? { onPointerDown: dismissOnTouch }
                    : { onTouchStart: dismissOnTouch })}
            >
                {children}
                <View
                    testID="anchored-hint-region"
                    pointerEvents="none"
                    // A persistent polite live region announces each hint
                    // once (web status role, Android live region); iOS
                    // announces it in `showHint`.
                    role={web ? "status" : undefined}
                    accessibilityLiveRegion="polite"
                    style={StyleSheet.absoluteFill}
                >
                    {/* Not even for the render before suppression clears it. */}
                    {hint && !suppressed ? (
                        <Animated.View
                            // A new width limit lays the bubble out (and
                            // measures it) again.
                            key={`${hint.sequence}:${maxWidth}`}
                            testID={hint.testID}
                            onLayout={onBubbleLayout}
                            accessible
                            style={{
                                position: "absolute",
                                left: position?.left ?? 0,
                                top: position?.top ?? 0,
                                maxWidth,
                                opacity: positioned ? opacity : 0,
                            }}
                        >
                            {position ? (
                                <HintArrow
                                    placement={position.placement}
                                    offset={position.arrowOffset}
                                    color={skin.sharedSurface}
                                    border={skin.subtleBorder}
                                />
                            ) : null}
                            <View
                                style={{
                                    backgroundColor: skin.sharedSurface,
                                    borderColor: skin.subtleBorder,
                                    borderWidth: 0.5,
                                    borderRadius: ANCHORED_HINT_RADIUS,
                                    paddingVertical: 8,
                                    paddingHorizontal: 12,
                                }}
                            >
                                <Text
                                    style={{
                                        fontFamily: "JuraBold",
                                        fontSize: 14,
                                        lineHeight: 20,
                                        color: skin.text,
                                    }}
                                >
                                    {hint.message}
                                </Text>
                            </View>
                        </Animated.View>
                    ) : null}
                </View>
            </View>
        </AnchoredHintContext.Provider>
    );
}

/**
 * A square turned 45° behind the bubble's facing edge, so half of it shows
 * as an arrow pointing at the anchor.
 */
function HintArrow({
    placement,
    offset,
    color,
    border,
}: {
    readonly placement: AnchoredHintPlacement;
    readonly offset: number;
    readonly color: string;
    readonly border: string;
}) {
    const size = ANCHORED_HINT_ARROW * 2;
    const outside = -ANCHORED_HINT_ARROW + 1;
    const along = offset - ANCHORED_HINT_ARROW;
    const edge: ViewStyle =
        placement === "left"
            ? { right: outside, top: along }
            : placement === "right"
              ? { left: outside, top: along }
              : placement === "above"
                ? { bottom: outside, left: along }
                : { top: outside, left: along };
    return (
        <View
            testID="anchored-hint-arrow"
            pointerEvents="none"
            style={{
                position: "absolute",
                width: size,
                height: size,
                backgroundColor: color,
                borderColor: border,
                borderWidth: 0.5,
                transform: [{ rotate: "45deg" }],
                ...edge,
            }}
        />
    );
}
