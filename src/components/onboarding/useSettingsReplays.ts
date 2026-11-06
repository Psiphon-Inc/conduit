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
import { useRouter } from "expo-router";
import React from "react";

import { requestHomeTourReplay } from "@/src/components/onboarding/homeTourReplay";
import {
    HOME_HREF,
    WELCOME_SCREENS_REPLAY_HREF,
} from "@/src/components/settings/settingsRoutes";

/**
 * Settings › Support › Welcome screens (native): open the first-launch
 * pages again over Settings (`/(app)/onboarding?replay=1&returnTo=settings`).
 * Their end returns to Settings; nothing is stored and no Home tour is
 * requested. The stations and the stored onboarding state are untouched.
 */
export function useReplayWelcomeScreens(): () => void {
    const router = useRouter();
    return React.useCallback(() => {
        router.push(WELCOME_SCREENS_REPLAY_HREF);
    }, [router]);
}

/**
 * Settings › Support › Home tour (native): go Home (popping Settings, as the
 * Home tab does) and replay the Home tour there once Home is ready
 * (`homeTourReplay.ts`). Home resets its cards and scroll before the tour
 * measures anything (`useHomeCards`).
 */
export function useReplayHomeTour(): () => void {
    const router = useRouter();
    return React.useCallback(() => {
        requestHomeTourReplay();
        router.dismissTo(HOME_HREF);
    }, [router]);
}
