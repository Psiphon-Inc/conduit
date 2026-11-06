import React from "react";
import { AccessibilityInfo, Platform } from "react-native";

/**
 * Live screen-reader state (`AccessibilityInfo`), false until known. Web is
 * always false: browsers don't expose screen readers (react-native-web
 * resolves `true` unconditionally), and web screen-reader users get the
 * keyboard hold plus the control's own semantics.
 */
export function useScreenReaderEnabled(): boolean {
    const [enabled, setEnabled] = React.useState(false);
    React.useEffect(() => {
        if (Platform.OS === "web") return;
        let current = true;
        void Promise.resolve(AccessibilityInfo.isScreenReaderEnabled?.())
            .then((value) => {
                if (current) setEnabled(value === true);
            })
            .catch(() => {});
        const subscription = AccessibilityInfo.addEventListener?.(
            "screenReaderChanged",
            setEnabled,
        );
        return () => {
            current = false;
            subscription?.remove();
        };
    }, []);
    return enabled;
}
