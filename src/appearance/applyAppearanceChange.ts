/**
 * Native has no snapshot API without a new dependency: the change applies at
 * once and `AppearanceCrossfade` fades the previous skin's backdrop out over
 * the new paint (300ms, Reduce Motion 150ms).
 */
export function applyAppearanceChange(
    apply: () => void,
    _reducedMotion: boolean,
): void {
    apply();
}
