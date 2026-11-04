import React from "react";
import { Animated, Platform, View } from "react-native";

import { useReducedMotionPreference } from "@/src/hooks";

export const DASHBOARD_CROSSFADE_MS = 200;

interface CrossfadeLayer {
    readonly key: string;
    readonly node: React.ReactNode;
}

interface CrossfadeState {
    readonly key: string;
    readonly outgoing: CrossfadeLayer | null;
    /** 0 → 1 over a fade: the incoming layer's opacity. */
    readonly progress: Animated.Value;
}

function nextCrossfade(
    state: CrossfadeState,
    key: string,
    committedNode: React.ReactNode,
    reducedMotion: boolean,
): CrossfadeState {
    if (reducedMotion) {
        return { key, outgoing: null, progress: new Animated.Value(1) };
    }
    if (state.outgoing && state.outgoing.key !== key) {
        // Mid-fade: the outgoing content keeps fading (it never comes back
        // at full opacity); only the incoming content changes.
        return { ...state, key };
    }
    return {
        key,
        outgoing: { key: state.key, node: committedNode },
        progress: new Animated.Value(0),
    };
}

/**
 * Crossfades when `contentKey` changes (window, metric, station): the
 * previous content fades out over the new one in 200ms. Reduce Motion swaps
 * instantly. The outgoing layer never receives input or accessibility focus.
 *
 * The fade is set up while rendering the key change, so the first frame
 * with the new content already has the old one on top; layers are keyed by
 * content key, so the outgoing content keeps its mounted (laid-out) views.
 */
export function DashboardCrossfade({
    contentKey,
    children,
}: {
    readonly contentKey: string;
    readonly children: React.ReactNode;
}) {
    const reducedMotion = useReducedMotionPreference();
    const [state, setState] = React.useState<CrossfadeState>(() => ({
        key: contentKey,
        outgoing: null,
        progress: new Animated.Value(1),
    }));
    // Children of the last commit, all under `state.key`.
    const committed = React.useRef<React.ReactNode>(children);
    React.useLayoutEffect(() => {
        committed.current = children;
    });

    if (state.key !== contentKey) {
        setState(
            nextCrossfade(state, contentKey, committed.current, reducedMotion),
        );
    }

    const { outgoing, progress } = state;
    React.useLayoutEffect(() => {
        if (!outgoing) return;
        const animation = Animated.timing(progress, {
            toValue: 1,
            duration: DASHBOARD_CROSSFADE_MS,
            useNativeDriver: Platform.OS !== "web",
        });
        animation.start(({ finished }) => {
            if (!finished) return;
            setState((current) =>
                current.progress === progress
                    ? { ...current, outgoing: null }
                    : current,
            );
        });
        return () => animation.stop();
    }, [outgoing, progress]);

    const fadeOut = React.useMemo(
        () => progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
        [progress],
    );

    // Children of the same key update in place. Each fade has a fresh
    // value, so the incoming layer never binds to a stale native value.
    const layers = [
        <Animated.View
            key={state.key}
            style={{ opacity: outgoing ? progress : 1 }}
        >
            {children}
        </Animated.View>,
    ];
    if (outgoing) {
        layers.push(
            <Animated.View
                key={outgoing.key}
                pointerEvents="none"
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
                aria-hidden
                style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: 0,
                    opacity: fadeOut,
                }}
            >
                {outgoing.node}
            </Animated.View>,
        );
    }
    return <View>{layers}</View>;
}
