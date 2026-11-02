import {
    appearanceCrossfadeMs,
    setSnapshotTransitionActive,
    waitForAppearanceCommit,
} from "@/src/appearance/appearanceTransition";

const STYLE_ID = "conduit-appearance-crossfade";
/** Upper bound on holding the old snapshot while the new paint commits. */
const COMMIT_WAIT_MS = 500;

/**
 * Browsers with View Transitions get a true whole-page crossfade: the old
 * frame is snapshotted, the change is applied and awaited until the provider
 * commits it, then the snapshots crossfade over 300ms (Reduce Motion
 * 150ms). Elsewhere the change applies at once and `AppearanceCrossfade`
 * fades the old backdrop out.
 */
export function applyAppearanceChange(
    apply: () => void,
    reducedMotion: boolean,
): void {
    if (typeof document.startViewTransition !== "function") {
        apply();
        return;
    }
    let style = document.getElementById(STYLE_ID);
    if (!style) {
        style = document.createElement("style");
        style.id = STYLE_ID;
        document.head.appendChild(style);
    }
    const ms = appearanceCrossfadeMs(reducedMotion);
    style.textContent = `::view-transition-old(root),::view-transition-new(root){animation-duration:${ms}ms;}`;
    setSnapshotTransitionActive(true);
    try {
        const transition = document.startViewTransition(async () => {
            const committed = waitForAppearanceCommit(COMMIT_WAIT_MS);
            apply();
            await committed;
        });
        void transition.finished.finally(() =>
            setSnapshotTransitionActive(false),
        );
    } catch {
        setSnapshotTransitionActive(false);
        apply();
    }
}
