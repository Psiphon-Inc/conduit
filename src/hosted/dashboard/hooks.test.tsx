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
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { act, create } from "react-test-renderer";

import { useAppIsActive } from "@/src/hooks";
import { createHostedApiClient } from "@/src/hosted/apiClient";
import { useHostedDashboardStatsQueries } from "@/src/hosted/dashboard/hooks";
import { createHostedSessionClient } from "@/src/hosted/sessionClient";
import {
    useHostedStatsLiveQueries,
    useHostedStatsLiveQuery,
    useHostedStatsRecentQuery,
    useHostedStatsSessionQuery,
} from "@/src/hosted/statsQueries";

jest.mock("@/src/hooks", () => ({
    useAppIsActive: jest.fn(),
}));
jest.mock("@/src/hosted/apiClient", () => ({
    createHostedApiClient: jest.fn(),
}));
jest.mock("@/src/hosted/config", () => ({
    readHostedRuntimeConfig: jest.fn(() => ({
        baseUrl: "https://hosted.example.test",
    })),
}));
jest.mock("@/src/hosted/sessionClient", () => ({
    createHostedSessionClient: jest.fn(),
}));
jest.mock("@/src/hosted/statsQueries", () => ({
    useHostedStatsLiveQueries: jest.fn(),
    useHostedStatsLiveQuery: jest.fn(),
    useHostedStatsRecentQuery: jest.fn(),
    useHostedStatsSessionQuery: jest.fn(),
}));

let queryClient: QueryClient;

/** The per-ID live queries need a query client; the owner hooks are mocked. */
function withClient(element: React.ReactElement) {
    return (
        <QueryClientProvider client={queryClient}>
            {element}
        </QueryClientProvider>
    );
}

