/**
 * A page with unapplied changes may hold app-initiated navigation that would
 * leave it (the bottom navigation's tab taps) until the user decides.
 * One guard at a time: the Quiet hours page registers one while it has
 * staged changes (`useQuietHoursLeaveGuard`). Route removals the app does
 * not initiate here (back row, Android Back) are held by `usePreventRemove`.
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
