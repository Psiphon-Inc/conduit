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
import type {
    DashboardBucketGrid,
    DashboardWindow,
} from "@/src/hosted/dashboard/dashboardChart";
import { hostedStationSeries } from "@/src/hosted/dashboard/dashboardSources";
import type {
    CloudInput,
    CloudStatsInput,
} from "@/src/hosted/dashboard/dashboardViewState";
import type { DashboardRecentData } from "@/src/hosted/dashboard/transforms";

/** Facts the Dashboard route reads from the hosted experience and queries. */
export interface DashboardCloudFacts {
    readonly initialSessionResolved: boolean;
    /** Authenticated, allowed entitlement and an active Cloud station. */
    readonly cloudOwned: boolean;
    readonly hasHostedSession: boolean;
    /** Allowed entitlement with the station still provisioning. */
    readonly provisioning: boolean;
    /** Signed out after a previous sign-in (ownership unknown). */
    readonly rememberedSignIn: boolean;
    /** At least one owned conduit reports `active`. */
    readonly running: boolean;
    /** Stats queries are enabled (owned Cloud and a configured backend). */
    readonly statsEnabled: boolean;
    readonly session: {
        readonly isSuccess: boolean;
        readonly data: unknown;
        readonly error: unknown;
    };
    readonly recent: {
        readonly data: DashboardRecentData | null | undefined;
        readonly isPlaceholderData: boolean;
        readonly isError: boolean;
        readonly isFetching: boolean;
        readonly error: unknown;
        /**
         * Receipt time of `data` on this device (TanStack `dataUpdatedAt`).
         * It is 0 before the first successful fetch, but it is only read
         * together with `data` for the selected window, which exists only
         * after a fetch resolved (placeholders from another window are
         * excluded), so the 0 case is unreachable here.
         */
        readonly dataUpdatedAt: number;
    };
    readonly window: DashboardWindow;
    readonly buckets: DashboardBucketGrid;
}

let lastSeries: {
    readonly recent: DashboardRecentData;
    readonly buckets: DashboardBucketGrid;
    readonly series: ReturnType<typeof hostedStationSeries>;
} | null = null;

/** Same recent response and grid → the same series object (stable identity). */
function seriesFor(
    recent: DashboardRecentData,
    buckets: DashboardBucketGrid,
): ReturnType<typeof hostedStationSeries> {
    if (lastSeries?.recent !== recent || lastSeries.buckets !== buckets) {
        lastSeries = {
            recent,
            buckets,
            series: hostedStationSeries(recent, buckets),
        };
    }
    return lastSeries.series;
}

/**
 * Cloud stats state for the selected window. A response kept from another
 * window (`keepPreviousData`) is never shown as this window: it reads as
 * loading. A failed refresh keeps the last real data, labelled as an error.
 */
export function resolveCloudStats(facts: DashboardCloudFacts): CloudStatsInput {
    if (!facts.statsEnabled) {
        return facts.provisioning
            ? { kind: "provisioning" }
            : { kind: "no-targets" };
    }
    if (facts.session.isSuccess && facts.session.data === null) {
        return { kind: "no-targets" };
    }
    const recent =
        facts.recent.data &&
        !facts.recent.isPlaceholderData &&
        facts.recent.data.window === facts.window
            ? facts.recent.data
            : null;
    if (recent) {
        const series = seriesFor(recent, facts.buckets);
        const generatedAtMs = Date.parse(recent.generatedAt);
        return facts.recent.isError
            ? { kind: "error", series, generatedAtMs }
            : {
                  kind: "ready",
                  series,
                  generatedAtMs,
                  receivedAtMs: facts.recent.dataUpdatedAt,
                  fetching: facts.recent.isFetching,
              };
    }
    if (facts.session.error || facts.recent.error) {
        return { kind: "error", series: null, generatedAtMs: null };
    }
    return { kind: "loading" };
}

/** Which Cloud state the Dashboard shows; never invents ownership. */
export function resolveCloudInput(facts: DashboardCloudFacts): CloudInput {
    if (!facts.initialSessionResolved) return { kind: "resolving" };
    if (facts.cloudOwned) {
        return {
            kind: "owned",
            running: facts.running,
            stats: resolveCloudStats(facts),
        };
    }
    if (facts.provisioning) {
        return {
            kind: "owned",
            running: false,
            stats: { kind: "provisioning" },
        };
    }
    if (!facts.hasHostedSession && facts.rememberedSignIn) {
        return { kind: "signed-out" };
    }
    return { kind: "none" };
}
