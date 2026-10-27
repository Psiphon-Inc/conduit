import React from "react";

import { ToastLayerContext } from "@/src/components/ui/ToastLayerContext";

/**
 * Web dialog focus trap; callers identify Cancel as initial focus for
 * destructive dialogs. Escape never reaches the page: it is forwarded to
 * `onRequestClose` (ModalStore's per-entry policy), which ignores it for
 * nondismissible entries. The toast layer registers this surface so modal
 * toasts stay inside the trap.
 */
export function ModalFocusBoundary({
    children,
    initialFocusTestID,
    restoreFocus,
    onRequestClose,
}: {
    readonly children: React.ReactNode;
    readonly initialFocusTestID?: string;
    readonly restoreFocus?: () => void;
    readonly onRequestClose?: () => void;
}) {
    const requestClose = React.useRef(onRequestClose);
    requestClose.current = onRequestClose;
    const container = React.useRef<HTMLDivElement>(null);
    const registerToastLayer = React.useContext(ToastLayerContext)?.register;
    React.useLayoutEffect(() => {
        if (container.current) return registerToastLayer?.(container.current);
    }, [registerToastLayer]);
    React.useEffect(() => {
        const root = container.current;
        if (!root) return;
        const focusable = () =>
            Array.from(
                root.querySelectorAll<HTMLElement>(
                    'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
                ),
            ).filter(
                (element) =>
                    element.tabIndex >= 0 &&
                    element.getAttribute("aria-disabled") !== "true" &&
                    !element.hidden,
            );
        const initial = initialFocusTestID
            ? Array.from(
                  root.querySelectorAll<HTMLElement>("[data-testid]"),
              ).find((element) => element.dataset.testid === initialFocusTestID)
            : undefined;
        (initial ?? focusable()[0] ?? root).focus();
        const keydown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                requestClose.current?.();
                return;
            }
            if (event.key !== "Tab") return;
            const controls = focusable();
            const first = controls[0];
            const last = controls[controls.length - 1];
            if (!first || !last) {
                event.preventDefault();
                root.focus();
                return;
            }
            if (
                event.shiftKey &&
                (document.activeElement === first ||
                    !root.contains(document.activeElement))
            ) {
                event.preventDefault();
                last.focus();
            } else if (
                !event.shiftKey &&
                (document.activeElement === last ||
                    !root.contains(document.activeElement))
            ) {
                event.preventDefault();
                first.focus();
            }
        };
        const focusin = () => {
            if (!root.contains(document.activeElement))
                (focusable()[0] ?? root).focus();
        };
        document.addEventListener("keydown", keydown, true);
        document.addEventListener("focusin", focusin);
        return () => {
            document.removeEventListener("keydown", keydown, true);
            document.removeEventListener("focusin", focusin);
            restoreFocus?.();
        };
    }, [initialFocusTestID, restoreFocus]);
    return (
        <div
            ref={container}
            role="dialog"
            aria-modal="true"
            tabIndex={-1}
            style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                outline: "none",
                position: "relative",
            }}
        >
            {children}
        </div>
    );
}
