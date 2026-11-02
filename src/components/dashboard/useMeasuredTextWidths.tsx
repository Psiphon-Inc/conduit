import React from "react";
import { Text, type TextStyle, View } from "react-native";

/**
 * Measures rendered text widths (real font metrics on every platform) with
 * an invisible, non-accessible layer. Returns `null` only until the first
 * complete measurement, so the first layout never guesses; later new texts
 * (window or locale changes) keep the chart visible and are measured in the
 * background, with callers estimating them for at most a frame. Every text
 * stays mounted in the layer so a late web-font load re-measures it.
 */
export function useMeasuredTextWidths(
    texts: readonly string[],
    style: TextStyle,
): {
    readonly widths: ReadonlyMap<string, number> | null;
    readonly measurer: React.ReactElement;
} {
    const [measured, setMeasured] = React.useState<Map<string, number>>(
        () => new Map(),
    );
    const pending = texts.filter((text) => !measured.has(text));
    const everComplete = React.useRef(false);
    if (pending.length === 0) everComplete.current = true;
    const widths = everComplete.current ? measured : null;
    const measurer = (
        <View
            testID={pending.length > 0 ? "dash-measuring" : undefined}
            pointerEvents="none"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            aria-hidden
            style={{
                position: "absolute",
                left: 0,
                top: 0,
                opacity: 0,
                flexDirection: "column",
                alignItems: "flex-start",
            }}
        >
            {texts.map((text) => (
                <View key={text} style={{ alignSelf: "flex-start" }}>
                    <Text
                        numberOfLines={1}
                        style={style}
                        onLayout={(event) => {
                            // Layout widths can be rounded down; one spare
                            // point keeps the label from ellipsizing.
                            const width =
                                Math.ceil(event.nativeEvent.layout.width) + 1;
                            setMeasured((current) => {
                                if (current.get(text) === width) {
                                    return current;
                                }
                                const next = new Map(current);
                                next.set(text, width);
                                return next;
                            });
                        }}
                    >
                        {text}
                    </Text>
                </View>
            ))}
        </View>
    );
    return { widths, measurer };
}
