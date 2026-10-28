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

/**
 * LIVE/OFF labelled switch (Figma `1342:8507`, Home header). Presentation only:
 * `value` is the displayed (possibly optimistic) state owned by the caller.
 * Discrete component so a later guided tour can attach a highlight target.
 */
export function StationSwitch({
    value,
    onValueChange,
    disabled = false,
    busy = false,
    testID = "home-station-switch",
}: {
    readonly value: boolean;
    readonly onValueChange: (next: boolean) => void;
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
            aria-checked={value}
            disabled={disabled}
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
            onPress={() => {
                if (!disabled) onValueChange(!value);
            }}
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
            </View>
        </Pressable>
    );
}
