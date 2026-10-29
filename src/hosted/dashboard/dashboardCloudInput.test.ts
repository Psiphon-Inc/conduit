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
import {
    buildDashboardBuckets,
    createLocalCalendar,
} from "@/src/hosted/dashboard/dashboardChart";
import {
    type DashboardCloudFacts,
    resolveCloudInput,
} from "@/src/hosted/dashboard/dashboardCloudInput";
import { toDashboardRecentData } from "@/src/hosted/dashboard/transforms";

const NOW = Date.parse("2026-10-26T13:28:00Z");
const BUCKETS = buildDashboardBuckets("7d", NOW, createLocalCalendar("UTC"));

function recent(window: "48h" | "7d") {
    return toDashboardRecentData({
        window,
        bucket_seconds: window === "7d" ? 21_600 : 3_600,
        generated_at: "2026-10-26T13:20:00Z",
        proxy_id: "cloud",
        series: [
            {
                ts: "2026-10-26T12:00:00Z",
                personal_active_users: 2,
                public_active_users: 3,
                personal_connecting_users: 0,
                public_connecting_users: 0,
                personal_bytes_transferred: 100,
                public_bytes_transferred: 200,
                bytes_up: 150,
                bytes_down: 150,
            },
        ],
    });
}

const OWNED: DashboardCloudFacts = {
    initialSessionResolved: true,
    cloudOwned: true,
    hasHostedSession: true,
    provisioning: false,
    rememberedSignIn: true,
    running: true,
    statsEnabled: true,
    session: { isSuccess: true, data: { statsToken: "t" }, error: null },
    recent: {
        data: recent("7d"),
        isPlaceholderData: false,
        isError: false,
        isFetching: false,
        error: null,
        dataUpdatedAt: NOW - 1_000,
    },
    window: "7d",
    buckets: BUCKETS,
};

const error = new Error("offline");

test.each<[string, Partial<DashboardCloudFacts>, unknown]>([
    [
        "session not resolved yet",
        { initialSessionResolved: false },
        { kind: "resolving" },
    ],
    [
        "signed out after a previous sign-in",
        { cloudOwned: false, hasHostedSession: false },
        { kind: "signed-out" },
    ],
    [
        "signed in without a station",
        { cloudOwned: false, rememberedSignIn: false },
        { kind: "none" },
    ],
    [
        "station provisioning (no stats to request: never a skeleton)",
        { cloudOwned: false, provisioning: true, statsEnabled: false },
        { kind: "owned", running: false, stats: { kind: "provisioning" } },
    ],
    [
        "stats backend not configured",
        { statsEnabled: false },
        { kind: "owned", running: true, stats: { kind: "no-targets" } },
    ],
    [
        "session has no readable targets",
        { session: { isSuccess: true, data: null, error: null } },
        { kind: "owned", running: true, stats: { kind: "no-targets" } },
    ],
    [
        "placeholder from the previous window",
        {
            recent: {
                ...OWNED.recent,
                data: recent("48h"),
                isPlaceholderData: true,
            },
        },
        { kind: "owned", running: true, stats: { kind: "loading" } },
    ],
    [
        "Live selected while the previous 48h response is kept",
        {
            window: "5m",
            recent: {
                ...OWNED.recent,
                data: recent("48h"),
                isPlaceholderData: true,
            },
        },
        { kind: "owned", running: true, stats: { kind: "loading" } },
    ],
    [
        "first load failed",
        {
            recent: { ...OWNED.recent, data: undefined, isError: true, error },
        },
        {
            kind: "owned",
            running: true,
            stats: { kind: "error", series: null, generatedAtMs: null },
        },
    ],
    [
        "session failed",
        {
            session: { isSuccess: false, data: undefined, error },
            recent: { ...OWNED.recent, data: undefined },
        },
        {
            kind: "owned",
            running: true,
            stats: { kind: "error", series: null, generatedAtMs: null },
        },
    ],
])("%s", (_name, overrides, expected) => {
    expect(resolveCloudInput({ ...OWNED, ...overrides })).toEqual(expected);
});

test("ready data carries server and receipt times; a failed refresh keeps it as an error", () => {
    const ready = resolveCloudInput(OWNED);
    expect(ready).toMatchObject({
        kind: "owned",
        stats: {
            kind: "ready",
            generatedAtMs: Date.parse("2026-10-26T13:20:00Z"),
            receivedAtMs: NOW - 1_000,
            fetching: false,
        },
    });
    const failedRefresh = resolveCloudInput({
        ...OWNED,
        recent: { ...OWNED.recent, isError: true, error },
    });
    expect(failedRefresh).toMatchObject({
        kind: "owned",
        stats: {
            kind: "error",
            generatedAtMs: Date.parse("2026-10-26T13:20:00Z"),
        },
    });
    if (
        failedRefresh.kind !== "owned" ||
        failedRefresh.stats.kind !== "error"
    ) {
        throw new Error("unexpected state");
    }
    expect(failedRefresh.stats.series?.totalBytes).toBe(300);
});

test("the same response and grid keep the same series object", () => {
    const first = resolveCloudInput(OWNED);
    const again = resolveCloudInput({
        ...OWNED,
        recent: { ...OWNED.recent, isFetching: true },
    });
    if (
        first.kind !== "owned" ||
        again.kind !== "owned" ||
        first.stats.kind !== "ready" ||
        again.stats.kind !== "ready"
    ) {
        throw new Error("unexpected state");
    }
    expect(again.stats.series).toBe(first.stats.series);
});
