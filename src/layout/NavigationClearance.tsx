import React from "react";
import { Platform } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import { retainNavigationFocusClearance } from "@/src/layout/navigationFocusClearance";

const NavigationClearanceContext = React.createContext<number | null>(null);
const NavigationMeasurementContext = React.createContext<
    (bottom: number) => void
>(() => {});

/** Fallback bottom navigation footprint in px, including a 16px content gap. */
export const DEFAULT_NAVIGATION_CLEARANCE = 56 + 8 + 16;

/** Gap published (above the safe area) while the shell hides the nav. */
const HIDDEN_NAVIGATION_CLEARANCE = 16;

/** Shell publishes total bottom clearance in px, including safe area and content gap. */
export function NavigationClearanceProvider({
    bottom,
    children,
}: {
    readonly bottom?: number;
    readonly children: React.ReactNode;
}) {
    const [measured, setMeasured] = React.useState(0);
    const clearance = bottom ?? measured;
    const insets = React.useContext(SafeAreaInsetsContext);
    // A floating nav obscures the bottom only while the published clearance
    // exceeds the hidden-route gap (flow routes publish inset + 16).
    const navigationMounted =
        clearance > (insets?.bottom ?? 0) + HIDDEN_NAVIGATION_CLEARANCE;
    React.useEffect(() => {
        // Keyboard focus never lands beneath the floating nav (F3).
        if (
            !navigationMounted ||
            Platform.OS !== "web" ||
            typeof document === "undefined"
        )
            return;
        return retainNavigationFocusClearance(document);
    }, [navigationMounted]);
    if (!Number.isFinite(clearance) || clearance < 0) {
        throw new Error(
            "Navigation clearance must be finite nonnegative pixels",
        );
    }
    return (
        <NavigationMeasurementContext.Provider value={setMeasured}>
            <NavigationClearanceContext.Provider value={clearance}>
                {children}
            </NavigationClearanceContext.Provider>
        </NavigationMeasurementContext.Provider>
    );
}

/** Scroll content and toasts share this clearance; never add safe area a second time. */
export function useNavigationClearance(): number {
    const published = React.useContext(NavigationClearanceContext);
    const insets = React.useContext(SafeAreaInsetsContext);
    return published ?? (insets?.bottom ?? 0) + DEFAULT_NAVIGATION_CLEARANCE;
}

/** Only the shell publishes its measured footprint plus the 16px content gap. */
export function usePublishNavigationClearance(): (bottom: number) => void {
    return React.useContext(NavigationMeasurementContext);
}

/** Apply as ScrollView contentContainerStyle; avoids double-counting contentInset. */
export function useNavigationScrollPadding(): {
    readonly paddingBottom: number;
} {
    return { paddingBottom: useNavigationClearance() };
}
