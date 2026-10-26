import { type ReactNode } from "react";
import { View } from "react-native";

/** Native modal content boundary; accessibility focus remains owned by native dialog controls. */
export function ModalFocusBoundary({
    children,
}: {
    readonly children: ReactNode;
    readonly initialFocusTestID?: string;
    readonly restoreFocus?: () => void;
}) {
    return (
        <View accessibilityViewIsModal style={{ flex: 1 }}>
            {children}
        </View>
    );
}
