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

import { createOrLoadAccount } from "@/src/auth/account";
import { base64nopadToKeyPair } from "@/src/common/cryptography";
import { timedLog } from "@/src/common/utils";
import {
    ASYNCSTORAGE_HAS_ONBOARDED_KEY,
    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
    SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
} from "@/src/constants";
import {
    PersonalCompartmentId,
    PersonalCompartmentIdSchema,
    PersonalCompartmentReconciliationResult,
} from "@/src/pairing/compartmentId";
import {
    EMPTY_PERSONAL_PAIRING_IDENTITY,
    PersonalPairingIdentity,
    PersonalPairingIdentityEffect,
    PersonalPairingIdentityRecordSchema,
} from "@/src/pairing/identitySync";

/**
 * Identity sync record (`link`, `usedId`, `pendingResetId`) as one JSON value
 * under a new SecureStore key. Existing keys and formats are unchanged, so an
 * older app version ignores it.
 */
export const SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY =
    "personalPairingIdentity";

// SecureStore cannot cancel an in-flight write. Serialize initialization and
// reconciliation so an obsolete write can be restored before the next reader/writer.
let identityOperations: Promise<unknown> = Promise.resolve();
type IdentityRestore =
    | { status: "none" }
    | { status: "remove" }
    | { status: "replace"; value: string };

let pendingIdentityRestore: IdentityRestore = { status: "none" };

async function restoreObsoleteIdentityWrite(): Promise<void> {
    if (pendingIdentityRestore.status === "none") return;
    if (pendingIdentityRestore.status === "remove") {
        await SecureStore.deleteItemAsync(
            SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
        );
    } else {
        await writeAndroidPersonalCompartmentId(pendingIdentityRestore.value);
    }
    pendingIdentityRestore = { status: "none" };
}

function serializeIdentityOperation<T>(
    operation: () => Promise<T>,
): Promise<T> {
    const result = identityOperations.then(async () => {
        // A failed compensation must not expose obsolete data to later readers.
        await restoreObsoleteIdentityWrite();
        return operation();
    });
    identityOperations = result.catch(() => {});
    return result;
}

/** Loads or initializes desired Android identity, serialized with hosted reconciliation. */
export function loadAndroidPersonalCompartmentId(): Promise<PersonalCompartmentId | null> {
    return serializeIdentityOperation(
        loadAndroidPersonalCompartmentIdUnserialized,
    );
}

async function loadAndroidPersonalCompartmentIdUnserialized(): Promise<PersonalCompartmentId | null> {
    if (Platform.OS !== "android") {
        return null;
    }

    const storedPersonalCompartmentId = parsePersonalCompartmentId(
        await SecureStore.getItemAsync(
            SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
        ),
    );
    if (storedPersonalCompartmentId) {
        return storedPersonalCompartmentId;
    }

    const derivedPersonalCompartmentId =
        (await derivePersonalCompartmentId()) ??
        (await derivePersonalCompartmentIdFromAccount());
    if (!derivedPersonalCompartmentId) {
        return null;
    }

    // Create the identity record before the derived ID is stored, so the
    // upgrade migration never mistakes it for an existing stored ID. A device
    // upgrading from a release before the stored ID existed (035faf6) ran and
    // shared exactly this keypair-derived ID: completed onboarding is the
    // evidence of that earlier run (a fresh install derives during
    // onboarding, before `hasOnboarded` is written; the key pair itself is
    // created at app start either way), so it counts as used.
    const ranBefore = await AsyncStorage.getItem(ASYNCSTORAGE_HAS_ONBOARDED_KEY)
        .then((value) => value !== null)
        .catch(() => false);
    await readIdentityRecordBestEffort(
        ranBefore ? derivedPersonalCompartmentId : null,
    );

    await writeAndroidPersonalCompartmentId(derivedPersonalCompartmentId);
    return derivedPersonalCompartmentId;
}

/**
 * Commits only for a current session; restores an already-started write if
 * superseded. A committed write also updates the identity record: `effect`
 * links an account or records a signed-out reset; any other write supersedes
 * a pending reset for a different ID.
 */
