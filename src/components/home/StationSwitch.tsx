import * as Haptics from "expo-haptics";
import React from "react";
import { useTranslation } from "react-i18next";
import { Animated, Platform, Pressable, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    HOME_HEADER_WEB_HIT_INSET,
    homeHeaderFocusRing,
} from "@/src/components/home/HomeHeader";
import { useControlInteraction } from "@/src/components/ui/controlInteraction";
import { useReducedMotionPreference } from "@/src/hooks";

/** Thumb travel for the 46×28 track with a 22px thumb and 3px inset. */
const THUMB_TRAVEL = 18;
export const STATION_SWITCH_THUMB_MS = 150;
/** Press-and-hold needed to turn a LIVE station off. */
export const STATION_SWITCH_HOLD_MS = 1000;

/**
 * LIVE/OFF labelled switch (Figma `1342:8507`, Home header). Presentation only:
 * `value` is the displayed (possibly optimistic) state owned by the caller.
 * Discrete component so a later guided tour can attach a highlight target.
 *
 * Hold to turn off: turning ON is a single tap;
 * while ON, only a ~1 s press-and-hold turns the station off, with a filling
 * progress bar on the control (Reduce Motion: shown full at once, no
 * animation) and a haptic on completion. Releasing early cancels; a tap
 * while ON calls `onHoldHint` (“Hold to turn off”) and does nothing else.
 * Keyboard: holding Space/Enter works the same way (the press stays down).
 * Screen readers: the activate action (a deliberate double-tap) turns the
 * station off directly; the hint says “Hold to turn off”.
 */
export function StationSwitch({
    value,
    onValueChange,
    onHoldHint,
    disabled = false,
    busy = false,
    testID = "home-station-switch",
}: {
    readonly value: boolean;
    readonly onValueChange: (next: boolean) => void;
    /** A tap (or early release) while ON: explain that it needs a hold. */
    readonly onHoldHint?: () => void;
    readonly disabled?: boolean;
    readonly busy?: boolean;
    readonly testID?: string;
}) {
    const { skin } = useAppAppearance();
    const { t } = useTranslation();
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
    const stopHold = React.useCallback(() => {
        holdAnimation.current?.stop();
        holdAnimation.current = null;
        hold.setValue(0);
        setHolding(false);
    }, [hold]);
    React.useEffect(() => stopHold, [stopHold]);
    const startHold = () => {
        if (!value || disabled) return;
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
    const turnOff = () => {
        stopHold();
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onValueChange(false);
    };
    // Web keyboard: react-native-web never long-presses from keys (and only
    // Enter presses a switch), so a held Space/Enter is timed here. While a
    // key drives the hold, the Pressable's own key press is ignored.
    const keyHold = React.useRef<{
        timer: ReturnType<typeof setTimeout> | null;
        done: boolean;
    } | null>(null);
    React.useEffect(
        () => () => {
            if (keyHold.current?.timer) clearTimeout(keyHold.current.timer);
        },
        [],
    );
    const onKeyDown = (event: {
        key: string;
        repeat?: boolean;
        preventDefault: () => void;
    }) => {
        const space = event.key === " " || event.key === "Spacebar";
        if (disabled || (!space && event.key !== "Enter")) return;
        if (space) event.preventDefault();
        if (event.repeat || keyHold.current) return;
        if (!value) {
            if (space) onValueChange(true);
            return;
        }
        startHold();
        const state = {
            timer: null as ReturnType<typeof setTimeout> | null,
            done: false,
        };
        state.timer = setTimeout(() => {
            state.timer = null;
            state.done = true;
            turnOff();
        }, STATION_SWITCH_HOLD_MS);
        keyHold.current = state;
        const release = (up: { key: string }) => {
            if (up.key !== event.key) return;
            document.removeEventListener("keyup", release);
            if (state.timer) {
                clearTimeout(state.timer);
                stopHold();
                onHoldHint?.();
            }
            // After the Pressable's own keyup press has been ignored.
            setTimeout(() => {
                if (keyHold.current === state) keyHold.current = null;
            }, 0);
        };
        document.addEventListener("keyup", release);
    };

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
                value ? t("HOME_HOLD_TO_TURN_OFF_I18N.string") : undefined
            }
            // A screen reader's activate (deliberate double-tap) toggles
            // directly: off needs no hold there.
            accessibilityActions={[{ name: "activate" }]}
            onAccessibilityAction={(event) => {
                if (event.nativeEvent.actionName !== "activate" || disabled)
                    return;
                onValueChange(!value);
            }}
            aria-checked={value}
            disabled={disabled}
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
            delayLongPress={STATION_SWITCH_HOLD_MS}
            onPressIn={startHold}
            onPressOut={stopHold}
            onLongPress={() => {
                if (disabled) return;
                if (value) turnOff();
                else onValueChange(true);
            }}
            onPress={() => {
                if (disabled || keyHold.current) return;
                if (value) onHoldHint?.();
                else onValueChange(true);
            }}
            {...(Platform.OS === "web" ? { onKeyDown } : null)}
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
                style={{
                    height: 36,
                    minWidth: 48,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: skin.home.switchBorder,
                    backgroundColor: hovered
                        ? skin.home.cardSurface
                        : skin.home.switchSurface,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingLeft: 12,
                    paddingRight: 5,
                }}
            >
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
                {holding ? (
                    <View
                        testID={`${testID}-hold`}
                        pointerEvents="none"
                        style={{
                            // Just below the pill, clear of label and track.
                            position: "absolute",
                            left: 14,
                            right: 14,
                            bottom: -7,
                            height: 3,
                            borderRadius: 2,
                            backgroundColor: skin.home.switchSurface,
                            overflow: "hidden",
                        }}
                    >
                        <Animated.View
                            style={{
                                width: "100%",
                                height: "100%",
                                borderRadius: 2,
                                backgroundColor: skin.home.switchTrackOn,
                                transformOrigin: "left",
                                transform: [{ scaleX: hold }],
                            }}
                        />
                    </View>
                ) : null}
            </View>
        </Pressable>
    );
}
