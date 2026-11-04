/*
 * Copyright (c) 2024, Psiphon Inc.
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
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

import {
    HOME_TOUR_COMPLETION_KEY,
    ONBOARDING_STATE_KEY,
    acceptPrivacy,
    claimHomeTourAutoStart,
    markHomeTourComplete,
    resetOnboardingSessionForTests,
    seedEarlierInstallForE2E,
} from "@/src/components/onboarding/onboardingState";
import {
    ASYNCSTORAGE_HAS_ONBOARDED_KEY,
    ASYNCSTORAGE_INPROXY_LIMIT_BYTES_PER_SECOND_KEY,
    ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY,
    ASYNCSTORAGE_INPROXY_MAX_PERSONAL_CLIENTS_KEY,
    ASYNCSTORAGE_STORAGE_VERSION_KEY,
    CURRENT_STORAGE_VERSION,
    DEFAULT_INPROXY_MAX_CLIENTS,
    DEFAULT_INPROXY_MAX_PERSONAL_CLIENTS,
    V1_DEFAULT_INPROXY_MAX_CLIENTS,
} from "@/src/constants";
import {
    applyMigrations,
    version0To1,
    version1To2,
    version2To3,
    version3To4,
} from "@/src/migrations";

describe("migrations", () => {
    it("0->1", async () => {
        // Applying the 0->1 migration in a fresh install is OK.
        await version0To1();

        expect(AsyncStorage.getItem).toHaveBeenCalledWith(
            ASYNCSTORAGE_INPROXY_LIMIT_BYTES_PER_SECOND_KEY,
        );
        expect(AsyncStorage.setItem).toHaveBeenCalledTimes(0);

        // Applying when bibytes are stored correctly updated to sibytes
        const bibytes = 20 * 1024 * 1024;
        const sibytes = 20 * 1000 * 1000;
        AsyncStorage.setItem(
            ASYNCSTORAGE_INPROXY_LIMIT_BYTES_PER_SECOND_KEY,
            bibytes.toString(),
        );

        await version0To1();

        expect(AsyncStorage.getItem).toHaveBeenCalledWith(
            ASYNCSTORAGE_INPROXY_LIMIT_BYTES_PER_SECOND_KEY,
        );
        expect(AsyncStorage.setItem).toHaveBeenCalledWith(
            ASYNCSTORAGE_INPROXY_LIMIT_BYTES_PER_SECOND_KEY,
            sibytes.toString(),
        );
    });
    it("1->2", async () => {
        // Apply 1->2 migration, updates max clients
        await AsyncStorage.setItem(
            ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY,
            V1_DEFAULT_INPROXY_MAX_CLIENTS.toString(),
        );
        await version1To2();
        expect(AsyncStorage.setItem).toHaveBeenCalledWith(
            ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY,
            DEFAULT_INPROXY_MAX_CLIENTS.toString(),
        );
    });
    it("1->2 custom max clients", async () => {
        // Apply 1->2 migration, does not update max clients
        await AsyncStorage.setItem(ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY, "3");
        // clear our call to setItem
        (AsyncStorage.setItem as jest.Mock).mockClear();

        await version1To2();
        expect(AsyncStorage.setItem).toHaveBeenCalledTimes(0);
    });
    it("2->3", async () => {
        await version2To3();

        expect(AsyncStorage.setItem).toHaveBeenCalledWith(
            ASYNCSTORAGE_INPROXY_MAX_PERSONAL_CLIENTS_KEY,
            DEFAULT_INPROXY_MAX_PERSONAL_CLIENTS.toString(),
        );
    });
    it("2->3 existing personal max clients", async () => {
        await AsyncStorage.setItem(
            ASYNCSTORAGE_INPROXY_MAX_PERSONAL_CLIENTS_KEY,
            "7",
        );
        (AsyncStorage.setItem as jest.Mock).mockClear();

        await version2To3();

        expect(AsyncStorage.setItem).toHaveBeenCalledTimes(0);
    });
    describe("3->4: installs onboarded by an earlier version get the Home tour once", () => {
        const platform = Platform.OS;
        beforeEach(async () => {
            await AsyncStorage.clear();
            resetOnboardingSessionForTests();
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: "android",
            });
        });
        afterEach(() => {
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: platform,
            });
        });

        it("an earlier install (hasOnboarded, storage version 3) gets a record and the tour", async () => {
            await AsyncStorage.setItem(ASYNCSTORAGE_STORAGE_VERSION_KEY, "3");
            await AsyncStorage.setItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY, "true");

            expect(await applyMigrations()).toBe(4);

            const record = JSON.parse(
                (await AsyncStorage.getItem(ONBOARDING_STATE_KEY)) ?? "null",
            );
            expect(record).toEqual({
                earlierInstallMigratedAt: expect.any(String),
                tourAutoStarts: 0,
            });
            expect(await claimHomeTourAutoStart()).toBe(true);
        });

        it("a fresh install runs it before onboarding and gets no record", async () => {
            expect(await applyMigrations()).toBe(4);
            expect(await AsyncStorage.getItem(ONBOARDING_STATE_KEY)).toBe(null);
        });

        it("an install onboarded by this version keeps its record", async () => {
            const record = JSON.stringify({
                privacyAcceptedAt: "2026-10-28T10:00:00.000Z",
                tourAutoStarts: 1,
            });
            await AsyncStorage.setItem(ASYNCSTORAGE_STORAGE_VERSION_KEY, "3");
            await AsyncStorage.setItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY, "true");
            await AsyncStorage.setItem(ONBOARDING_STATE_KEY, record);
            await AsyncStorage.setItem(HOME_TOUR_COMPLETION_KEY, "complete");

            expect(await applyMigrations()).toBe(4);

            expect(await AsyncStorage.getItem(ONBOARDING_STATE_KEY)).toBe(
                record,
            );
            expect(await claimHomeTourAutoStart()).toBe(false);
        });

        it("runs only at the version boundary, not on later launches", async () => {
            await AsyncStorage.setItem(ASYNCSTORAGE_STORAGE_VERSION_KEY, "4");
            await AsyncStorage.setItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY, "true");

            expect(await applyMigrations()).toBe(4);

            expect(await AsyncStorage.getItem(ONBOARDING_STATE_KEY)).toBe(null);
        });

        it("the E2E seed of an earlier install takes this path on the next startup", async () => {
            // A finished first launch of this version, then the seed.
            expect(await applyMigrations()).toBe(4);
            await acceptPrivacy();
            await markHomeTourComplete();
            await seedEarlierInstallForE2E();
            expect(await AsyncStorage.getItem(ONBOARDING_STATE_KEY)).toBe(null);
            expect(await AsyncStorage.getItem(HOME_TOUR_COMPLETION_KEY)).toBe(
                null,
            );

            expect(await applyMigrations()).toBe(4);
            expect(await claimHomeTourAutoStart()).toBe(true);
        });

        it("a storage failure never stops startup; it only means no tour", async () => {
            await AsyncStorage.setItem(ASYNCSTORAGE_STORAGE_VERSION_KEY, "3");
            await AsyncStorage.setItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY, "true");
            jest.mocked(AsyncStorage.setItem).mockImplementationOnce(
                async () => {
                    throw new Error("disk full");
                },
            );

            // The record write fails; startup still reaches version 4.
            expect(await applyMigrations()).toBe(4);
            expect(await AsyncStorage.getItem(ONBOARDING_STATE_KEY)).toBe(null);
            // Not retried on the next launch: no tour, and never a loop.
            expect(await applyMigrations()).toBe(4);
            expect(await AsyncStorage.getItem(ONBOARDING_STATE_KEY)).toBe(null);
            expect(await claimHomeTourAutoStart()).toBe(false);

            jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(
                new Error("unavailable"),
            );
            await expect(version3To4()).resolves.toBeUndefined();
        });
    });

    it("applyMigrations", async () => {
        // Verify that the storageVersion is set to n after applying migrations
        const result = await applyMigrations();
        expect(result).toBe(CURRENT_STORAGE_VERSION);

        expect(
            AsyncStorage.setItem(
                ASYNCSTORAGE_STORAGE_VERSION_KEY,
                CURRENT_STORAGE_VERSION.toString(),
            ),
        );
    });
});
