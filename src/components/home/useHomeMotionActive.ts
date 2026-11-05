import { useAppIsActive } from "@/src/hooks";

/**
 * Home's orbs may move (idle float, connection lights, the waiting ripple)
 * and take holds only while Home is the focused screen and the app is in the
 * foreground: a backgrounded app runs no repeating animation and completes
 * no half-done hold.
 */
export function useHomeMotionActive(focused: boolean): boolean {
    const appActive = useAppIsActive();
    return focused && appActive;
}