describe("useHostedDashboardStatsQueries", () => {
    afterEach(() => queryClient.clear());
    beforeEach(() => {
        queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        });
        jest.clearAllMocks();
        (useAppIsActive as jest.Mock).mockReturnValue(true);
        (createHostedApiClient as jest.Mock).mockReturnValue({
            type: "hosted-client",
        });
        (createHostedSessionClient as jest.Mock).mockReturnValue({
            type: "session-client",
        });
        (useHostedStatsSessionQuery as jest.Mock).mockReturnValue({
            data: { statsToken: "stats-token", proxyId: "proxy-1" },
        });
        (useHostedStatsRecentQuery as jest.Mock).mockReturnValue({});
        (useHostedStatsLiveQuery as jest.Mock).mockReturnValue({});
        (useHostedStatsLiveQueries as jest.Mock).mockReturnValue({
            byProxyId: new Map(),
            refetch: jest.fn(async () => {}),
        });
    });

    it.each([
        ["5m", 10_000],
        ["48h", 60_000],
        ["7d", 60_000],
        ["30d", 60_000],
    ] as const)(
        "composes session, %s recent (polled every %i ms) and live queries with focus polling",
        (window, recentPollMs) => {
            let result: ReturnType<
                typeof useHostedDashboardStatsQueries
            > | null = null;
            function Probe() {
                result = useHostedDashboardStatsQueries({
                    enabled: true,
                    isFocused: true,
                    polling: true,
                    window,
                });
                return null;
            }

            let renderer: ReturnType<typeof create>;
            act(() => {
                renderer = create(withClient(<Probe />));
            });

            const deps = expect.objectContaining({
                baseUrl: "https://hosted.example.test",
                hostedClient: { type: "hosted-client" },
                sessionClient: { type: "session-client" },
            });
            const session = { statsToken: "stats-token", proxyId: "proxy-1" };
            expect(useHostedStatsSessionQuery).toHaveBeenCalledWith(deps, true);
            // The chart's recent series, then the regional (Live → 48h)
            // series, which only runs for Live.
            expect(useHostedStatsRecentQuery).toHaveBeenCalledTimes(2);
            expect(useHostedStatsRecentQuery).toHaveBeenNthCalledWith(
                1,
                deps,
                session,
                window,
                true,
                recentPollMs,
            );
            const live = window === "5m";
            expect(useHostedStatsRecentQuery).toHaveBeenNthCalledWith(
                2,
                deps,
                session,
                "48h",
                live,
                live ? 60_000 : false,
            );
            expect(useHostedStatsLiveQuery).toHaveBeenCalledWith(
                deps,
                session,
                true,
                10_000,
            );
            expect(result).toMatchObject({
                statsEnabled: true,
                shouldPoll: true,
            });

            act(() => renderer!.unmount());
        },
    );

    it.each([
        ["5m", "48h"],
        ["48h", "48h"],
        ["7d", "7d"],
        ["30d", "30d"],
    ] as const)(
        "regional breakdown for %s comes from the %s recent response",
        (window, regionalWindow) => {
            const recent = (w: string) => ({ data: { window: w } });
            (useHostedStatsRecentQuery as jest.Mock).mockImplementation(
                (_deps, _session, w: string) => recent(w),
            );
            let result: ReturnType<
                typeof useHostedDashboardStatsQueries
            > | null = null;
            function Probe(props: { polling: boolean }) {
                result = useHostedDashboardStatsQueries({
                    enabled: true,
                    isFocused: true,
                    polling: props.polling,
                    window,
                });
                return null;
            }
            let renderer: ReturnType<typeof create>;
            act(() => {
                renderer = create(withClient(<Probe polling />));
            });
            expect(result!.regionalRecent).toEqual({ window: regionalWindow });
            // This Device selected: no Live regional query result is used.
            act(() => renderer!.update(withClient(<Probe polling={false} />)));
            if (window === "5m") {
                expect(result!.regionalRecent).toBeNull();
                expect(useHostedStatsRecentQuery).toHaveBeenLastCalledWith(
                    expect.any(Object),
                    expect.any(Object),
                    "48h",
                    false,
                    false,
                );
            }
            act(() => renderer!.unmount());
        },
    );

    it("a delayed window switch never shows the previous window's regions as the new one", () => {
        const response = (window: string) => ({ window, series: [] });
        // 48h fetched; then 7d is selected and its request is in flight:
        // react-query keeps the 48h response as a placeholder.
        let recent: Record<string, unknown> = {
            data: response("48h"),
            isPlaceholderData: false,
            isFetching: false,
        };
        (useHostedStatsRecentQuery as jest.Mock).mockImplementation(
            () => recent,
        );
        let result: ReturnType<typeof useHostedDashboardStatsQueries> | null =
            null;
        function Probe(props: { window: "48h" | "7d" }) {
            result = useHostedDashboardStatsQueries({
                enabled: true,
                isFocused: true,
                polling: true,
                window: props.window,
            });
            return null;
        }
        let renderer: ReturnType<typeof create>;
        act(() => {
            renderer = create(withClient(<Probe window="48h" />));
        });
        expect(result!.regionalRecent).toEqual(response("48h"));
        expect(result!.regionalPending).toBe(false);

        recent = {
            data: response("48h"),
            isPlaceholderData: true,
            isFetching: true,
        };
        act(() => renderer!.update(withClient(<Probe window="7d" />)));
        expect(result!.regionalRecent).toBeNull();
        expect(result!.regionalPending).toBe(true);

        // The 7d response arrives.
        recent = {
            data: response("7d"),
            isPlaceholderData: false,
            isFetching: false,
        };
        act(() => renderer!.update(withClient(<Probe window="7d" />)));
        expect(result!.regionalRecent).toEqual(response("7d"));
        expect(result!.regionalPending).toBe(false);

        // A failed 7d request: no breakdown, and nothing pending.
        recent = {
            data: response("48h"),
            isPlaceholderData: true,
            isFetching: false,
            isError: true,
        };
        act(() => renderer!.update(withClient(<Probe window="7d" />)));
        expect(result!.regionalRecent).toBeNull();
        expect(result!.regionalPending).toBe(false);
        act(() => renderer!.unmount());
    });

    it.each(["30d", "5m"] as const)(
        "does not poll %s while This Device is the selected station",
        (window) => {
            function Probe() {
                useHostedDashboardStatsQueries({
                    enabled: true,
                    isFocused: true,
                    polling: false,
                    window,
                });
                return null;
            }
            let renderer: ReturnType<typeof create>;
            act(() => {
                renderer = create(withClient(<Probe />));
            });
            expect(useHostedStatsRecentQuery).toHaveBeenCalledWith(
                expect.any(Object),
                expect.any(Object),
                window,
                true,
                false,
            );
            expect(useHostedStatsLiveQuery).toHaveBeenCalledWith(
                expect.any(Object),
                expect.any(Object),
                true,
                false,
            );
            act(() => renderer!.unmount());
        },
    );

    it("disables every polling interval while the app is inactive", () => {
        (useAppIsActive as jest.Mock).mockReturnValue(false);
        function Probe() {
            useHostedDashboardStatsQueries({
                enabled: true,
                isFocused: true,
                polling: true,
                window: "7d",
            });
            return null;
        }

        let renderer: ReturnType<typeof create>;
        act(() => {
            renderer = create(withClient(<Probe />));
        });

        expect(useHostedStatsRecentQuery).toHaveBeenCalledWith(
            expect.any(Object),
            expect.any(Object),
            "7d",
            true,
            false,
        );
        expect(useHostedStatsLiveQuery).toHaveBeenCalledWith(
            expect.any(Object),
            expect.any(Object),
            true,
            false,
        );

        act(() => renderer!.unmount());
    });

    const liveData = (stationId: string, total: number) => ({
        generatedAt: "2026-10-28T12:00:00Z",
        stationId,
        announcing: 0,
        segments: {
            personal: { connectedUsers: 0 },
            public: { connectedUsers: total },
            total: { connectedUsers: total },
        },
    });

    it("reads live counts per Cloud Conduit ID: the selected target via the owner, others via the owner's per-ID queries", () => {
        const refetchSelected = jest.fn(async () => {});
        const refetchOthers = jest.fn(async () => {});
        (useHostedStatsLiveQuery as jest.Mock).mockReturnValue({
            data: liveData("proxy-1", 35),
            refetch: refetchSelected,
        });
        (useHostedStatsLiveQueries as jest.Mock).mockReturnValue({
            byProxyId: new Map([["proxy-2", liveData("proxy-2", 52)]]),
            refetch: refetchOthers,
        });
        let result: ReturnType<typeof useHostedDashboardStatsQueries> | null =
            null;
        function Probe() {
            result = useHostedDashboardStatsQueries({
                enabled: true,
                isFocused: true,
                polling: true,
                window: "48h",
                conduitProxyIds: ["proxy-1", "proxy-2", "proxy-3"],
            });
            return null;
        }
        let renderer: ReturnType<typeof create>;
        act(() => {
            renderer = create(withClient(<Probe />));
        });
        expect(useHostedStatsLiveQueries).toHaveBeenCalledWith(
            expect.objectContaining({ baseUrl: "https://hosted.example.test" }),
            { statsToken: "stats-token", proxyId: "proxy-1" },
            ["proxy-1", "proxy-2", "proxy-3"],
            true,
            10_000,
        );
        const byId = result!.liveByProxyId;
        expect([...byId.keys()].sort()).toEqual(["proxy-1", "proxy-2"]);
        expect(byId.get("proxy-1")?.segments.total.connectedUsers).toBe(35);
        expect(byId.get("proxy-2")?.segments.total.connectedUsers).toBe(52);
        // proxy-3 failed/unknown: no entry, its row reads “–”.
        expect(byId.has("proxy-3")).toBe(false);
        // The selected target's response is the account response.
        expect(result!.accountLive?.stationId).toBe("proxy-1");
        // Refresh on open refetches the selected and every other key.
        void result!.refetchLive();
        expect(refetchSelected).toHaveBeenCalledTimes(1);
        expect(refetchOthers).toHaveBeenCalledTimes(1);
        act(() => renderer!.unmount());
    });

    it("never shows another ID's numbers for the selected target", () => {
        (useHostedStatsLiveQuery as jest.Mock).mockReturnValue({
            data: liveData("proxy-9", 7),
            refetch: jest.fn(),
        });
        let result: ReturnType<typeof useHostedDashboardStatsQueries> | null =
            null;
        function Probe() {
            result = useHostedDashboardStatsQueries({
                enabled: true,
                isFocused: true,
                polling: true,
                window: "48h",
                conduitProxyIds: ["proxy-1"],
            });
            return null;
        }
        let renderer: ReturnType<typeof create>;
        act(() => {
            renderer = create(withClient(<Probe />));
        });
        expect(result!.liveByProxyId.size).toBe(0);
        expect(result!.accountLive).toBeNull();
        act(() => renderer!.unmount());
    });

    it("account attribution: no per-ID live queries, only the selected target's", () => {
        (useHostedStatsLiveQuery as jest.Mock).mockReturnValue({
            data: liveData("proxy-1", 52),
            refetch: jest.fn(),
        });
        (useHostedStatsLiveQueries as jest.Mock).mockReturnValue({
            byProxyId: new Map(),
            refetch: jest.fn(),
        });
        let result: ReturnType<typeof useHostedDashboardStatsQueries> | null =
            null;
        function Probe() {
            result = useHostedDashboardStatsQueries({
                enabled: true,
                isFocused: true,
                polling: true,
                window: "48h",
                conduitProxyIds: [],
            });
            return null;
        }
        let renderer: ReturnType<typeof create>;
        act(() => {
            renderer = create(withClient(<Probe />));
        });
        expect(useHostedStatsLiveQueries).toHaveBeenLastCalledWith(
            expect.any(Object),
            expect.any(Object),
            [],
            true,
            10_000,
        );
        expect(result!.accountLive?.segments.public.connectedUsers).toBe(52);
        act(() => renderer!.unmount());
    });
});
