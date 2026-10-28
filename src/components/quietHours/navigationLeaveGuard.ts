/**
 * A page with unapplied changes may hold app-initiated navigation that would
 * leave it (the bottom navigation's tab taps) until the user decides.
 * One guard at a time: the Quiet hours page registers one while it has
 * staged changes (`useQuietHoursLeaveGuard`). Route removals the app does
 * not initiate here (back row, Android Back) are held by `usePreventRemove`.
 *
 * Limitation (single guard): there is one module-level slot, not a stack.
 * Registering a second guard replaces the first, and unregistering the
 * second does not restore the first (its unregister only clears the slot
 * if it is still the active guard). That is fine while at most one page
 * holds staged changes at a time — today only Quiet hours, which is never
 * stacked on itself. A second page that needs a leave guard while another
 * guarded page stays mounted beneath it would need a stack (or per-route
 * ownership) here first.
 */
export type NavigationLeaveGuard = (proceed: () => void) => void;

let activeGuard: NavigationLeaveGuard | null = null;

/** Registers `guard`; the returned function unregisters it (if still active). */
export function registerNavigationLeaveGuard(
    guard: NavigationLeaveGuard,
): () => void {
    activeGuard = guard;
    return () => {
        if (activeGuard === guard) activeGuard = null;
    };
}

/**
 * `true` when a guard took this navigation over: nothing may move now, and
 * the guard calls `proceed` only if the user chooses to leave (with itself
 * already lifted). `false`: no guard, navigate normally.
 */
export function holdNavigationLeave(proceed: () => void): boolean {
    if (!activeGuard) return false;
    activeGuard(proceed);
    return true;
}
