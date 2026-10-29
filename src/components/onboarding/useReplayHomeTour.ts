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
import { MORE_INFO_HREF } from "@/src/components/settings/settingsRoutes";

/**
 * Settings › Support › More Info (native): queue a Home tour replay and
 * return to Home (popping Settings). Home starts the same steps once it is
 * focused and ready; the stations are untouched. Web's More Info opens
 * Learn more instead.
 */
export function useReplayHomeTour(): () => void {
    const router = useRouter();
    return React.useCallback(() => {
        requestHomeTourReplay();
        router.dismissTo(MORE_INFO_HREF);
    }, [router]);
}
