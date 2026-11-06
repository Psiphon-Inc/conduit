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

import type { RecentWindow } from "@/src/hosted/contracts";
import type { DashboardStation } from "@/src/hosted/dashboard/dashboardViewState";
import type { RegionalImpactRow } from "@/src/hosted/dashboard/regional";

/** What the “Who are you helping?” map shows (`null`: no map). */
export interface DashboardRegionalState {
    readonly rows: readonly RegionalImpactRow[];
    /** The window `rows` cover (never another window's label). */
    readonly window: RecentWindow;
    /**
     * `rows` are the station's previous window, kept (dimmed, not
     * openable) while the selected window's breakdown loads.
     */
    readonly pending: boolean;
}

/**
 * The map's state for the selected station and window:
 *
 * - With rows for the selected window (`rows` not `null`): those rows.
 * - While they load (`pending`): the station's last shown rows, still
 *   labelled with their own window and marked pending, so the card stays
 *   in place instead of disappearing and coming back (the chart keeps its
 *   previous window the same way). Never another station's rows.
 * - Otherwise (failed, no Cloud, gate closed): no map.
 */
export function useDashboardRegional(input: {
    readonly station: DashboardStation;
    readonly window: RecentWindow;
    readonly rows: readonly RegionalImpactRow[] | null;
    readonly pending: boolean;
}): DashboardRegionalState | null {
    const last = React.useRef<{
        readonly station: DashboardStation;
        readonly state: DashboardRegionalState;
    } | null>(null);
    const { station, window, rows, pending } = input;
    return React.useMemo(() => {
        if (rows !== null) {
            const state = { rows, window, pending: false };
            last.current = { station, state };
            return state;
        }
        const kept = last.current;
        if (pending && kept && kept.station === station) {
            return { ...kept.state, pending: true };
        }
        return null;
    }, [pending, rows, station, window]);
}
