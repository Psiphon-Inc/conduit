import React from "react";
import { AccessibilityInfo, Platform, Text, View } from "react-native";

import { useAppAppearance } from "@/src/appearance/AppAppearance";
import { useNavigationClearance } from "@/src/layout/NavigationClearance";
import { sharedStyles } from "@/src/styles";

interface ToastActions {
    readonly showToast: (
        message: string,
        options?: { readonly durationMs?: number },
    ) => void;
    readonly dismissToast: () => void;
}
const ToastContext = React.createContext<ToastActions | null>(null);

/** One nonmodal message at a time; replacement resets a bounded 2–10 second timer. */
export function ToastProvider({
    children,
}: {
    readonly children: React.ReactNode;
}) {
    const { skin } = useAppAppearance();
    const bottom = useNavigationClearance();
    const [toast, setToast] = React.useState<{
        message: string;
        duration: number;
        sequence: number;
    } | null>(null);
    const sequence = React.useRef(0);
    const dismissToast = React.useCallback(() => setToast(null), []);
    const showToast = React.useCallback<ToastActions["showToast"]>(
        (message, options) => {
            const requested = options?.durationMs ?? 5000;
            const duration = Number.isFinite(requested)
                ? Math.max(2000, Math.min(10000, requested))
                : 5000;
            setToast({ message, duration, sequence: ++sequence.current });
        },
        [],
    );
    React.useEffect(() => {
        if (!toast) return;
        if (Platform.OS !== "web")
            AccessibilityInfo.announceForAccessibility(toast.message);
        const timer = setTimeout(dismissToast, toast.duration);
        return () => clearTimeout(timer);
    }, [toast, dismissToast]);
    const value = React.useMemo(
        () => ({ showToast, dismissToast }),
        [showToast, dismissToast],
    );
    return (
        <ToastContext.Provider value={value}>
            {children}
            {/* Intentionally instant for every motion preference; never steals focus. */}
            <View
                pointerEvents="none"
                accessibilityLiveRegion="polite"
                role="status"
                testID="toast-region"
                style={{
                    position: "absolute",
                    bottom,
                    left: 16,
                    right: 16,
                    alignItems: "center",
                }}
            >
                {toast ? (
                    <View
                        key={toast.sequence}
                        style={{
                            backgroundColor: skin.sharedSurface,
                            borderColor: skin.accent,
                            borderWidth: 1,
                            borderRadius: 12,
                            padding: 16,
                            maxWidth: 672,
                        }}
                    >
                        <Text
                            style={[
                                sharedStyles.mediumBodyFont,
                                { color: skin.text },
                            ]}
                        >
                            {toast.message}
                        </Text>
                    </View>
                ) : null}
            </View>
        </ToastContext.Provider>
    );
}

/** Toasts require a feature-mounted provider inside appearance and navigation clearance. */
export function useToast(): ToastActions {
    const value = React.useContext(ToastContext);
    if (!value) throw new Error("Toast provider is required for useToast");
    return value;
}
