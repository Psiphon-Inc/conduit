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
 */
import { QueryClient } from "@tanstack/react-query";
import * as SecureStore from "expo-secure-store";

import {
    limitStationNameDraft,
    loadCachedAlias,
    persistConduitAlias,
    resolveStationNameEdit,
} from "@/src/common/conduitAlias";
import {
    QUERYKEY_CONDUIT_NAME,
    SECURESTORE_CONDUIT_NAME_KEY,
} from "@/src/constants";

describe("loadCachedAlias", () => {
    beforeEach(() => {
        (
            SecureStore as typeof SecureStore & { __resetStore: () => void }
        ).__resetStore();
    });

    it("migrates a stored alias by removing disallowed characters", async () => {
        await SecureStore.setItemAsync(
            SECURESTORE_CONDUIT_NAME_KEY,
            "Legacy Alias!!!",
        );

        await expect(loadCachedAlias()).resolves.toBe("Legacy Alias");
        await expect(
            SecureStore.getItemAsync(SECURESTORE_CONDUIT_NAME_KEY),
        ).resolves.toBe("Legacy Alias");
    });

    it("clears a stored alias when it cannot be repaired into a valid nickname", async () => {
        await SecureStore.setItemAsync(SECURESTORE_CONDUIT_NAME_KEY, "@$");

        await expect(loadCachedAlias()).resolves.toBe("");
        await expect(
            SecureStore.getItemAsync(SECURESTORE_CONDUIT_NAME_KEY),
        ).resolves.toBeNull();
    });
});

describe("Station name edits", () => {
    it("limits the live draft to 32 runes, including non-ASCII names", () => {
        const nonLatin = "ラジオ局 ".repeat(8);
        expect(Array.from(limitStationNameDraft(nonLatin))).toHaveLength(32);
        expect(limitStationNameDraft("a".repeat(40))).toBe("a".repeat(32));
        // In-progress normalization keeps the trailing space while typing.
        expect(limitStationNameDraft("Home\u00a0 base ")).toBe("Home base ");
        expect(limitStationNameDraft("😀".repeat(40))).toBe("😀".repeat(32));
    });

    it.each([
        [
            "  Kitchen   radio ",
            "",
            false,
            { kind: "save", name: "Kitchen radio" },
        ],
        ["台所のラジオ", "", false, { kind: "save", name: "台所のラジオ" }],
        ["Kitchen radio ", "Kitchen radio", false, { kind: "unchanged" }],
        ["", "Kitchen radio", false, { kind: "save", name: "" }],
        ["   ", "Kitchen radio", false, { kind: "save", name: "" }],
        ["", "", false, { kind: "unchanged" }],
        ["", "Kitchen radio", true, { kind: "rejected", reason: "required" }],
        ["ab", "Kitchen radio", false, { kind: "rejected", reason: "invalid" }],
        ["admin", "", false, { kind: "rejected", reason: "invalid" }],
        ["Radio 😀", "", true, { kind: "rejected", reason: "invalid" }],
    ] as const)(
        "draft %j over stored %j (signed in %s)",
        (draft, stored, authenticated, expected) => {
            expect(
                resolveStationNameEdit({ draft, stored, authenticated }),
            ).toEqual(expected);
        },
    );
});

describe("persistConduitAlias", () => {
    const clients: QueryClient[] = [];
    // Infinite gcTime: no cache timers outlive the test.
    function newQueryClient() {
        const client = new QueryClient({
            defaultOptions: { queries: { gcTime: Infinity } },
        });
        clients.push(client);
        return client;
    }
    afterEach(() => clients.splice(0).forEach((client) => client.clear()));
    beforeEach(() => {
        (
            SecureStore as typeof SecureStore & { __resetStore: () => void }
        ).__resetStore();
    });

    it("writes the local alias under the shared key and publishes it at once", async () => {
        const queryClient = newQueryClient();
        queryClient.setQueryData([QUERYKEY_CONDUIT_NAME], "Old name");
        const saved = persistConduitAlias("New name", {
            queryClient,
            updateAccountAlias: null,
        });
        expect(queryClient.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe(
            "New name",
        );
        await expect(saved).resolves.toBe("New name");
        await expect(
            SecureStore.getItemAsync(SECURESTORE_CONDUIT_NAME_KEY),
        ).resolves.toBe("New name");
        await expect(loadCachedAlias()).resolves.toBe("New name");
    });

    it("uses the hosted owner when signed in and serializes writes in order", async () => {
        const queryClient = newQueryClient();
        const order: string[] = [];
        let releaseFirst: () => void = () => {};
        const firstGate = new Promise<void>((resolve) => {
            releaseFirst = resolve;
        });
        const updateAccountAlias = async (alias: string) => {
            order.push(`start:${alias}`);
            if (alias === "First") await firstGate;
            order.push(`end:${alias}`);
            return { alias };
        };
        const first = persistConduitAlias("First", {
            queryClient,
            updateAccountAlias,
        });
        const second = persistConduitAlias("Second", {
            queryClient,
            updateAccountAlias,
        });
        await Promise.resolve();
        releaseFirst();
        await Promise.all([first, second]);
        expect(order).toEqual([
            "start:First",
            "end:First",
            "start:Second",
            "end:Second",
        ]);
        expect(queryClient.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe(
            "Second",
        );
        await expect(
            SecureStore.getItemAsync(SECURESTORE_CONDUIT_NAME_KEY),
        ).resolves.toBeNull();
    });

    it("rolls the shown name back when the write fails", async () => {
        const queryClient = newQueryClient();
        queryClient.setQueryData([QUERYKEY_CONDUIT_NAME], "Old name");
        await expect(
            persistConduitAlias("New name", {
                queryClient,
                updateAccountAlias: async () => {
                    throw new Error("offline");
                },
            }),
        ).rejects.toThrow("offline");
        expect(queryClient.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe(
            "Old name",
        );
        // A later write still runs after the failed one.
        await expect(
            persistConduitAlias("Retry name", {
                queryClient,
                updateAccountAlias: null,
            }),
        ).resolves.toBe("Retry name");
    });
});
