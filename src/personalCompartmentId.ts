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
import { base64nopad } from "@scure/base";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import {
    base64nopadToKeyPair,
    deriveEd25519KeyPair,
} from "@/src/common/cryptography";
import { timedLog } from "@/src/common/utils";
import {
    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
    SECURESTORE_DEVICE_NONCE_KEY,
    SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
    SECURESTORE_MNEMONIC_KEY,
} from "@/src/constants";
import { formatConduitBip32Path } from "@/src/inproxy/utils";
import {
    PersonalCompartmentId,
    PersonalCompartmentIdSchema,
    PersonalCompartmentReconciliationResult,
    generatePersonalCompartmentId,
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

const identityListeners = new Set<
    (identity: PersonalPairingIdentity) => void
>();

/** Subscribes to persisted changes to the Android personal pairing identity record. */
export function subscribePersonalPairingIdentity(
    listener: (identity: PersonalPairingIdentity) => void,
): () => void {
    identityListeners.add(listener);
    return () => {
        identityListeners.delete(listener);
    };
}

function normalizeIdentityRecord(
    identity: PersonalPairingIdentity,
): PersonalPairingIdentity {
    return {
        link: identity.link,
        usedId: identity.usedId,
        pendingResetId: identity.pendingResetId,
        ...(identity.reshareNotice ? { reshareNotice: true } : {}),
    };
}

function notifyIdentityListeners(identity: PersonalPairingIdentity): void {
    for (const listener of [...identityListeners]) {
        try {
            listener(identity);
        } catch {
            // Listener failure must never abort identity persistence.
        }
    }
}

/** Loads or initializes desired Android identity, serialized with hosted reconciliation. */
export function loadAndroidPersonalCompartmentId(): Promise<PersonalCompartmentId | null> {
    return serializeIdentityOperation(
        loadAndroidPersonalCompartmentIdUnserialized,
    );
}

/**
 * Returns this device's legacy keypair-derived compartment ID (base64 Ed25519
 * public key) from the stored inproxy key pair — or, if absent, from stored
 * mnemonic + device nonce — or null when no station key material is stored.
 * Fails closed (throws) if SecureStore cannot be read or stored key material
 * is malformed. Never creates key material or logs identities.
 */
export async function loadLegacyDerivedPersonalCompartmentId(): Promise<PersonalCompartmentId | null> {
    if (Platform.OS !== "android") return null;
    const storedKeyPair = await SecureStore.getItemAsync(
        SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
    );
    const resolved =
        storedKeyPair !== null
            ? resolveLegacyFromKeyPair(storedKeyPair)
            : await resolveLegacyFromMnemonic();
    if (resolved.status === "invalid") {
        throw new Error("Unable to verify legacy personal compartment ID");
    }
    return resolved.id;
}

async function loadAndroidPersonalCompartmentIdUnserialized(): Promise<PersonalCompartmentId | null> {
    if (Platform.OS !== "android") {
        return null;
    }

    const [storedRaw, storedKeyPair] = await Promise.all([
        SecureStore.getItemAsync(
            SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
        ),
        SecureStore.getItemAsync(SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY),
    ]);
    const storedPersonalCompartmentId = parsePersonalCompartmentId(storedRaw);
    if (storedPersonalCompartmentId) {
        const resolved =
            storedKeyPair !== null
                ? resolveLegacyFromKeyPair(storedKeyPair)
                : await resolveLegacyFromMnemonic();
        if (resolved.status === "invalid") {
            // Fail closed: do not return an unverified ID when key material is corrupt.
            throw new Error("Unable to verify stored personal compartment ID");
        }
        if (
            resolved.id !== null &&
            storedPersonalCompartmentId === resolved.id
        ) {
            const personalCompartmentId = generatePersonalCompartmentId();
            // Persist the migration record before overwriting the ID so
            // reshareNotice and pendingResetId are never silently lost. Notify
            // listeners only after both SecureStore writes succeed; if the ID
            // write fails, the stored ID stays legacy and the next load retries.
            const migratedRecord = await migrateLegacyDerivedIdentity(
                storedPersonalCompartmentId,
                personalCompartmentId,
            );
            await writeAndroidPersonalCompartmentId(personalCompartmentId);
            notifyIdentityListeners(migratedRecord);
            return personalCompartmentId;
        }
        return storedPersonalCompartmentId;
    }

    const personalCompartmentId = generatePersonalCompartmentId();

    // Create the identity record before the new random ID is stored, so the
    // upgrade migration never mistakes it for an already-used stored ID.
    await readIdentityRecordBestEffort(null);

    await writeAndroidPersonalCompartmentId(personalCompartmentId);
    return personalCompartmentId;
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
        /** Explicitly set or clear the persisted re-share notice alongside the commit. */
        readonly reshareNotice?: boolean;
    } = {},
): Promise<PersonalCompartmentReconciliationResult> {
    return serializeIdentityOperation<PersonalCompartmentReconciliationResult>(
        async () => {
            if (!isCurrent()) return "stale";
            const [previous, storedKeyPair] = await Promise.all([
                SecureStore.getItemAsync(
                    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                ),
                SecureStore.getItemAsync(
                    SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
                ),
            ]);
            if (!isCurrent()) return "stale";
            if (
                await isRejectedLegacyCandidate(
                    personalCompartmentId,
                    storedKeyPair,
                )
            )
                return "unavailable";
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
            await updateIdentityRecordBestEffort(previous, (identity) =>
                normalizeIdentityRecord({
                    ...identity,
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
                                identity.pendingResetId !==
                                    personalCompartmentId
                              ? null
                              : identity.pendingResetId,
                    reshareNotice:
                        options.reshareNotice !== undefined
                            ? options.reshareNotice
                            : identity.reshareNotice,
                }),
            );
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
            const [storedRaw, storedKeyPair] = await Promise.all([
                SecureStore.getItemAsync(
                    SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY,
                ),
                SecureStore.getItemAsync(
                    SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY,
                ),
            ]);
            const stored = parsePersonalCompartmentId(storedRaw);
            if (!isCurrent()) return "stale";
            if (
                await isRejectedLegacyCandidate(
                    personalCompartmentId,
                    storedKeyPair,
                )
            )
                return "unavailable";
            if (!isCurrent()) return "stale";
            if (stored !== null && stored !== personalCompartmentId)
                return "stale";
            const identity = await readIdentityRecord(stored);
            // A local ID known only to the query cache (late initialization) is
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

/** Clears the post-migration re-share notice once the user has seen or shared the new link. */
export function clearPersonalPairingReshareNotice(): Promise<void> {
    if (Platform.OS !== "android") return Promise.resolve();
    return serializeIdentityOperation(() =>
        updateIdentityRecordBestEffort(undefined, (identity) => {
            if (!identity.reshareNotice) return identity;
            const { reshareNotice: _cleared, ...rest } = identity;
            return rest;
        }),
    ).catch(() => {});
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
                return normalizeIdentityRecord(parsed.data);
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
    options: { readonly notify?: boolean } = {},
): Promise<PersonalPairingIdentity> {
    const normalized = normalizeIdentityRecord(identity);
    await SecureStore.setItemAsync(
        SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY,
        JSON.stringify({ version: 1, ...normalized }),
    );
    if (options.notify !== false) notifyIdentityListeners(normalized);
    return normalized;
}

async function migrateLegacyDerivedIdentity(
    legacyId: PersonalCompartmentId,
    replacementId: PersonalCompartmentId,
): Promise<PersonalPairingIdentity> {
    const current = await readIdentityRecord(legacyId);
    const wasUsed =
        current.usedId === legacyId || current.link?.linkedId === legacyId;
    return writeIdentityRecord(
        {
            link: current.link,
            usedId: current.usedId,
            pendingResetId:
                current.link?.linkedId === legacyId
                    ? replacementId
                    : current.pendingResetId,
            reshareNotice: Boolean(current.reshareNotice || wasUsed),
        },
        { notify: false },
    );
}

type LegacyResolution =
    | { readonly status: "ok"; readonly id: PersonalCompartmentId | null }
    | { readonly status: "invalid" };

function resolveLegacyFromKeyPair(
    storedInproxyKeyPair: string,
): LegacyResolution {
    const id = parseLegacyDerivedPersonalCompartmentId(storedInproxyKeyPair);
    return id ? { status: "ok", id } : { status: "invalid" };
}

async function isRejectedLegacyCandidate(
    candidate: PersonalCompartmentId,
    storedKeyPair: string | null,
): Promise<boolean> {
    const resolved =
        storedKeyPair !== null
            ? resolveLegacyFromKeyPair(storedKeyPair)
            : await resolveLegacyFromMnemonic();
    return (
        resolved.status === "invalid" ||
        (resolved.id !== null && candidate === resolved.id)
    );
}

/**
 * Fallback when `inproxyKeyPair` is absent: reads the root mnemonic and device
 * nonce from SecureStore to reconstruct the legacy Ed25519 public key. Fails
 * closed whenever partial or malformed key material is present.
 */
async function resolveLegacyFromMnemonic(): Promise<LegacyResolution> {
    const [storedMnemonic, storedDeviceNonce] = await Promise.all([
        SecureStore.getItemAsync(SECURESTORE_MNEMONIC_KEY),
        SecureStore.getItemAsync(SECURESTORE_DEVICE_NONCE_KEY),
    ]);
    if (storedMnemonic === null && storedDeviceNonce === null) {
        return { status: "ok", id: null };
    }
    if (storedMnemonic === null || storedDeviceNonce === null) {
        // Partial key material (mnemonic without nonce, or nonce without mnemonic): fail closed.
        return { status: "invalid" };
    }
    const trimmedNonce = storedDeviceNonce.trim();
    if (!/^\d+$/.test(trimmedNonce)) {
        return { status: "invalid" };
    }
    const deviceNonce = Number.parseInt(trimmedNonce, 10);
    if (!Number.isSafeInteger(deviceNonce)) return { status: "invalid" };
    try {
        const derived = deriveEd25519KeyPair(
            storedMnemonic,
            formatConduitBip32Path(deviceNonce),
        );
        if (derived instanceof Error) return { status: "invalid" };
        const id = parsePersonalCompartmentId(
            base64nopad.encode(derived.publicKey),
        );
        return id ? { status: "ok", id } : { status: "invalid" };
    } catch {
        return { status: "invalid" };
    }
}

function parseLegacyDerivedPersonalCompartmentId(
    storedInproxyKeyPair: string | null,
): PersonalCompartmentId | null {
    if (!storedInproxyKeyPair) return null;
    const keyPair = base64nopadToKeyPair(storedInproxyKeyPair);
    if (keyPair instanceof Error) return null;
    return parsePersonalCompartmentId(base64nopad.encode(keyPair.publicKey));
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
