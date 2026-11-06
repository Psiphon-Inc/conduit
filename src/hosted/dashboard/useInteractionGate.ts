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
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import React from "react";
import { InteractionManager } from "react-native";

/**
 * Fallback for the Dashboard's heavy content (the regional world map, a
 * large SVG): it mounts once interactions settle, or after this long.
 */
export const DASHBOARD_HEAVY_CONTENT_FALLBACK_MS = 900;

/** Fallback for the regional breakdown modal's country list. */
export const DASHBOARD_REGIONAL_DETAILS_FALLBACK_MS = 250;

/**
 * `false` while `active` is false; once it turns true, becomes true after
 * the running interactions and animations finish
 * (`InteractionManager.runAfterInteractions`) or after `fallbackMs`,
 * whichever comes first. Turning `active` off resets it. Used to keep heavy
 * content from holding up a screen's first paint or a modal's fade-in.
 */
export function useInteractionGate(
    active: boolean,
    fallbackMs: number,
): boolean {
    const [released, setReleased] = React.useState(false);
    React.useEffect(() => {
        if (!active) {
            setReleased(false);
            return;
        }
        let done = false;
        let fallback: ReturnType<typeof setTimeout> | undefined;
        const release = () => {
            if (done) return;
            done = true;
            clearTimeout(fallback);
            setReleased(true);
        };
        const task = InteractionManager.runAfterInteractions(release);
        fallback = setTimeout(release, fallbackMs);
        return () => {
            done = true;
            task.cancel();
            clearTimeout(fallback);
        };
    }, [active, fallbackMs]);
    return active && released;
}
