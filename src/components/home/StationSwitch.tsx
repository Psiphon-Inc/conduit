import React from "react";
import { useTranslation } from "react-i18next";
import {
    Animated,
    type GestureResponderEvent,
    I18nManager,
    Platform,
    Pressable,
    Text,
    View,
} from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    useHighlightTarget,
    useHighlightTargetActivation,
} from "@/src/components/guidedFlow";
import {
    HOME_HEADER_WEB_HIT_INSET,
    homeHeaderFocusRing,
} from "@/src/components/home/HomeHeader";
import {
    STATION_HOLD_MS,
    playStationHoldCompleteHaptic,
} from "@/src/components/home/stationHold";
import { useScreenReaderEnabled } from "@/src/components/home/useScreenReaderEnabled";
import { useStationSwitchKeyHold } from "@/src/components/home/useStationSwitchKeyHold";
import { HOME_TOUR_TARGET_IDS } from "@/src/components/onboarding/homeTourTargets";
import { useAnchoredHint } from "@/src/components/ui/AnchoredHint";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useReducedMotionPreference } from "@/src/hooks";

/** Thumb travel for the 46×28 track with a 22px thumb and 3px inset. */
const THUMB_TRAVEL = 18;
export const STATION_SWITCH_THUMB_MS = 150;
/** Press-and-hold needed to turn a LIVE station off (shared with the orb). */
export const STATION_SWITCH_HOLD_MS = STATION_HOLD_MS;
/** Opacity of the hold fill over the pill (the track colour). */
const HOLD_FILL_OPACITY = 0.5;

/**
 * LIVE/OFF labelled switch (Figma `1342:8507`, Home header). Presentation only:
 * `value` is the displayed (possibly optimistic) state owned by the caller.
 * Discrete component so a later guided tour can attach a highlight target.
 *
 * Hold to turn off: turning ON is a single tap;
 * while ON, only a ~1 s press-and-hold turns the station off, with the pill
 * filling from its leading edge (Reduce Motion: shown full at once, no
 * animation) and a haptic on completion. Releasing early cancels; a tap
 * while ON shows “Hold to turn off” in an anchored hint beside the switch
 * (`useAnchoredHint`) and does nothing else.
 * The hold is timed here from press-in, in step with the fill: leaving the
 * press area cancels it and re-entering starts over, so off never fires
 * before the fill is full. Keyboard: holding Space/Enter works the same way
 * (`useStationSwitchKeyHold`). Screen readers: the activate action (a
 * deliberate double-tap) toggles directly, and the hint says so (“Double-tap
 * to turn off”) while a screen reader runs; otherwise “Hold to turn off”.
 */
interface StationSwitchPress {
    /** The switch value when the gesture began. */
    readonly startedOn: boolean;
    /** Our hold timer turned the station off during this gesture. */
    readonly completed: boolean;
    /** Pressable already sent this gesture's `onPress`/`onLongPress`. */
    readonly settled: boolean;
}

const SETTLED_PRESS: StationSwitchPress = {
    startedOn: false,
    completed: false,
    settled: true,
};

/**
 * Consumes the gesture's one `onPress`/`onLongPress` and says whether it may
 * still turn the station on: not after a completed hold, and never for a
 * gesture that began ON. A press with no live pointer gesture (keyboard,
 * screen-reader click) acts on the current value. Call it exactly once, first,
 * in each `onPress`/`onLongPress` (before any early return).
 */
function settleStationSwitchPress(
    press: { current: StationSwitchPress },
    value: boolean,
): boolean {
    const gesture = press.current;
    if (gesture.settled) return !value;
    press.current = { ...gesture, settled: true };
    return !value && !gesture.completed && !gesture.startedOn;
}

