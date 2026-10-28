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

import {
    type Ed25519KeyPair,
    keyPairToBase64nopad,
} from "@/src/common/cryptography";
import {
    type RyveClaimMaterial,
    buildRyveClaimDeepLink,
    resolvePreferredRyveName,
} from "@/src/components/ryveClaim";

/**
 * Persisted per device (AsyncStorage) / per browser (localStorage on web):
 * set by the first OAT or Settings › Rewards tap, which shows the option C
 * explainer whatever the person then chooses.
 */
export const RYVE_EXPLAINER_SEEN_STORAGE_KEY = "ryveExplainerSeen";

/** Which Conduit identity a Ryve claim carries. */
export type RyveClaimSource = "local" | "hosted";

export interface SelectedRyveClaim {
    readonly source: RyveClaimSource;
    readonly claim: RyveClaimMaterial;
}

/** Explainer first-use flag; injectable so the lab and tests use their own. */
export interface RyveFirstUseStore {
    readonly hasSeen: () => Promise<boolean>;
    readonly markSeen: () => Promise<void>;
}

/**
 * AsyncStorage-backed first-use flag. A failed read shows the explainer
 * (harmless, truthful); a failed write may show it once more.
 */
export function createRyveFirstUseStore(
    key: string = RYVE_EXPLAINER_SEEN_STORAGE_KEY,
    storage: Pick<typeof AsyncStorage, "getItem" | "setItem"> = AsyncStorage,
): RyveFirstUseStore {
    return {
        hasSeen: async () => {
            try {
                return (await storage.getItem(key)) === "1";
            } catch {
                return false;
            }
        },
        markSeen: async () => {
            try {
                await storage.setItem(key, "1");
            } catch {
                // Not persisted: the explainer may show again next time.
            }
        },
    };
}

export const ryveFirstUseStore = createRyveFirstUseStore();

/** Hosted conduits with a Ryve claim, in snapshot order; the first is used. */
export function selectHostedRyveClaim(
    conduits: readonly { readonly ryve_claim?: RyveClaimMaterial }[],
): RyveClaimMaterial | undefined {
    return conduits.find((conduit) => conduit.ryve_claim)?.ryve_claim;
}

/** This device's station claim: its inproxy key pair (null if unavailable). */
export function localRyveClaim(
    keyPair: Ed25519KeyPair | null | undefined,
): RyveClaimMaterial | null {
    if (!keyPair?.privateKey || !keyPair.publicKey) return null;
    const key = keyPairToBase64nopad(keyPair);
    return key instanceof Error ? null : { version: 1, key };
}

/**
 * The one Conduit identity every Ryve entry (OAT, Settings › Rewards) claims
 * (, ):
 *
 * - Android: always this device's station (local key pair), the identity
 *   the station runs with, even when a hosted claim exists. Without a local
 *   key pair there is no claim; the hosted claim is never substituted.
 * - Web/iOS: no local station, so the account's hosted claim (first hosted
 *   conduit carrying one), or none.
 */
export function selectRyveClaim({
    platform,
    localClaim,
    hostedClaim,
}: {
    readonly platform: string;
    readonly localClaim: RyveClaimMaterial | null | undefined;
    readonly hostedClaim: RyveClaimMaterial | null | undefined;
}): SelectedRyveClaim | null {
    if (platform === "android")
        return localClaim ? { source: "local", claim: localClaim } : null;
    return hostedClaim ? { source: "hosted", claim: hostedClaim } : null;
}

/**
 * Deep link to Ryve's Conduits screen carrying `selected`; the station name
 * (local alias first, then the hosted default) is included when valid.
 * Throws if the claim material is malformed.
 */
export function buildRyveHandoffLink(
    selected: SelectedRyveClaim,
    stationName: string | null | undefined,
): string {
    return buildRyveClaimDeepLink(
        selected.claim,
        resolvePreferredRyveName(stationName, selected.claim.default_name),
    );
}
