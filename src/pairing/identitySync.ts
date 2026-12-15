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
import { z } from "zod";

import {
    type PersonalCompartmentId,
    PersonalCompartmentIdSchema,
} from "@/src/pairing/compartmentId";

/**
 * Device/account pairing identity sync (`docs/personal-pairing-api.md`).
 * The stored local ID is what the Android station runs; this
 * record remembers what the device and an account last agreed on, whether
 * the local ID has been used, and a reset made while signed out. Android only.
 */
export interface PersonalPairingIdentity {
    /** The last ID this device and that account agreed on; sign-out keeps it. */
    readonly link: {
        readonly accountId: string;
        readonly linkedId: PersonalCompartmentId;
    } | null;
    /**
     * The last local ID the station ran with (native readback `applied`) or
     * the user shared (Copy, Share sheet, QR reveal). Local is used iff equal.
     */
    readonly usedId: PersonalCompartmentId | null;
    /** A reset made while signed out, pushed on the next sign-in to `link`. */
    readonly pendingResetId: PersonalCompartmentId | null;
    /**
     * True after an automatic migration rotated a legacy keypair-derived ID
     * that had already been used, shared, or linked; cleared once the user
     * sees or shares the replacement link.
     */
    readonly reshareNotice?: boolean;
}

export const EMPTY_PERSONAL_PAIRING_IDENTITY: PersonalPairingIdentity = {
    link: null,
    usedId: null,
    pendingResetId: null,
};

/** Stored form (SecureStore, JSON). New key only; older app versions ignore it. */
export const PersonalPairingIdentityRecordSchema = z.object({
    version: z.literal(1),
    link: z
        .object({
            accountId: z.string().min(1),
            linkedId: PersonalCompartmentIdSchema,
        })
        .nullable(),
    usedId: PersonalCompartmentIdSchema.nullable(),
    pendingResetId: PersonalCompartmentIdSchema.nullable(),
    reshareNotice: z.boolean().optional(),
});

/**
 * What a reserve `409` (`account` = `current_personal_compartment_id`)
 * means for this device, as the identity sync case table:
 *
 * - `link`: the account already holds the local ID (same as reserve success).
 * - `push-reset`: either the account still holds this device's deprecated
 *   keypair-derived default ID, or a signed-out reset on the linked account is
 *   the originating event: `replace(local, expected=account)` (fallback
 *   `roll`), no prompt.
 * - `adopt`/`reset-elsewhere`: linked, local still the linked ID, the account
 *   moved on (reset on web or another phone): adopt silently.
 * - `adopt`/`unused`: the local ID was never used: adopt silently.
 * - `choose`: the local ID was used: ask the user.
 */
export type PersonalPairingIdentityDecision =
    | { readonly action: "link" }
    | { readonly action: "push-reset" }
    | {
          readonly action: "adopt";
          readonly reason: "reset-elsewhere" | "unused";
      }
    | { readonly action: "choose" };

export function decidePersonalPairingIdentity(input: {
    readonly accountId: string;
    readonly localId: PersonalCompartmentId;
    readonly accountCompartmentId: PersonalCompartmentId;
    readonly identity: PersonalPairingIdentity;
    /**
     * This device's legacy keypair-derived default ID (base64 Ed25519 public
     * key), if known. Never adopt it from an account; push the replacement.
     */
    readonly deprecatedDefaultId?: PersonalCompartmentId | null;
}): PersonalPairingIdentityDecision {
    const {
        accountId,
        localId,
        accountCompartmentId,
        identity,
        deprecatedDefaultId,
    } = input;
    if (accountCompartmentId === localId) return { action: "link" };
    if (
        deprecatedDefaultId != null &&
        accountCompartmentId === deprecatedDefaultId
    )
        return { action: "push-reset" };
    const linkedHere = identity.link?.accountId === accountId;
    const linkedId = linkedHere ? identity.link?.linkedId : undefined;
    if (
        identity.pendingResetId === localId &&
        linkedHere &&
        accountCompartmentId === linkedId
    )
        return { action: "push-reset" };
    if (linkedHere && localId === linkedId && accountCompartmentId !== linkedId)
        return { action: "adopt", reason: "reset-elsewhere" };
    if (identity.usedId !== localId)
        return { action: "adopt", reason: "unused" };
    return { action: "choose" };
}

/** How a desired-identity commit changes the identity record. */
export type PersonalPairingIdentityEffect =
    /** Adopted from / agreed with this account: link it, drop a pending reset. */
    | { readonly kind: "link"; readonly accountId: string }
    /** Signed-out reset: remember it to push on the next sign-in. */
    | { readonly kind: "signed-out-reset" };

/**
 * The Choice shown when the account holds a different ID and the local ID
 * was used. In memory only; IDs here are private and never logged.
 */
export interface PersonalPairingIdentityChoice {
    /** Stable for one prompt; a `409` re-evaluation keeps it and bumps `revision`. */
    readonly id: number;
    readonly revision: number;
    readonly accountId: string;
    readonly localId: PersonalCompartmentId;
    readonly accountCompartmentId: PersonalCompartmentId;
    /** False once replace answered `404`/`405` this session. */
    readonly keepAvailable: boolean;
    /** True after a `409` showed the account's link changed while choosing. */
    readonly accountLinkChanged: boolean;
}

export type PersonalPairingIdentityChoiceFailureReason =
    /** The account changed, signed out, or the prompt is gone. */
    | "stale"
    /** Roll/replace limit (one change per account per minute). */
    | "rate-limited"
    /** HCB without `replace` (`404`/`405`). */
    | "unsupported"
    | "request-failed"
    /** Desired identity could not be stored. */
    | "storage"
    /** Native readback did not confirm the new ID in time. */
    | "not-acknowledged";

export class PersonalPairingIdentityChoiceError extends Error {
    readonly reason: PersonalPairingIdentityChoiceFailureReason;
    readonly retryAfterSeconds: number | null;

    constructor(
        reason: PersonalPairingIdentityChoiceFailureReason,
        retryAfterSeconds: number | null = null,
    ) {
        // Never include identities: messages may reach diagnostics.
        super(`Personal pairing identity choice failed: ${reason}`);
        this.name = "PersonalPairingIdentityChoiceError";
        this.reason = reason;
        this.retryAfterSeconds = retryAfterSeconds;
    }
}

/** Outcome of "Keep this phone's link". */
export type PersonalPairingKeepOutcome =
    /** The account now holds the local ID. */
    | "kept"
    /** `409`: the account's link changed meanwhile; the prompt was updated. */
    | "choose-again";

/** Choice operations the modal drives; one controller per sync owner. */
export interface PersonalPairingIdentityChoiceController {
    getSnapshot(): PersonalPairingIdentityChoice | null;
    subscribe(listener: () => void): () => void;
    /**
     * Commits the account's ID as desired identity and links it; the caller
     * publishes it and waits for native readback before reporting success.
     */
    adoptAccountLink(choiceId: number): Promise<PersonalCompartmentId>;
    /** `replace(local, expected=account)`, then links the local ID. */
    keepDeviceLink(choiceId: number): Promise<PersonalPairingKeepOutcome>;
    /** Closes the prompt unresolved: no sync until the next session start. */
    decideLater(choiceId: number): void;
    /** Marks the prompt resolved after an acknowledged "Use your account's link". */
    complete(choiceId: number): void;
}
