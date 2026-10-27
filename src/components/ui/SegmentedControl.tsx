import React from "react";
import { Animated, Pressable, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import {
    SEGMENTED_CONTROL_BORDER,
    SEGMENTED_CONTROL_GEOMETRY,
    SEGMENTED_CONTROL_MIN_HIT,
    SEGMENTED_CONTROL_PADDING,
    SEGMENTED_CONTROL_SLIDE_MS,
    type SegmentedControlProps,
} from "@/src/components/ui/segmentedControlProps";
import { useReducedMotionPreference } from "@/src/hooks";

/**
 * Native connected glass track (Figma `1492:8748`): translucent track with a
 * white thumb that slides 200ms to the selected option (instant with Reduce
 * Motion). The visual track is 40/32 tall; each radio keeps a 44px target.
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
    const reducedMotion = useReducedMotionPreference();
    const hitHeight = Math.max(geometry.height, SEGMENTED_CONTROL_MIN_HIT);
    const inset = SEGMENTED_CONTROL_PADDING + SEGMENTED_CONTROL_BORDER;
    const [trackWidth, setTrackWidth] = React.useState(0);
    const selectedIndex = options.findIndex((option) => option.value === value);
    const position = React.useRef(
        new Animated.Value(Math.max(0, selectedIndex)),
    ).current;
    const thumbWidth =
        options.length > 0
            ? Math.max(0, (trackWidth - 2 * inset) / options.length)
            : 0;

    React.useEffect(() => {
        if (selectedIndex < 0) return;
        if (reducedMotion) {
            position.stopAnimation();
            position.setValue(selectedIndex);
            return;
        }
        const animation = Animated.timing(position, {
            toValue: selectedIndex,
            duration: SEGMENTED_CONTROL_SLIDE_MS,
            useNativeDriver: true,
        });
        animation.start();
        return () => animation.stop();
    }, [position, reducedMotion, selectedIndex]);

    return (
        <View
            testID={testID}
            accessibilityRole="radiogroup"
            accessibilityLabel={label}
            onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
            style={{ height: hitHeight, justifyContent: "center" }}
        >
            <View
                pointerEvents="none"
                style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: (hitHeight - geometry.height) / 2,
                    height: geometry.height,
                    borderRadius: geometry.radius,
                    borderWidth: SEGMENTED_CONTROL_BORDER,
                    borderColor: paint.trackBorder,
                    backgroundColor: paint.trackSurface,
                }}
            >
                {selectedIndex >= 0 && thumbWidth > 0 ? (
                    <Animated.View
                        testID={testID ? `${testID}-thumb` : undefined}
                        style={{
                            position: "absolute",
                            top: SEGMENTED_CONTROL_PADDING,
                            bottom: SEGMENTED_CONTROL_PADDING,
                            left: SEGMENTED_CONTROL_PADDING,
                            width: thumbWidth,
                            borderRadius: geometry.thumbRadius,
                            backgroundColor: paint.thumbSurface,
                            boxShadow: `0px 2px 6px ${paint.thumbShadow}`,
                            transform: [
                                {
                                    translateX: Animated.multiply(
                                        position,
                                        thumbWidth,
                                    ),
                                },
                            ],
                        }}
                    />
                ) : null}
            </View>
            <View
                style={{
                    flexDirection: "row",
                    height: hitHeight,
                    paddingHorizontal: inset,
                }}
            >
                {options.map((option) => {
                    const checked = option.value === value;
                    const blocked = disabled || Boolean(option.disabled);
                    return (
                        <Pressable
                            key={option.value}
                            testID={option.testID}
                            accessibilityRole="radio"
                            accessibilityLabel={option.label}
                            accessibilityState={{ checked, disabled: blocked }}
                            disabled={blocked}
                            onPress={() => {
                                if (!blocked) onChange(option.value);
                            }}
                            style={{
                                flex: 1,
                                minWidth: SEGMENTED_CONTROL_MIN_HIT,
                                minHeight: SEGMENTED_CONTROL_MIN_HIT,
                                alignItems: "center",
                                justifyContent: "center",
                                paddingHorizontal: 6,
                            }}
                        >
                            <Text
                                numberOfLines={1}
                                style={{
                                    fontFamily: checked
                                        ? "JuraBold"
                                        : "JuraMedium",
                                    fontSize: geometry.fontSize,
                                    color: blocked
                                        ? paint.disabledText
                                        : checked
                                          ? paint.selectedText
                                          : paint.idleText,
                                }}
                            >
                                {option.label}
                            </Text>
                        </Pressable>
                    );
                })}
            </View>
        </View>
    );
}
