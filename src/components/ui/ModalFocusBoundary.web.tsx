import React from "react";

import { ToastLayerContext } from "@/src/components/ui/ToastLayerContext";

/**
 * Web dialog focus trap; callers identify Cancel as initial focus for
 * destructive dialogs. Escape never reaches the page: it is forwarded to
 * `onRequestClose` (ModalStore's per-entry policy), which ignores it for
 * nondismissible entries. The toast layer registers this surface so modal
 * toasts stay inside the trap. `active` is false for a ModalStore entry under
 * a pushed one: it stays mounted but traps nothing, and when it is active
 * again it keeps focus that is already inside it. Focus is restored to the
 * opener only when the boundary unmounts (its entry closed).
 * `pointerEvents="box-none"` lets clicks through the boundary itself (a
 * guided flow's hole); its children opt back in with their own
 * `pointerEvents` (CSS `pointer-events` is inherited).
 */
export function ModalFocusBoundary({
    children,
    active = true,
    initialFocusTestID,
    restoreFocus,
    onRequestClose,
    pointerEvents,
}: {
    readonly children: React.ReactNode;
    readonly pointerEvents?: "box-none";
    readonly active?: boolean;
    readonly initialFocusTestID?: string;
    readonly restoreFocus?: () => void;
    readonly onRequestClose?: () => void;
}) {
    const requestClose = React.useRef(onRequestClose);
    requestClose.current = onRequestClose;
    const container = React.useRef<HTMLDivElement>(null);
    const registerToastLayer = React.useContext(ToastLayerContext)?.register;
    React.useLayoutEffect(() => {
        if (active && container.current)
            return registerToastLayer?.(container.current);
    }, [active, registerToastLayer]);
    const restoreFocusRef = React.useRef(restoreFocus);
    restoreFocusRef.current = restoreFocus;
    React.useEffect(() => () => restoreFocusRef.current?.(), []);
    React.useEffect(() => {
        const root = container.current;
        if (!root || !active) return;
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
        // The dialog itself is an overlay laid out in the viewport: focusing
        // it never scrolls the page (or a host under it). A page even 1px
        // taller than the viewport would scroll to show it, moving the
        // screen under a guided flow's measured spotlight.
        const focusDialog = () => root.focus({ preventScroll: true });
        const focusFirst = (control: HTMLElement | undefined) => {
            if (control) control.focus();
            else focusDialog();
        };
        if (!root.contains(document.activeElement))
            focusFirst(initial ?? focusable()[0]);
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
                focusDialog();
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
                focusFirst(focusable()[0]);
        };
        document.addEventListener("keydown", keydown, true);
        document.addEventListener("focusin", focusin);
        return () => {
            document.removeEventListener("keydown", keydown, true);
            document.removeEventListener("focusin", focusin);
        };
    }, [active, initialFocusTestID]);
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
                ...(pointerEvents === "box-none"
                    ? { pointerEvents: "none" as const }
                    : null),
            }}
        >
            {children}
        </div>
    );
}
