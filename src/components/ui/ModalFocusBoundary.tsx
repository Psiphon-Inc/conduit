import { type ReactNode } from "react";
import { View } from "react-native";

/**
 * Native modal content boundary; accessibility focus remains owned by native
 * dialog controls. Android Back is routed by ModalHost, so `onRequestClose`
 * (web Escape) is unused here.
 */
export function ModalFocusBoundary({
    children,
    active = true,
    pointerEvents,
}: {
    readonly children: ReactNode;
    /** "box-none": touches pass through the boundary itself, not its children. */
    readonly pointerEvents?: "box-none";
    /** False for a ModalStore entry under a pushed one (kept mounted, inert). */
    readonly active?: boolean;
    readonly initialFocusTestID?: string;
    readonly restoreFocus?: () => void;
    readonly onRequestClose?: () => void;
}) {
    return (
        <View
            accessibilityViewIsModal={active}
            pointerEvents={pointerEvents}
            style={{ flex: 1 }}
        >
            {children}
        </View>
    );
}