export function reconcileAndroidPersonalCompartmentId(
    personalCompartmentId: PersonalCompartmentId,
    isCurrent: () => boolean,
    effect?: PersonalPairingIdentityEffect,
    options: {
        /**
         * Compare-and-set: commit only while the stored ID is still this one
         * (or absent), so an adoption never reverts a concurrent reset.
         */
        readonly expectedLocalId?: PersonalCompartmentId;
    } = {},
): Promise<PersonalCompartmentReconciliationResult> {
    return serializeIdentityOperation<PersonalCompartmentReconciliationResult>(
        async () => {
            if (!isCurrent()) return "stale";
            const previous = await SecureStore.getItemAsync(
                SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
            );
            if (!isCurrent()) return "stale";
            if (
                options.expectedLocalId !== undefined &&
                previous !== null &&
                parsePersonalCompartmentId(previous) !== options.expectedLocalId
            )
                return "stale";
            try {
                await writeAndroidPersonalCompartmentId(personalCompartmentId);
            } finally {
                if (!isCurrent()) {
                    pendingIdentityRestore =
                        previous === null
                            ? { status: "remove" }
                            : { status: "replace", value: previous };
                    await restoreObsoleteIdentityWrite();
                }
            }
            if (!isCurrent()) return "stale";
            // `previous` is the migration source: an upgrade marks the ID
            // stored before this write (not this one) as used.
            await updateIdentityRecordBestEffort(previous, (identity) => ({
                link:
                    effect?.kind === "link"
                        ? {
                              accountId: effect.accountId,
                              linkedId: personalCompartmentId,
                          }
                        : identity.link,
                pendingResetId:
                    effect?.kind === "signed-out-reset"
                        ? personalCompartmentId
                        : effect?.kind === "link" ||
                            identity.pendingResetId !== personalCompartmentId
                          ? null
                          : identity.pendingResetId,
                usedId: identity.usedId,
            }));
            return "committed";
        },
    ).catch(() => "unavailable");
}

/**
 * Reads the identity record (serialized with identity writes). First launch
 * of this version creates it, marking an already stored local ID as used:
 * there is no history, so prompting beats silently dropping a shared link.
 */
export function loadPersonalPairingIdentity(): Promise<PersonalPairingIdentity> {
    return serializeIdentityOperation(async () => {
        if (Platform.OS !== "android") return EMPTY_PERSONAL_PAIRING_IDENTITY;
        return readIdentityRecord();
    });
}

/**
 * Records that `personalCompartmentId` was used: the station ran with it
 * (native readback `applied`) or the user shared it (Copy, Share sheet, QR
 * reveal). Android only; never throws (sharing must not fail on this).
 */
export function markPersonalPairingLinkUsed(
    personalCompartmentId: string | null,
): Promise<void> {
    if (Platform.OS !== "android") return Promise.resolve();
    const id = parsePersonalCompartmentId(personalCompartmentId);
    if (!id) return Promise.resolve();
    return serializeIdentityOperation(() =>
        updateIdentityRecordBestEffort(undefined, (identity) =>
            identity.usedId === id ? identity : { ...identity, usedId: id },
        ),
    ).catch(() => {});
}

/**
 * Links the account to the stored local ID without changing it (reserve or
 * replace success), clearing a pending reset (it is pushed). Skipped
 * (`stale`) when another write replaced the stored ID meanwhile (for example
 * a reset) or the scope is stale, so a late result never reverts it.
 */
