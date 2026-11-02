/** Whole-app appearance change crossfade: 300ms, Reduce Motion 150ms. */
export const APPEARANCE_CROSSFADE_MS = 300;
export const APPEARANCE_CROSSFADE_REDUCED_MS = 150;

export function appearanceCrossfadeMs(reducedMotion: boolean): number {
    return reducedMotion
        ? APPEARANCE_CROSSFADE_REDUCED_MS
        : APPEARANCE_CROSSFADE_MS;
}

let snapshotTransitionActive = false;

/**
 * True while a platform snapshot crossfade (web View Transitions) already
 * animates the change, so the backdrop overlay must not fade on top of it.
 */
export function isSnapshotTransitionActive(): boolean {
    return snapshotTransitionActive;
}

export function setSnapshotTransitionActive(active: boolean): void {
    snapshotTransitionActive = active;
}

const commitListeners = new Set<() => void>();

/** Called by the provider after a new appearance value has committed. */
export function notifyAppearanceCommitted(): void {
    for (const listener of Array.from(commitListeners)) listener();
}

/** Resolves after the next appearance commit, or after `timeoutMs`. */
export function waitForAppearanceCommit(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
        const done = () => {
            commitListeners.delete(done);
            clearTimeout(timer);
            resolve();
        };
        const timer = setTimeout(done, timeoutMs);
        commitListeners.add(done);
    });
}