export function StationSwitch({
    value,
    onValueChange: requestValueChange,
    disabled = false,
    busy = false,
    active = true,
    testID = "home-station-switch",
}: {
    readonly value: boolean;
    readonly onValueChange: (next: boolean) => void;
    readonly disabled?: boolean;
    readonly busy?: boolean;
    /**
     * Home is focused and the app in the foreground. While not, no hold (touch
     * or key) can start or complete; one in progress is interrupted for good,
     * so turning off takes a fresh hold.
     */
    readonly active?: boolean;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
    // Home tour step 2: every on/off request (a tap on, a completed hold
    // off, a screen reader's activate) is a use of the spotlit switch and
    // moves the tour on. A tap that only asks for a hold is not (and its
    // hint doesn't show during the tour: `HomeAnchoredHintProvider`).
    const tourActivated = useHighlightTargetActivation(
        HOME_TOUR_TARGET_IDS.stationSwitch,
    );
    const onValueChange = (next: boolean) => {
        requestValueChange(next);
        tourActivated();
    };
    const reducedMotion = useReducedMotionPreference();
    const { hovered, focusStyle, ...interaction } = useControlInteraction(
        skin.accent,
    );
    const position = React.useRef(new Animated.Value(value ? 1 : 0)).current;
    const hold = React.useRef(new Animated.Value(0)).current;
    const [holding, setHolding] = React.useState(false);
    const holdAnimation = React.useRef<Animated.CompositeAnimation | null>(
        null,
    );
    const holdTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    /**
     * Hold generations: each hold that starts takes the next number as
     * `pendingHold`, and only the pending hold may complete. Stopping a hold
     * clears it; going inactive also moves the generation on, so nothing
     * interrupted then can complete later.
     */
    const holdGeneration = React.useRef(0);
    const pendingHold = React.useRef<number | null>(null);
    const screenReader = useScreenReaderEnabled();
    // Home tour step 2 spotlights the visible pill; the hold hint points at it.
    const tourTarget = useHighlightTarget(HOME_TOUR_TARGET_IDS.stationSwitch);
    const { showHint } = useAnchoredHint();
    /** A tap (or early release) while ON: explain that it needs a hold. */
    const showHoldHint = () =>
        showHint({
            anchor: tourTarget.ref.current,
            message: t("HOME_HOLD_TO_TURN_OFF_I18N.string"),
            placement: "left",
            testID: `${testID}-hint`,
        });
    // Presses the platform may also send right after a screen-reader
    // activate are not a second toggle (or a hint).
    const activatedAt = React.useRef(0);
    const stopHold = React.useCallback(() => {
        pendingHold.current = null;
        if (holdTimer.current) clearTimeout(holdTimer.current);
        holdTimer.current = null;
        holdAnimation.current?.stop();
        holdAnimation.current = null;
        hold.setValue(0);
        setHolding(false);
    }, [hold]);
    React.useEffect(() => stopHold, [stopHold]);
    // The hold timer reads the latest props (a re-render during the hold
    // may change them).
    const latest = React.useRef({ onValueChange, disabled, active });
    latest.current = { onValueChange, disabled, active };
    /**
     * The current pointer gesture: the value it started on, whether its hold
     * already turned the station off, and whether Pressable has already sent
     * its one `onPress`/`onLongPress` for it (`settled`). After a completed
     * hold the switch re-renders OFF while the finger is still down; neither
     * Pressable's same-delay long press nor the release's `onPress` (e.g.
     * after leaving and re-entering the press area, which re-arms our hold
     * but not Pressable's long press) may turn the station back on.
     *
     * The gesture ends (`settled`) at its `onPress`/`onLongPress`, or — when
     * Pressable sends neither, e.g. a completed hold released outside the
     * rect — at the last finger's `onTouchEnd`/`onTouchCancel` (native only:
     * RN dispatches the responder release, and with it `onPress`, before
     * `onTouchEnd`). react-native-web sends one press-in per gesture (no
     * re-entry) but its `onPress` is the later DOM `click`, so on web every
     * press-in starts a new record instead and touch end is not used. No
     * residual remains: a web mouse release outside the switch sends no click
     * to it, and the next press-in starts over.
     */
    const press = React.useRef<StationSwitchPress>(SETTLED_PRESS);
    const turnOff = () => {
        stopHold();
        playStationHoldCompleteHaptic();
        latest.current.onValueChange(false);
    };
    const showHold = () => {
        setHolding(true);
        if (reducedMotion) {
            hold.setValue(1);
            return;
        }
        hold.setValue(0);
        holdAnimation.current = Animated.timing(hold, {
            toValue: 1,
            duration: STATION_SWITCH_HOLD_MS,
            useNativeDriver: Platform.OS !== "web",
        });
        holdAnimation.current.start();
    };
    // Pointer/touch hold: bar and timer start together on every press-in
    // (including re-entering the press area) and stop together on press-out.
    const startHold = () => {
        // Native press-in also fires on re-entering the press area: a
        // completed hold whose gesture isn't settled is still that gesture.
        if (
            Platform.OS === "web" ||
            !press.current.completed ||
            press.current.settled
        )
            press.current = {
                startedOn: value,
                completed: false,
                settled: false,
            };
        if (!value || disabled || screenReader || !active) return;
        stopHold();
        showHold();
        const generation = ++holdGeneration.current;
        pendingHold.current = generation;
        holdTimer.current = setTimeout(() => {
            holdTimer.current = null;
            if (
                latest.current.disabled ||
                !latest.current.active ||
                pendingHold.current !== generation
            ) {
                stopHold();
                return;
            }
            press.current = { ...press.current, completed: true };
            turnOff();
        }, STATION_SWITCH_HOLD_MS);
    };
    // Native: the last finger lifted (or the touch was cancelled) ends the
    // gesture even when Pressable sent no onPress/onLongPress for it.
    const settleReleasedPress = (event: GestureResponderEvent) => {
        if (event.nativeEvent.touches.length > 0) return;
        if (!press.current.settled)
            press.current = { ...press.current, settled: true };
    };
    const keyHold = useStationSwitchKeyHold({
        value,
        // No key hold (or key turn-on) while Home is inactive.
        disabled: disabled || !active,
        holdMs: STATION_SWITCH_HOLD_MS,
        onStart: () => {
            showHold();
            pendingHold.current = ++holdGeneration.current;
        },
        onCancel: stopHold,
        onComplete: () => {
            if (
                pendingHold.current === null ||
                pendingHold.current !== holdGeneration.current ||
                !latest.current.active
            ) {
                stopHold();
                return;
            }
            turnOff();
        },
        onHint: showHoldHint,
        onTurnOn: () => onValueChange(true),
    });

    // Going inactive (blur, background) interrupts any hold, touch or key.
    const interrupt = React.useRef(() => {});
    interrupt.current = () => {
        holdGeneration.current += 1;
        keyHold.cancel();
        stopHold();
    };
    React.useEffect(() => {
        if (!active) interrupt.current();
    }, [active]);

    React.useEffect(() => {
        const target = value ? 1 : 0;
        if (reducedMotion) {
            position.stopAnimation();
            position.setValue(target);
            return;
        }
        const animation = Animated.timing(position, {
            toValue: target,
            duration: STATION_SWITCH_THUMB_MS,
            useNativeDriver: Platform.OS !== "web",
        });
        animation.start();
        return () => animation.stop();
    }, [position, reducedMotion, value]);

    const label = value
        ? t("HOME_STATION_LIVE_I18N.string")
        : t("HOME_STATION_OFF_I18N.string");

    return (
        <Pressable
            {...interaction}
            testID={testID}
            accessibilityRole="switch"
            accessibilityLabel={t(
                "HOME_STATION_SWITCH_ACCESSIBILITY_I18N.string",
            )}
            accessibilityState={{ checked: value, disabled, busy }}
            accessibilityHint={
                value
                    ? t(
                          screenReader
                              ? "HOME_DOUBLE_TAP_TO_TURN_OFF_I18N.string"
                              : "HOME_HOLD_TO_TURN_OFF_I18N.string",
                      )
                    : undefined
            }
            // A screen reader's activate (deliberate double-tap) toggles
            // directly: off needs no hold there.
            accessibilityActions={[{ name: "activate" }]}
            onAccessibilityAction={(event) => {
                if (event.nativeEvent.actionName !== "activate" || disabled)
                    return;
                activatedAt.current = Date.now();
                stopHold();
                onValueChange(!value);
            }}
            aria-checked={value}
            disabled={disabled}
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
            // The hold itself is timed by `startHold`; a long press only
            // keeps Pressable from also sending `onPress` after it.
            delayLongPress={STATION_SWITCH_HOLD_MS}
            onPressIn={startHold}
            onPressOut={stopHold}
            onLongPress={() => {
                // Only a long press that began while OFF turns on.
                const mayTurnOn = settleStationSwitchPress(press, value);
                if (disabled || value || !mayTurnOn) return;
                onValueChange(true);
            }}
            onPress={() => {
                const mayTurnOn = settleStationSwitchPress(press, value);
                if (disabled || keyHold.keyDriven()) return;
                if (Date.now() - activatedAt.current < 600) return;
                if (mayTurnOn) onValueChange(true);
                // OFF, but this gesture began ON or its hold completed.
                else if (!value) return;
                // With a screen reader a press is its activation: toggle.
                else if (screenReader) turnOff();
                else showHoldHint();
            }}
            {...(Platform.OS === "web"
                ? { onKeyDown: keyHold.onKeyDown }
                : {
                      onTouchEnd: settleReleasedPress,
                      onTouchCancel: settleReleasedPress,
                  })}
            style={[
                {
                    padding: HOME_HEADER_WEB_HIT_INSET,
                    margin: -HOME_HEADER_WEB_HIT_INSET,
                    borderRadius: 999,
                },
                homeHeaderFocusRing(focusStyle),
            ]}
        >
            <View
                ref={tourTarget.ref}
                onLayout={tourTarget.onLayout}
                collapsable={false}
                style={{
                    height: 36,
                    minWidth: 48,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: skin.home.switchBorder,
                    backgroundColor: hovered
                        ? skin.home.raisedSurface
                        : skin.home.switchSurface,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingLeft: 12,
                    paddingRight: 5,
                }}
            >
                {holding ? (
                    <View
                        testID={`${testID}-hold`}
                        pointerEvents="none"
                        style={{
                            // Fills the pill behind its label and track,
                            // from the leading edge (RTL: from the right).
                            position: "absolute",
                            left: 0,
                            right: 0,
                            top: 0,
                            bottom: 0,
                            borderRadius: 999,
                            overflow: "hidden",
                        }}
                    >
                        <Animated.View
                            style={{
                                width: "100%",
                                height: "100%",
                                backgroundColor: skin.home.switchTrackOn,
                                opacity: HOLD_FILL_OPACITY,
                                transformOrigin: I18nManager.isRTL
                                    ? "right"
                                    : "left",
                                transform: [{ scaleX: hold }],
                            }}
                        />
                    </View>
                ) : null}
                <Text
                    // The visible label repeats state already exposed by the switch role.
                    accessible={false}
                    importantForAccessibility="no"
                    style={{
                        fontFamily: "JuraBold",
                        fontSize: 12,
                        letterSpacing: 1.5,
                        color: skin.home.text,
                        minWidth: 30,
                    }}
                >
                    {label}
                </Text>
                <View
                    testID={`${testID}-track`}
                    style={{
                        width: 46,
                        height: 28,
                        borderRadius: 14,
                        backgroundColor: value
                            ? skin.home.switchTrackOn
                            : skin.home.switchTrackOff,
                        justifyContent: "center",
                    }}
                >
                    <Animated.View
                        style={{
                            position: "absolute",
                            left: 3,
                            width: 22,
                            height: 22,
                            borderRadius: 11,
                            backgroundColor: skin.home.switchThumb,
                            transform: [
                                {
                                    translateX: position.interpolate({
                                        inputRange: [0, 1],
                                        outputRange: [0, THUMB_TRAVEL],
                                    }),
                                },
                            ],
                        }}
                    />
                </View>
            </View>
        </Pressable>
    );
}
