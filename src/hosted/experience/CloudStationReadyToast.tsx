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
import { usePathname } from "expo-router";
import React from "react";
import { useTranslation } from "react-i18next";

import { navigationTabForPath } from "@/src/components/nav/navigationPolicy";
import { useToast } from "@/src/components/ui/Toast";
import {
    INITIAL_CLOUD_STATION_READY_TRACKER,
    observeCloudStationReadiness,
    takeCloudStationReadyAnnouncement,
} from "@/src/hosted/experience/cloudStationReady";
import { useHostedExperienceState } from "@/src/hosted/experience/hooks";

/**
 * Headless global owner of the “Conduit Cloud is on” toast,
 * mounted once in each app layout beside `SoundTriggers`. It watches the
 * provider's hosted conduits snapshot (polled every 10 s by HCB's
 * `poll_after_seconds` while a station is provisioning) and toasts once
 * when the account's Cloud station is *observed* to go from not ready to
 * ready — never for a purchase result or an unconfirmed activation timeout,
 * never for a station already ready at launch/sign-in, and not again on
 * re-renders, refetches or remounts. The toast waits for Home, so leaving
 * the setup screen (or being on another tab) loses nothing. If the app is
 * closed when the station becomes ready there is no notification; the next
 * launch baselines it as ready (no push work in 2.6).
 */
export function CloudStationReadyToast(): null {
    const state = useHostedExperienceState();
    const pathname = usePathname();
    const { showToast } = useToast();
    const { t } = useTranslation();
    const tracker = React.useRef(INITIAL_CLOUD_STATION_READY_TRACKER);
    const accountId =
        state.authPhase === "authenticated"
            ? (state.session?.accountId ?? null)
            : null;
    const snapshot = state.conduitsSnapshot;
    const onHome = navigationTabForPath(pathname ?? "") === "home";

    React.useEffect(() => {
        const observed = observeCloudStationReadiness(tracker.current, {
            accountId,
            snapshot,
        });
        const { tracker: settled, show } = takeCloudStationReadyAnnouncement(
            observed,
            onHome,
        );
        tracker.current = settled;
        if (show) showToast(t("HOSTED_CLOUD_ON_TOAST_I18N.string"));
    }, [accountId, onHome, showToast, snapshot, t]);

    return null;
}
