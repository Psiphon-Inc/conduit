import {
    PersonalCompartmentId,
    PersonalCompartmentReconciliationResult,
} from "@/src/pairing/compartmentId";
import {
    EMPTY_PERSONAL_PAIRING_IDENTITY,
    PersonalPairingIdentity,
    PersonalPairingIdentityEffect,
} from "@/src/pairing/identitySync";

/** Web has no local identity; the key is declared for parity only. */
export const SECURESTORE_PERSONAL_PAIRING_IDENTITY_KEY =
    "personalPairingIdentity";

/** Web has no persisted Android identity. */
export async function loadAndroidPersonalCompartmentId(): Promise<PersonalCompartmentId | null> {
    return null;
}

/** Android-only reconciliation has no persistence effects on web. */
export async function reconcileAndroidPersonalCompartmentId(
    _personalCompartmentId: PersonalCompartmentId,
    _isCurrent: () => boolean,
    _effect?: PersonalPairingIdentityEffect,
    _options?: {
        readonly expectedLocalId?: PersonalCompartmentId;
        readonly reshareNotice?: boolean;
    },
): Promise<PersonalCompartmentReconciliationResult> {
    return "unavailable";
}

/** Android identity parsing is unavailable on web. */
export function parsePersonalCompartmentId(
    _value: string | null,
): PersonalCompartmentId | null {
    return null;
}

/** Web keeps hosted-only pairing: no device/account identity record. */
export async function loadPersonalPairingIdentity(): Promise<PersonalPairingIdentity> {
    return EMPTY_PERSONAL_PAIRING_IDENTITY;
}

/** Web has no local link to mark as used. */
export async function markPersonalPairingLinkUsed(
    _personalCompartmentId: string | null,
): Promise<void> {}

/** Web has no legacy keypair-derived Android compartment ID. */
export async function loadLegacyDerivedPersonalCompartmentId(): Promise<PersonalCompartmentId | null> {
    return null;
}

/** Web has no local link to link to an account. */
export async function linkPersonalPairingIdentity(
    _accountId: string,
    _personalCompartmentId: PersonalCompartmentId,
    _isCurrent: () => boolean,
): Promise<PersonalCompartmentReconciliationResult> {
    return "unavailable";
}

/** Web has no local pairing identity record changes to subscribe to. */
export function subscribePersonalPairingIdentity(
    _listener: (identity: PersonalPairingIdentity) => void,
): () => void {
    return () => {};
}

/** Web has no local post-migration re-share notice. */
export async function clearPersonalPairingReshareNotice(): Promise<void> {}
