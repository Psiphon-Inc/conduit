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

function liveResponse(proxyId: string, personal: number, publicUsers: number) {
    const segment = (users: number) => ({
        connected_users: users,
        connecting_users: 0,
        bytes_up_total: 0,
        bytes_down_total: 0,
    });
    return {
        generated_at: "2026-10-28T12:00:00Z",
        proxy_id: proxyId,
        announcing: 0,
        segments: {
            personal: segment(personal),
            public: segment(publicUsers),
            total: segment(personal + publicUsers),
        },
        personal_region_activity: [],
        public_region_activity: [],
    };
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
            expect(useHostedStatsRecentQuery).toHaveBeenCalledTimes(1);
            expect(useHostedStatsRecentQuery).toHaveBeenCalledWith(
                deps,
                session,
                window,
                true,
                recentPollMs,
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

    it("reads live counts per Cloud Conduit ID: the selected target via the owner, others directly", async () => {
        const getLive = jest.fn(async (_token: string, proxyId: string) =>
            liveResponse(proxyId, 0, 52),
        );
        (createHostedApiClient as jest.Mock).mockReturnValue({ getLive });
        (useHostedStatsLiveQuery as jest.Mock).mockReturnValue({
            data: {
                generatedAt: "2026-10-28T12:00:00Z",
                stationId: "proxy-1",
                announcing: 0,
                segments: {
                    personal: { connectedUsers: 35 },
                    public: { connectedUsers: 0 },
                    total: { connectedUsers: 35 },
                },
            },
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
                conduitProxyIds: ["proxy-1", "proxy-2", "proxy-2"],
            });
            return null;
        }
        let renderer: ReturnType<typeof create>;
        await act(async () => {
            renderer = create(withClient(<Probe />));
        });
        // React Query notifies observers on a timer; wait for the re-render.
        for (let tries = 0; tries < 50; tries++) {
            if (result!.liveByProxyId.has("proxy-2")) break;
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 10));
            });
        }
        // Only the non-selected ID is fetched here (once, de-duplicated).
        expect(getLive).toHaveBeenCalledTimes(1);
        expect(getLive).toHaveBeenCalledWith("stats-token", "proxy-2");
        const byId = result!.liveByProxyId;
        expect([...byId.keys()].sort()).toEqual(["proxy-1", "proxy-2"]);
        expect(byId.get("proxy-1")?.segments.total.connectedUsers).toBe(35);
        expect(byId.get("proxy-2")?.segments.public.connectedUsers).toBe(52);
        act(() => renderer!.unmount());
    });

    it("does not fetch per-ID live counts without a stats token", () => {
        const getLive = jest.fn();
        (createHostedApiClient as jest.Mock).mockReturnValue({ getLive });
        (useHostedStatsSessionQuery as jest.Mock).mockReturnValue({
            data: undefined,
        });
        function Probe() {
            useHostedDashboardStatsQueries({
                enabled: true,
                isFocused: true,
                polling: true,
                window: "48h",
                conduitProxyIds: ["proxy-1", "proxy-2"],
            });
            return null;
        }
        let renderer: ReturnType<typeof create>;
        act(() => {
            renderer = create(withClient(<Probe />));
        });
        expect(getLive).not.toHaveBeenCalled();
        act(() => renderer!.unmount());
    });
});
