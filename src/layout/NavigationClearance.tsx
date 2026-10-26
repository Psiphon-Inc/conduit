import React from "react";
import { type ViewStyle } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import { useLayoutMode } from "@/src/layout/appLayout";

const NavigationClearanceContext = React.createContext<number | null>(null);

/** Fallback bottom navigation footprint in px, including a 16px content gap. */
export const DEFAULT_NAVIGATION_CLEARANCE = 72 + 16;

/** Shell publishes total bottom clearance in px, including safe area and content gap. */
export function NavigationClearanceProvider({
    bottom,
    children,
}: {
    readonly bottom: number;
    readonly children: React.ReactNode;
}) {
    if (!Number.isFinite(bottom) || bottom < 0) {
        throw new Error(
            "Navigation clearance must be finite nonnegative pixels",
        );
    }
    return (
        <NavigationClearanceContext.Provider value={bottom}>
            {children}
        </NavigationClearanceContext.Provider>
    );
}

/** Scroll content and toasts share this clearance; never add safe area a second time. */
export function useNavigationClearance(): number {
    const published = React.useContext(NavigationClearanceContext);
    const insets = React.useContext(SafeAreaInsetsContext);
    const { navigationPlacement } = useLayoutMode();
    return (
        published ??
        (insets?.bottom ?? 0) +
            (navigationPlacement === "bottom"
                ? DEFAULT_NAVIGATION_CLEARANCE
                : 16)
    );
}

/** Apply as ScrollView contentContainerStyle; avoids double-counting contentInset. */
export function useNavigationScrollPadding(): ViewStyle {
    return { paddingBottom: useNavigationClearance() };
}