export function linkPersonalPairingIdentity(
    accountId: string,
    personalCompartmentId: PersonalCompartmentId,
    isCurrent: () => boolean,
): Promise<PersonalCompartmentReconciliationResult> {
    return serializeIdentityOperation<PersonalCompartmentReconciliationResult>(
        async () => {
            if (Platform.OS !== "android") return "unavailable";
            if (!isCurrent()) return "stale";
            const stored = parsePersonalCompartmentId(
                await SecureStore.getItemAsync(
                    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                ),
            );
            if (
                (stored !== null && stored !== personalCompartmentId) ||
                !isCurrent()
            )
                return "stale";
            const identity = await readIdentityRecord(stored);
            // A local ID known only to the query cache (late derivation) is
            // persisted here, as reconciliation did before identity sync.
            if (stored === null)
                await writeAndroidPersonalCompartmentId(personalCompartmentId);
            await writeIdentityRecord({
                ...identity,
                link: { accountId, linkedId: personalCompartmentId },
                pendingResetId: null,
            });
            return "committed";
        },
    ).catch(() => "unavailable");
}

/**
 * `previousLocal`: the stored local ID before a write in progress (the
 * migration source); omitted, the stored key is read.
 */
async function readIdentityRecord(
    previousLocal?: string | null,
): Promise<PersonalPairingIdentity> {
    const raw = await SecureStore.getItemAsync(
        SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY,
    );
    if (raw) {
        try {
            const parsed = PersonalPairingIdentityRecordSchema.safeParse(
                JSON.parse(raw),
            );
            if (parsed.success) {
                const { link, usedId, pendingResetId } = parsed.data;
                return { link, usedId, pendingResetId };
            }
        } catch {
            // Unreadable: rebuilt below as on first launch.
        }
    }
    const migrated: PersonalPairingIdentity = {
        ...EMPTY_PERSONAL_PAIRING_IDENTITY,
        usedId: parsePersonalCompartmentId(
            previousLocal !== undefined
                ? previousLocal
                : await SecureStore.getItemAsync(
                      SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                  ),
        ),
    };
    await writeIdentityRecord(migrated);
    return migrated;
}

async function writeIdentityRecord(
    identity: PersonalPairingIdentity,
): Promise<void> {
    await SecureStore.setItemAsync(
        SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY,
        JSON.stringify({ version: 1, ...identity }),
    );
}

async function readIdentityRecordBestEffort(
    previousLocal?: string | null,
): Promise<void> {
    try {
        await readIdentityRecord(previousLocal);
    } catch {
        timedLog("Personal pairing identity record unavailable");
    }
}

/** Identity bookkeeping never fails the identity write it follows. */
async function updateIdentityRecordBestEffort(
    previousLocal: string | null | undefined,
    update: (identity: PersonalPairingIdentity) => PersonalPairingIdentity,
): Promise<void> {
    try {
        const current = await readIdentityRecord(previousLocal);
        const next = update(current);
        if (next !== current) await writeIdentityRecord(next);
    } catch {
        // No identity in diagnostics.
        timedLog("Personal pairing identity record update deferred");
    }
}

async function writeAndroidPersonalCompartmentId(
    personalCompartmentId: PersonalCompartmentId,
): Promise<void> {
    await SecureStore.setItemAsync(
        SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
        personalCompartmentId,
    );
}

/** Trims and validates a compartment ID; missing or invalid values resolve to null. */
export function parsePersonalCompartmentId(
    value: string | null,
): PersonalCompartmentId | null {
    if (!value) {
        return null;
    }

    const parsed = PersonalCompartmentIdSchema.safeParse(value.trim());
    if (!parsed.success) {
        return null;
    }

    return parsed.data;
}

async function derivePersonalCompartmentId(): Promise<PersonalCompartmentId | null> {
    const storedInproxyKeyPair = await SecureStore.getItemAsync(
        SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
    );
    if (!storedInproxyKeyPair) {
        return null;
    }

    const inproxyKeyPair = base64nopadToKeyPair(storedInproxyKeyPair);
    if (inproxyKeyPair instanceof Error) {
        return null;
    }

    return parsePersonalCompartmentId(
        base64nopad.encode(inproxyKeyPair.publicKey),
    );
}

async function derivePersonalCompartmentIdFromAccount(): Promise<PersonalCompartmentId | null> {
    const account = await createOrLoadAccount();
    if (account instanceof Error) {
        return null;
    }

    return parsePersonalCompartmentId(
        base64nopad.encode(account.inproxyKey.publicKey),
    );
}
