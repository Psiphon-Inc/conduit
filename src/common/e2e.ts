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
export function isE2E(): boolean {
    const value = process.env.EXPO_PUBLIC_E2E;
    return value === "true" || value === "1";
}

/**
 * E2E builds that keep motion reduced: Reanimated `ReduceMotion.Always` and
 * the still orb scene. Only the Android mock build sets
 * `EXPO_PUBLIC_E2E_REDUCED_MOTION=1` (`scripts/e2e-build.sh android-mock`),
 * because idle animation loops can saturate the UI thread and starve
 * Maestro's input driver on the mock CI runs. The real E2E build (the build used
 * for manual device walkthroughs) animates like a release build. Test markers and test
 * inputs stay on `isE2E()`.
 */
export function isE2EReducedMotion(): boolean {
    return isE2E() && process.env.EXPO_PUBLIC_E2E_REDUCED_MOTION === "1";
}

export function isPerf(): boolean {
    return process.env.EXPO_PUBLIC_PERF === "1";
}

export function isE2EMockProxy(): boolean {
    const value = process.env.EXPO_PUBLIC_E2E_MOCK_PROXY;
    return value === "true" || value === "1";
}
