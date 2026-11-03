/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */
import React from "react";

/**
 * The end of a More Info replay of the first-launch pages
 * (`/(app)/onboarding?replay=1`) asks Home to replay the tour. The request
 * waits here until Home is focused and ready, then Home consumes it.
 */
let replayRequested = false;
const listeners = new Set<() => void>();

function emit(): void {
    for (const listener of listeners) listener();
}

export function requestHomeTourReplay(): void {
    replayRequested = true;
    emit();
}

export function consumeHomeTourReplay(): void {
    if (!replayRequested) return;
    replayRequested = false;
    emit();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function getSnapshot(): boolean {
    return replayRequested;
}

/** True while a tour replay request is pending. */
export function useHomeTourReplayRequested(): boolean {
    return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
