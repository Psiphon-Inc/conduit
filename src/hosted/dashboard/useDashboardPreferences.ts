import AsyncStorage from "@react-native-async-storage/async-storage";
import React from "react";

import { timedLog } from "@/src/common/utils";
import {
    ASYNCSTORAGE_DASHBOARD_RECENT_WINDOW_KEY,
    ASYNCSTORAGE_DASHBOARD_STATION_MODE_KEY,
    ASYNCSTORAGE_DASHBOARD_STATUS_MODE_KEY,
} from "@/src/constants";
import {
    type DashboardMetric,
    type DashboardWindow,
    resolveStoredDashboardWindow,
} from "@/src/hosted/dashboard/dashboardChart";
import {
    type DashboardStation,
    defaultDashboardStation,
    parseStoredDashboardStation,
} from "@/src/hosted/dashboard/dashboardViewState";

/**
 * A failed write keeps the in-memory selection for this visit; the next
 * launch falls back to whatever was stored before.
 */
function persistPreference(key: string, value: string): void {
    AsyncStorage.setItem(key, value).catch((error: unknown) => {
        timedLog(
            `Dashboard preference ${key} not saved: ${error instanceof Error ? error.message : String(error)}`,
        );
    });
}

export interface DashboardPreferences {
    readonly station: DashboardStation;
    readonly window: DashboardWindow;
    readonly metric: DashboardMetric;
}

/**
 * Loads the stored station/window/metric and remembers explicit choices.
 * Window: the stored choice (a stored `5m` restores Live); with none, or an
 * invalid value, Live (`DEFAULT_DASHBOARD_WINDOW`).
 *
 * `requestedStation` (a link such as Settings › Conduit Cloud) selects that
 * station as an explicit choice: it wins over the stored one from the first
 * loaded frame, and is remembered.
 */
export function useDashboardPreferences(
    thisDeviceSupported: boolean,
    requestedStation: DashboardStation | null = null,
) {
    const [preferences, setPreferences] =
        React.useState<DashboardPreferences | null>(null);
    const requested = React.useRef(requestedStation);
    requested.current = requestedStation;
    React.useEffect(() => {
        let cancelled = false;
        const read = (key: string) =>
            AsyncStorage.getItem(key).catch(() => null);
        void Promise.all([
            read(ASYNCSTORAGE_DASHBOARD_STATION_MODE_KEY),
            read(ASYNCSTORAGE_DASHBOARD_RECENT_WINDOW_KEY),
            read(ASYNCSTORAGE_DASHBOARD_STATUS_MODE_KEY),
        ]).then(([station, window, metric]) => {
            if (cancelled) return;
            setPreferences({
                station:
                    requested.current ??
                    parseStoredDashboardStation(station) ??
                    defaultDashboardStation(thisDeviceSupported),
                window: resolveStoredDashboardWindow(window),
                metric: metric === "connected" ? "connected" : "data",
            });
        });
        return () => {
            cancelled = true;
        };
    }, [thisDeviceSupported]);
    const update = React.useCallback((next: Partial<DashboardPreferences>) => {
        setPreferences((current) =>
            current ? { ...current, ...next } : current,
        );
        if (next.station) {
            persistPreference(
                ASYNCSTORAGE_DASHBOARD_STATION_MODE_KEY,
                next.station,
            );
        }
        if (next.window) {
            persistPreference(
                ASYNCSTORAGE_DASHBOARD_RECENT_WINDOW_KEY,
                next.window,
            );
        }
        if (next.metric) {
            // Stored IDs predate 2.6: "bytes" is the Data chart.
            persistPreference(
                ASYNCSTORAGE_DASHBOARD_STATUS_MODE_KEY,
                next.metric === "data" ? "bytes" : "connected",
            );
        }
    }, []);
    React.useEffect(() => {
        if (requestedStation) update({ station: requestedStation });
    }, [requestedStation, update]);
    return { preferences, update };
}
