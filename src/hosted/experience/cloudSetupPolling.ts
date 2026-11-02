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

import { ConduitsSnapshot } from "@/src/hosted/contracts";
import { isAwaitingCloudStation } from "@/src/hosted/experience/cloudStationReady";

/** Polling while waiting for a Cloud station stops after this long without change. */
export const CLOUD_SETUP_POLL_WINDOW_MS = 30 * 60_000;

/**
 * What counts as a change for the polling window: the entitlement status
 * and each conduit's ID, status and host status (not opaque timestamps).
 */
export function cloudSetupSnapshotSignature(
    snapshot: ConduitsSnapshot | null,
): string | null {
    if (!snapshot) return null;
    return JSON.stringify([
        snapshot.entitlement.status,
        snapshot.conduits.map((conduit) => [
            conduit.conduit_id,
            conduit.status,
            conduit.host_state?.status ?? null,
        ]),
    ]);
}

/**
 * Bounded polling window while the account waits for its Cloud station:
 * returns whether the conduits query may poll at the
 * provisioning interval (`cloudSetupPolling`). Polls only while the app is
 * foregrounded; stops after `CLOUD_SETUP_POLL_WINDOW_MS` without a change
 * in the snapshot; any change or a return to the foreground opens a new
 * window. Outside the waiting phase it is inert (HCB's hint applies).
 * The query owner stays `useHostedConduitsQuery`; this only decides.
 */
export function useCloudSetupPollingWindow({
    snapshot,
    appIsActive,
    windowMs = CLOUD_SETUP_POLL_WINDOW_MS,
}: {
    readonly snapshot: ConduitsSnapshot | null;
    readonly appIsActive: boolean;
    readonly windowMs?: number;
}): boolean {
    const awaiting = snapshot != null && isAwaitingCloudStation(snapshot);
    const signature = cloudSetupSnapshotSignature(snapshot);
    const [expired, setExpired] = React.useState(false);
    // Only a real change re-renders the provider (no setState per poll).
    const expiredRef = React.useRef(false);
    React.useEffect(() => {
        const update = (value: boolean) => {
            if (expiredRef.current === value) return;
            expiredRef.current = value;
            setExpired(value);
        };
        update(false);
        if (!awaiting || !appIsActive) return;
        const timer = setTimeout(() => update(true), windowMs);
        return () => clearTimeout(timer);
    }, [appIsActive, awaiting, signature, windowMs]);
    return appIsActive && !expired;
}
