import { type Href, useFocusEffect, usePathname } from "expo-router";
import React from "react";
import {
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    type ScrollView,
    type ScrollViewProps,
} from "react-native";

import {
    type NavigationTab,
    isNavigationVisible,
    navigationTabForPath,
} from "@/src/components/nav/navigationPolicy";
import { useReducedMotionPreference } from "@/src/hooks";

interface NavigationMemory {
    readonly offsets: Map<string, number>;
    readonly routes: Map<NavigationTab, Href>;
    readonly scrollToTop: Map<string, () => void>;
}
const NavigationScrollContext = React.createContext<NavigationMemory | null>(
    null,
);

/** Session-only per-route scroll and last sub-page memory; router owns actual history. */
export function NavigationScrollProvider({
    children,
}: {
    readonly children: React.ReactNode;
}) {
    const [memory] = React.useState<NavigationMemory>(() => ({
        offsets: new Map(),
        routes: new Map(),
        scrollToTop: new Map(),
    }));
    const pathname = usePathname();
    React.useEffect(() => {
        // SAFETY: usePathname supplies an already-resolved router path, not external input.
        if (isNavigationVisible(pathname))
            memory.routes.set(navigationTabForPath(pathname), pathname as Href);
    }, [memory, pathname]);
    return (
        <NavigationScrollContext.Provider value={memory}>
            {children}
        </NavigationScrollContext.Provider>
    );
}

/** Shell restores last sub-page; active-tab taps use its registered scroll owner. */
export function useNavigationMemory(): NavigationMemory | null {
    return React.useContext(NavigationScrollContext);
}

/** Wire to root ScrollView only; offsets survive stack unmounts without persistence. */
export function useNavigationScroll(
    ref: React.RefObject<Pick<ScrollView, "scrollTo"> | null>,
    enabled = true,
): Pick<
    ScrollViewProps,
    | "onContentSizeChange"
    | "onScrollBeginDrag"
    | "onScroll"
    | "scrollEventThrottle"
> {
    const memory = useNavigationMemory();
    const pathname = usePathname();
    // Stack retains inactive screens while its global pathname changes.
    const path = React.useRef(pathname).current;
    const focused = React.useRef(false);
    const reduced = useReducedMotionPreference();
    const restoring = React.useRef(true);
    const restore = React.useCallback(() => {
        if (!enabled || !focused.current || !restoring.current || !ref.current)
            return;
        ref.current.scrollTo({
            y: memory?.offsets.get(path) ?? 0,
            animated: false,
        });
    }, [enabled, memory, path, ref]);
    useFocusEffect(
        React.useCallback(() => {
            if (!enabled || !memory) return;
            focused.current = true;
            restoring.current = true;
            restore();
            const top = () => {
                restoring.current = false;
                memory.offsets.set(path, 0);
                ref.current?.scrollTo({ y: 0, animated: !reduced });
            };
            memory.scrollToTop.set(path, top);
            return () => {
                focused.current = false;
                if (memory.scrollToTop.get(path) === top)
                    memory.scrollToTop.delete(path);
            };
        }, [enabled, memory, path, reduced, ref, restore]),
    );
    return {
        onContentSizeChange: restore,
        onScrollBeginDrag: () => {
            restoring.current = false;
        },
        onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            if (!enabled || !focused.current) return;
            const offset = event.nativeEvent.contentOffset.y;
            if (
                restoring.current &&
                offset === 0 &&
                (memory?.offsets.get(path) ?? 0) > 0
            )
                return;
            restoring.current = false;
            memory?.offsets.set(path, offset);
        },
        scrollEventThrottle: 16,
    };
}
