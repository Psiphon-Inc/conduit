import React from "react";
import { Animated, Platform, View } from "react-native";

import { useReducedMotionPreference } from "@/src/hooks";

export const DASHBOARD_CROSSFADE_MS = 200;

/**
 * Crossfades when `contentKey` changes (window, metric, station): the
 * previous content fades out over the new one in 200ms. Reduce Motion swaps
 * instantly. The outgoing layer never receives input or accessibility focus.
 */
export function DashboardCrossfade({
    contentKey,
    children,
}: {
    readonly contentKey: string;
    readonly children: React.ReactNode;
}) {
    const reducedMotion = useReducedMotionPreference();
    const progress = React.useRef(new Animated.Value(1)).current;
    const latest = React.useRef({ key: contentKey, node: children });
    const [outgoing, setOutgoing] = React.useState<React.ReactNode>(null);

    if (latest.current.key === contentKey) {
        latest.current.node = children;
    }

    React.useEffect(() => {
        if (latest.current.key === contentKey) return;
        const previous = latest.current.node;
        latest.current = { key: contentKey, node: children };
        if (reducedMotion) {
            progress.stopAnimation();
            progress.setValue(1);
            setOutgoing(null);
            return;
        }
        setOutgoing(previous);
        progress.setValue(0);
        const animation = Animated.timing(progress, {
            toValue: 1,
            duration: DASHBOARD_CROSSFADE_MS,
            useNativeDriver: Platform.OS !== "web",
        });
        animation.start(({ finished }) => {
            if (finished) setOutgoing(null);
        });
        return () => animation.stop();
        // Only a key change starts a crossfade; children update in place.
    }, [contentKey]);

    return (
        <View>
            <Animated.View style={{ opacity: outgoing ? progress : 1 }}>
                {children}
            </Animated.View>
            {outgoing ? (
                <Animated.View
                    pointerEvents="none"
                    importantForAccessibility="no-hide-descendants"
                    accessibilityElementsHidden
                    aria-hidden
                    style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: 0,
                        opacity: progress.interpolate({
                            inputRange: [0, 1],
                            outputRange: [1, 0],
                        }),
                    }}
                >
                    {outgoing}
                </Animated.View>
            ) : null}
        </View>
    );
}
