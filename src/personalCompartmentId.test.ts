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
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import {
    ASYNCSTORAGE_HAS_ONBOARDED_KEY,
    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
    SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
} from "@/src/constants";
import {
    SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY,
    linkPersonalPairingIdentity,
    loadAndroidPersonalCompartmentId,
    loadPersonalPairingIdentity,
    markPersonalPairingLinkUsed,
    parsePersonalCompartmentId,
    reconcileAndroidPersonalCompartmentId,
} from "@/src/personalCompartmentId";

describe("personalCompartmentId", () => {
    const originalPlatform = Platform.OS;

    beforeEach(() => {
        jest.clearAllMocks();
        // @ts-expect-error - Mock method for testing, see jestSetup.js
        SecureStore.__resetStore();
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "android",
        });
    });

    afterAll(() => {
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: originalPlatform,
        });
    });

    it("repairs a failed stale-write rollback before exposing persisted identity", async () => {
        const localId = "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g";
        const obsoleteId = "N8nN1DTLcuNj3DG39uUyIqBP+xKujq6IAklKO1f1Ftk";
        await SecureStore.setItemAsync(
            SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
            localId,
        );
        const write = jest
            .mocked(SecureStore.setItemAsync)
            .getMockImplementation();
        if (!write) throw new Error("Pairing test storage unavailable");
        let current = true;
        const store = jest
            .spyOn(SecureStore, "setItemAsync")
            .mockImplementationOnce(async (key, value, options) => {
                await write(key, value, options);
                current = false;
            })
            .mockRejectedValueOnce(
                new Error("Pairing test rollback unavailable"),
            );
        try {
            await expect(
                reconcileAndroidPersonalCompartmentId(
                    obsoleteId,
                    () => current,
                ),
            ).resolves.toBe("unavailable");
            // The next reader must retry compensation, not accept the obsolete write.
            await expect(loadAndroidPersonalCompartmentId()).resolves.toBe(
                localId,
            );
            await expect(
                SecureStore.getItemAsync(
                    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                ),
            ).resolves.toBe(localId);
        } finally {
            // setItemAsync is the shared jestSetup mock; mockRestore would erase it.
            store.mockImplementation(write);
        }
    });

    it("derives and stores a personal compartment id on fresh Android state", async () => {
        const personalCompartmentId = await loadAndroidPersonalCompartmentId();

        expect(personalCompartmentId).not.toBeNull();
        expect(parsePersonalCompartmentId(personalCompartmentId)).toBe(
            personalCompartmentId,
        );
        expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
            SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
            expect.any(String),
        );
        expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
            SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
            personalCompartmentId,
        );
    });

    describe("identity sync record", () => {
        // Redacted fixture IDs, not real pairing identities.
        const OLD = `${"O".repeat(42)}A`;
        const NEW = `${"N".repeat(42)}A`;
        const rawRecord = async () =>
            JSON.parse(
                (await SecureStore.getItemAsync(
                    SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY,
                )) ?? "null",
            );

        it("upgrade migration marks an existing stored local ID as used, under a new key only", async () => {
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                OLD,
            );
            await expect(loadPersonalPairingIdentity()).resolves.toEqual({
                link: null,
                usedId: OLD,
                pendingResetId: null,
            });
            expect(await rawRecord()).toEqual({
                version: 1,
                link: null,
                usedId: OLD,
                pendingResetId: null,
            });
            // The existing key keeps its plain format (downgrade-safe).
            await expect(
                SecureStore.getItemAsync(
                    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                ),
            ).resolves.toBe(OLD);
        });

        beforeEach(() => AsyncStorage.clear());

        it("an upgrade from before the stored ID (existing key pair, onboarded) counts the derived ID as used", async () => {
            // A previous release ran with the key pair and never stored the ID.
            const fresh = await loadAndroidPersonalCompartmentId();
            const keyPair = await SecureStore.getItemAsync(
                SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
            );
            // @ts-expect-error - Mock method for testing, see jestSetup.js
            SecureStore.__resetStore();
            await SecureStore.setItemAsync(
                SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
                keyPair!,
            );
            await AsyncStorage.setItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY, "true");
            const derived = await loadAndroidPersonalCompartmentId();
            expect(derived).toBe(fresh);
            await expect(loadPersonalPairingIdentity()).resolves.toEqual({
                link: null,
                usedId: derived,
                pendingResetId: null,
            });
        });

        it("a fresh install's derived ID is not used", async () => {
            const derived = await loadAndroidPersonalCompartmentId();
            expect(derived).not.toBeNull();
            await expect(loadPersonalPairingIdentity()).resolves.toEqual({
                link: null,
                usedId: null,
                pendingResetId: null,
            });
        });

        it("migrates from the ID stored before the first write, not the new one", async () => {
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                OLD,
            );
            await reconcileAndroidPersonalCompartmentId(NEW, () => true, {
                kind: "signed-out-reset",
            });
            await expect(loadPersonalPairingIdentity()).resolves.toEqual({
                link: null,
                usedId: OLD,
                pendingResetId: NEW,
            });
        });

        it("marks shared/applied IDs used; ignores invalid IDs and other platforms", async () => {
            await markPersonalPairingLinkUsed(NEW);
            expect((await loadPersonalPairingIdentity()).usedId).toBe(NEW);
            await markPersonalPairingLinkUsed("not-an-id");
            await markPersonalPairingLinkUsed(null);
            expect((await loadPersonalPairingIdentity()).usedId).toBe(NEW);
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: "ios",
            });
            await markPersonalPairingLinkUsed(OLD);
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: "android",
            });
            expect((await loadPersonalPairingIdentity()).usedId).toBe(NEW);
        });

        it("marking used never throws when storage fails", async () => {
            jest.spyOn(SecureStore, "getItemAsync").mockRejectedValueOnce(
                new Error("unavailable"),
            );
            await expect(markPersonalPairingLinkUsed(NEW)).resolves.toBe(
                undefined,
            );
        });

        it("links only the stored local ID; a concurrent write makes it stale", async () => {
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                OLD,
            );
            await expect(
                linkPersonalPairingIdentity("acc_a", NEW, () => true),
            ).resolves.toBe("stale");
            await expect(
                linkPersonalPairingIdentity("acc_a", OLD, () => false),
            ).resolves.toBe("stale");
            await expect(
                linkPersonalPairingIdentity("acc_a", OLD, () => true),
            ).resolves.toBe("committed");
            expect((await loadPersonalPairingIdentity()).link).toEqual({
                accountId: "acc_a",
                linkedId: OLD,
            });
        });

        it("linking persists a local ID known only to the query cache", async () => {
            await expect(
                linkPersonalPairingIdentity("acc_a", NEW, () => true),
            ).resolves.toBe("committed");
            await expect(
                SecureStore.getItemAsync(
                    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                ),
            ).resolves.toBe(NEW);
            expect((await loadPersonalPairingIdentity()).usedId).toBeNull();
        });

        it("an adoption never reverts a concurrent write (expected local ID)", async () => {
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                NEW,
            );
            await expect(
                reconcileAndroidPersonalCompartmentId(
                    OLD,
                    () => true,
                    { kind: "link", accountId: "acc_a" },
                    { expectedLocalId: OLD },
                ),
            ).resolves.toBe("stale");
            await expect(
                SecureStore.getItemAsync(
                    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                ),
            ).resolves.toBe(NEW);
        });

        it("signed-in reset links the rolled ID and clears a pending reset", async () => {
            await reconcileAndroidPersonalCompartmentId(OLD, () => true, {
                kind: "signed-out-reset",
            });
            await reconcileAndroidPersonalCompartmentId(NEW, () => true, {
                kind: "link",
                accountId: "acc_a",
            });
            expect(await loadPersonalPairingIdentity()).toEqual({
                link: { accountId: "acc_a", linkedId: NEW },
                usedId: null,
                pendingResetId: null,
            });
        });

        it("an unreadable record is rebuilt as on first launch", async () => {
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                OLD,
            );
            await SecureStore.setItemAsync(
                SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY,
                "{not json",
            );
            expect((await loadPersonalPairingIdentity()).usedId).toBe(OLD);
        });
    });
});
