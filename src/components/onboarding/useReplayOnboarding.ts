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

import { ONBOARDING_REPLAY_HREF } from "@/src/components/settings/settingsRoutes";

/**
 * Settings › Support › More Info (native): open the first-launch pages
 * again over Settings (`/(app)/onboarding?replay=1`). Their end returns to
 * Home and replays the Home tour; the stations and the stored onboarding
 * state are untouched. Web's More Info opens Learn more instead.
 */
export function useReplayOnboarding(): () => void {
    const router = useRouter();
    return React.useCallback(() => {
        router.push(ONBOARDING_REPLAY_HREF);
    }, [router]);
}
