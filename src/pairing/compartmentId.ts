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
import { getRandomValues } from "expo-crypto";
import { z } from "zod";

function secureRandomBytes(bytes: number): Uint8Array {
    return getRandomValues(new Uint8Array(bytes));
}

export const PersonalCompartmentIdSchema = z
    .string()
    .regex(/^[A-Za-z0-9+/]{43}$/)
    .refine((value) => {
        try {
            return base64nopad.decode(value).length === 32;
        } catch {
            return false;
        }
    });
export type PersonalCompartmentId = z.infer<typeof PersonalCompartmentIdSchema>;

/**
 * A fresh personal compartment ID from 32 cryptographically random bytes, in
 * the same unpadded standard base64 form the hosted roll endpoint generates.
 * Uses `expo-crypto.getRandomValues` directly (native CSPRNG / Web Crypto)
 * rather than `expo-standard-web-crypto`'s polyfill, so RNG failures throw
 * instead of degrading to `Math.random()`. Used for Android's initial local ID
 * and signed-out reset; a hosted account gets its new ID from the server
 * instead. `random` is a test seam.
 */
export function generatePersonalCompartmentId(
    random: (bytes: number) => Uint8Array = secureRandomBytes,
): PersonalCompartmentId {
    return PersonalCompartmentIdSchema.parse(base64nopad.encode(random(32)));
}

/** Reconciliation either commits, loses its scope, or cannot access supported storage. */
export type PersonalCompartmentReconciliationResult =
    | "committed"
    | "stale"
    | "unavailable";
