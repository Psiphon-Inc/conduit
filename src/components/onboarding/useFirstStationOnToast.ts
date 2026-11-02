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
import { useTranslation } from "react-i18next";

import { toErrorString } from "@/src/common/errors";
import { timedLog } from "@/src/common/utils";
import { claimFirstStationOnToast } from "@/src/components/onboarding/onboardingState";
import { useToast } from "@/src/components/ui/Toast";

/**
 * One-time confirmation “Your station is on. People can now connect
 * through your phone.” after the first successful local start: `running` is
 * the observed native RUNNING status (not a tap, and never a failed or
 * cancelled start). Only installs that went through the new first launch get
 * it, once (`claimFirstStationOnToast`); checked at most once per session,
 * and held back while the Home tour shows.
 */
export function useFirstStationOnToast({
    running,
    suppressed,
}: {
    readonly running: boolean;
    readonly suppressed: boolean;
}): void {
    const { showToast } = useToast();
    const { t } = useTranslation();
    const checked = React.useRef(false);
    React.useEffect(() => {
        if (!running || suppressed || checked.current) return;
        checked.current = true;
        claimFirstStationOnToast()
            .then((show) => {
                if (show)
                    showToast(t("HOME_FIRST_STATION_ON_TOAST_I18N.string"));
            })
            .catch((error) => {
                timedLog(
                    `first-on toast check failed: ${toErrorString(error)}`,
                );
            });
    }, [running, showToast, suppressed, t]);
}
