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
import { base64nopad } from "@scure/base";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import {
    deriveEd25519KeyPair,
    generateEd25519KeyPair,
    keyPairToBase64nopad,
} from "@/src/common/cryptography";
import {
    ASYNCSTORAGE_HAS_ONBOARDED_KEY,
    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
    SECURESTORE_DEVICE_NONCE_KEY,
    SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
    SECURESTORE_MNEMONIC_KEY,
} from "@/src/constants";
import { formatConduitBip32Path, getProxyId } from "@/src/inproxy/utils";
import {
    SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY,
    clearPersonalPairingReshareNotice,
    linkPersonalPairingIdentity,
    loadAndroidPersonalCompartmentId,
    loadLegacyDerivedPersonalCompartmentId,
    loadPersonalPairingIdentity,
    markPersonalPairingLinkUsed,
    parsePersonalCompartmentId,
    reconcileAndroidPersonalCompartmentId,
    subscribePersonalPairingIdentity,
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

    it("generates and stores a random personal compartment id on fresh Android state", async () => {
        const personalCompartmentId = await loadAndroidPersonalCompartmentId();

        expect(personalCompartmentId).not.toBeNull();
        expect(parsePersonalCompartmentId(personalCompartmentId)).toBe(
            personalCompartmentId,
        );
        expect(SecureStore.setItemAsync).not.toHaveBeenCalledWith(
            SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
            expect.anything(),
        );
        expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
            SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
            personalCompartmentId,
        );

        // Reloading returns the persisted ID rather than generating another.
        await expect(loadAndroidPersonalCompartmentId()).resolves.toBe(
            personalCompartmentId,
        );

        // A second fresh initialization produces an independent random ID.
        // @ts-expect-error - Mock method for testing, see jestSetup.js
        SecureStore.__resetStore();
        const secondId = await loadAndroidPersonalCompartmentId();
        expect(secondId).not.toBeNull();
        expect(secondId).not.toBe(personalCompartmentId);
    });

    it("does not derive the default compartment id from an existing inproxy keypair", async () => {
        const keyPair = generateEd25519KeyPair();
        if (keyPair instanceof Error) throw keyPair;
        const encodedKeyPair = keyPairToBase64nopad(keyPair);
        if (encodedKeyPair instanceof Error) throw encodedKeyPair;
        await SecureStore.setItemAsync(
            SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
            encodedKeyPair,
        );

        const personalCompartmentId = await loadAndroidPersonalCompartmentId();
        expect(personalCompartmentId).not.toBeNull();
        expect(personalCompartmentId).not.toBe(
            base64nopad.encode(keyPair.publicKey),
        );
        expect(personalCompartmentId).not.toBe(getProxyId(keyPair));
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

        it("an upgrade without a stored ID (existing key pair, onboarded) generates an unused random ID", async () => {
            const keyPair = generateEd25519KeyPair();
            if (keyPair instanceof Error) throw keyPair;
            const encodedKeyPair = keyPairToBase64nopad(keyPair);
            if (encodedKeyPair instanceof Error) throw encodedKeyPair;
            await SecureStore.setItemAsync(
                SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
                encodedKeyPair,
            );
            await AsyncStorage.setItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY, "true");
            const generated = await loadAndroidPersonalCompartmentId();
            expect(generated).not.toBeNull();
            expect(generated).not.toBe(base64nopad.encode(keyPair.publicKey));
            await expect(loadPersonalPairingIdentity()).resolves.toEqual({
                link: null,
                usedId: null,
                pendingResetId: null,
            });
        });

        it("a fresh install's generated ID is not used", async () => {
            const generated = await loadAndroidPersonalCompartmentId();
            expect(generated).not.toBeNull();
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

        it("force-rotates a stored legacy Ed25519-derived ID and sets reshareNotice when used or pre-record", async () => {
            const keyPair = generateEd25519KeyPair();
            if (keyPair instanceof Error) throw keyPair;
            const encodedKeyPair = keyPairToBase64nopad(keyPair);
            if (encodedKeyPair instanceof Error) throw encodedKeyPair;
            const legacyId = base64nopad.encode(keyPair.publicKey);
            await SecureStore.setItemAsync(
                SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
                encodedKeyPair,
            );
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                legacyId,
            );
            expect(await loadLegacyDerivedPersonalCompartmentId()).toBe(
                legacyId,
            );

            const events: boolean[] = [];
            const unsubscribe = subscribePersonalPairingIdentity((identity) => {
                events.push(Boolean(identity.reshareNotice));
            });
            try {
                const rotated = await loadAndroidPersonalCompartmentId();
                expect(rotated).not.toBeNull();
                expect(rotated).not.toBe(legacyId);
                expect(rotated).not.toBe(getProxyId(keyPair));
                await expect(
                    SecureStore.getItemAsync(
                        SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                    ),
                ).resolves.toBe(rotated);
                // Stable on subsequent reads.
                await expect(loadAndroidPersonalCompartmentId()).resolves.toBe(
                    rotated,
                );
                // Pre-record upgrade treats the legacy ID as used -> sets reshareNotice.
                await expect(loadPersonalPairingIdentity()).resolves.toEqual({
                    link: null,
                    usedId: legacyId,
                    pendingResetId: null,
                    reshareNotice: true,
                });
                expect(events.at(-1)).toBe(true);

                // Running or adopting preserves reshareNotice until explicitly cleared.
                await markPersonalPairingLinkUsed(rotated);
                expect(
                    (await loadPersonalPairingIdentity()).reshareNotice,
                ).toBe(true);
                await reconcileAndroidPersonalCompartmentId(NEW, () => true, {
                    kind: "link",
                    accountId: "acc_a",
                });
                expect(
                    (await loadPersonalPairingIdentity()).reshareNotice,
                ).toBe(true);

                // Clearing removes reshareNotice from storage and notifies subscribers.
                await clearPersonalPairingReshareNotice();
                expect(await loadPersonalPairingIdentity()).toEqual({
                    link: { accountId: "acc_a", linkedId: NEW },
                    usedId: rotated,
                    pendingResetId: null,
                });
                expect(await rawRecord()).toEqual({
                    version: 1,
                    link: { accountId: "acc_a", linkedId: NEW },
                    usedId: rotated,
                    pendingResetId: null,
                });
                expect(events.at(-1)).toBe(false);
            } finally {
                unsubscribe();
            }
        });

        it("force-rotates a linked legacy ID with pendingResetId and reshareNotice", async () => {
            const keyPair = generateEd25519KeyPair();
            if (keyPair instanceof Error) throw keyPair;
            const encodedKeyPair = keyPairToBase64nopad(keyPair);
            if (encodedKeyPair instanceof Error) throw encodedKeyPair;
            const legacyId = base64nopad.encode(keyPair.publicKey);
            await SecureStore.setItemAsync(
                SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
                encodedKeyPair,
            );
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                legacyId,
            );
            await SecureStore.setItemAsync(
                SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY,
                JSON.stringify({
                    version: 1,
                    link: { accountId: "acc_a", linkedId: legacyId },
                    usedId: null,
                    pendingResetId: null,
                }),
            );
            const rotated = await loadAndroidPersonalCompartmentId();
            expect(rotated).not.toBeNull();
            expect(rotated).not.toBe(legacyId);
            await expect(loadPersonalPairingIdentity()).resolves.toEqual({
                link: { accountId: "acc_a", linkedId: legacyId },
                usedId: null,
                pendingResetId: rotated,
                reshareNotice: true,
            });
        });

        it("force-rotates a provably unused, unlinked legacy ID without showing reshareNotice", async () => {
            const keyPair = generateEd25519KeyPair();
            if (keyPair instanceof Error) throw keyPair;
            const encodedKeyPair = keyPairToBase64nopad(keyPair);
            if (encodedKeyPair instanceof Error) throw encodedKeyPair;
            const legacyId = base64nopad.encode(keyPair.publicKey);
            await SecureStore.setItemAsync(
                SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
                encodedKeyPair,
            );
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                legacyId,
            );
            await SecureStore.setItemAsync(
                SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY,
                JSON.stringify({
                    version: 1,
                    link: null,
                    usedId: null,
                    pendingResetId: null,
                }),
            );
            const rotated = await loadAndroidPersonalCompartmentId();
            expect(rotated).not.toBeNull();
            expect(rotated).not.toBe(legacyId);
            await expect(loadPersonalPairingIdentity()).resolves.toEqual({
                link: null,
                usedId: null,
                pendingResetId: null,
            });
        });

        it("fails closed when the keypair cannot be read or parsed during migration check", async () => {
            const keyPair = generateEd25519KeyPair();
            if (keyPair instanceof Error) throw keyPair;
            const legacyId = base64nopad.encode(keyPair.publicKey);
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                legacyId,
            );
            const read = jest
                .mocked(SecureStore.getItemAsync)
                .getMockImplementation();
            if (!read) throw new Error("Pairing test storage unavailable");
            const spy = jest
                .spyOn(SecureStore, "getItemAsync")
                .mockImplementation(async (key, options) => {
                    if (key === SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY)
                        throw new Error("Keystore locked");
                    return read(key, options);
                });
            try {
                await expect(
                    loadAndroidPersonalCompartmentId(),
                ).rejects.toThrow("Keystore locked");
            } finally {
                spy.mockImplementation(read);
            }

            // Corrupt keypair also fails closed rather than trusting the stored ID.
            await SecureStore.setItemAsync(
                SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
                "not-a-keypair",
            );
            await expect(loadAndroidPersonalCompartmentId()).rejects.toThrow(
                "Unable to verify stored personal compartment ID",
            );
            await expect(
                loadLegacyDerivedPersonalCompartmentId(),
            ).rejects.toThrow(
                "Unable to verify legacy personal compartment ID",
            );
        });

        it("reconstructs and rotates a legacy ID from stored mnemonic and device nonce when the keypair entry is absent", async () => {
            const mnemonic =
                "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
            const derived = deriveEd25519KeyPair(
                mnemonic,
                formatConduitBip32Path(7),
            );
            if (derived instanceof Error) throw derived;
            const legacyId = base64nopad.encode(derived.publicKey);
            await SecureStore.setItemAsync(SECURESTORE_MNEMONIC_KEY, mnemonic);
            await SecureStore.setItemAsync(SECURESTORE_DEVICE_NONCE_KEY, "7");
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                legacyId,
            );

            expect(await loadLegacyDerivedPersonalCompartmentId()).toBe(
                legacyId,
            );
            const rotated = await loadAndroidPersonalCompartmentId();
            expect(rotated).not.toBeNull();
            expect(rotated).not.toBe(legacyId);
            expect((await loadPersonalPairingIdentity()).reshareNotice).toBe(
                true,
            );

            // Normal path with keypair present does not read mnemonic from SecureStore.
            const keyPair = generateEd25519KeyPair();
            if (keyPair instanceof Error) throw keyPair;
            const encodedKeyPair = keyPairToBase64nopad(keyPair);
            if (encodedKeyPair instanceof Error) throw encodedKeyPair;
            // @ts-expect-error - Mock method for testing, see jestSetup.js
            SecureStore.__resetStore();
            await SecureStore.setItemAsync(
                SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
                encodedKeyPair,
            );
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                NEW,
            );
            jest.mocked(SecureStore.getItemAsync).mockClear();
            await expect(loadAndroidPersonalCompartmentId()).resolves.toBe(NEW);
            expect(SecureStore.getItemAsync).not.toHaveBeenCalledWith(
                SECURESTORE_MNEMONIC_KEY,
            );

            // Partial or malformed recovery material (mnemonic without nonce, nonce without mnemonic, non-integer nonce) fails closed.
            for (const partial of [
                { mnemonic, nonce: null },
                { mnemonic: null, nonce: "7" },
                { mnemonic, nonce: "not-a-number" },
            ]) {
                // @ts-expect-error - Mock method for testing, see jestSetup.js
                SecureStore.__resetStore();
                await SecureStore.setItemAsync(
                    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                    NEW,
                );
                if (partial.mnemonic !== null)
                    await SecureStore.setItemAsync(
                        SECURESTORE_MNEMONIC_KEY,
                        partial.mnemonic,
                    );
                if (partial.nonce !== null)
                    await SecureStore.setItemAsync(
                        SECURESTORE_DEVICE_NONCE_KEY,
                        partial.nonce,
                    );
                await expect(
                    loadAndroidPersonalCompartmentId(),
                ).rejects.toThrow(
                    "Unable to verify stored personal compartment ID",
                );
                await expect(
                    loadLegacyDerivedPersonalCompartmentId(),
                ).rejects.toThrow(
                    "Unable to verify legacy personal compartment ID",
                );
            }
        });

        it("does not silently lose migration notice on record or ID write failure, and tolerates throwing listeners", async () => {
            const keyPair = generateEd25519KeyPair();
            if (keyPair instanceof Error) throw keyPair;
            const encodedKeyPair = keyPairToBase64nopad(keyPair);
            if (encodedKeyPair instanceof Error) throw encodedKeyPair;
            const legacyId = base64nopad.encode(keyPair.publicKey);
            await SecureStore.setItemAsync(
                SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
                encodedKeyPair,
            );
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                legacyId,
            );

            const write = jest
                .mocked(SecureStore.setItemAsync)
                .getMockImplementation();
            if (!write) throw new Error("Pairing test storage unavailable");
            const notified: boolean[] = [];
            const unsubOk = subscribePersonalPairingIdentity((identity) => {
                notified.push(Boolean(identity.reshareNotice));
            });
            const unsubThrow = subscribePersonalPairingIdentity(() => {
                throw new Error("subscriber failed");
            });
            try {
                // 1) Record write fails -> load rejects and leaves legacy ID intact for retry.
                const failRecord = jest
                    .spyOn(SecureStore, "setItemAsync")
                    .mockImplementation(async (key, value, options) => {
                        if (key === SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY)
                            throw new Error("Record write failed");
                        return write(key, value, options);
                    });
                await expect(
                    loadAndroidPersonalCompartmentId(),
                ).rejects.toThrow("Record write failed");
                failRecord.mockImplementation(write);
                await expect(
                    SecureStore.getItemAsync(
                        SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                    ),
                ).resolves.toBe(legacyId);

                // 2) ID write fails after record write -> load rejects without notifying reshareNotice yet.
                notified.length = 0;
                const failId = jest
                    .spyOn(SecureStore, "setItemAsync")
                    .mockImplementation(async (key, value, options) => {
                        if (
                            key ===
                            SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY
                        )
                            throw new Error("ID write failed");
                        return write(key, value, options);
                    });
                await expect(
                    loadAndroidPersonalCompartmentId(),
                ).rejects.toThrow("ID write failed");
                failId.mockImplementation(write);
                expect(notified).not.toContain(true);

                // 3) Retry succeeds even with a throwing subscriber, persisting both keys and notifying.
                const rotated = await loadAndroidPersonalCompartmentId();
                expect(rotated).not.toBeNull();
                expect(rotated).not.toBe(legacyId);
                expect(notified.at(-1)).toBe(true);
                expect(await loadPersonalPairingIdentity()).toEqual({
                    link: null,
                    usedId: legacyId,
                    pendingResetId: null,
                    reshareNotice: true,
                });
            } finally {
                unsubOk();
                unsubThrow();
            }
        });

        it("refuses to commit or link this device's legacy keypair-derived ID at the Android storage boundary", async () => {
            const keyPair = generateEd25519KeyPair();
            if (keyPair instanceof Error) throw keyPair;
            const encodedKeyPair = keyPairToBase64nopad(keyPair);
            if (encodedKeyPair instanceof Error) throw encodedKeyPair;
            const legacyId = base64nopad.encode(keyPair.publicKey);
            await SecureStore.setItemAsync(
                SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
                encodedKeyPair,
            );
            await SecureStore.setItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                NEW,
            );

            await expect(
                reconcileAndroidPersonalCompartmentId(legacyId, () => true, {
                    kind: "link",
                    accountId: "acc_a",
                }),
            ).resolves.toBe("unavailable");
            await expect(
                linkPersonalPairingIdentity("acc_a", legacyId, () => true),
            ).resolves.toBe("unavailable");
            await expect(
                SecureStore.getItemAsync(
                    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                ),
            ).resolves.toBe(NEW);
        });

        it("supports setting, preserving, and clearing reshareNotice via reconcileAndroidPersonalCompartmentId", async () => {
            const events: boolean[] = [];
            const unsubscribe = subscribePersonalPairingIdentity((identity) => {
                events.push(Boolean(identity.reshareNotice));
            });
            try {
                await expect(
                    reconcileAndroidPersonalCompartmentId(
                        OLD,
                        () => true,
                        { kind: "signed-out-reset" },
                        { reshareNotice: true },
                    ),
                ).resolves.toBe("committed");
                expect(
                    (await loadPersonalPairingIdentity()).reshareNotice,
                ).toBe(true);
                expect(events.at(-1)).toBe(true);

                // Omitting reshareNotice preserves the existing flag.
                await expect(
                    reconcileAndroidPersonalCompartmentId(NEW, () => true, {
                        kind: "link",
                        accountId: "acc_a",
                    }),
                ).resolves.toBe("committed");
                expect(
                    (await loadPersonalPairingIdentity()).reshareNotice,
                ).toBe(true);

                // Explicit false clears the persisted flag and notifies listeners.
                await expect(
                    reconcileAndroidPersonalCompartmentId(
                        NEW,
                        () => true,
                        { kind: "link", accountId: "acc_a" },
                        { reshareNotice: false },
                    ),
                ).resolves.toBe("committed");
                expect(
                    (await loadPersonalPairingIdentity()).reshareNotice,
                ).toBeUndefined();
                expect(events.at(-1)).toBe(false);
            } finally {
                unsubscribe();
            }
        });
    });
});
