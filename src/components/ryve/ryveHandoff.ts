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
import { ed25519 } from "@noble/curves/ed25519";
import { base64nopad, base64url } from "@scure/base";

import {
    type Ed25519KeyPair,
    keyPairToBase64nopad,
} from "@/src/common/cryptography";
import { isValidNickname, normalizeNickname } from "@/src/common/precis";
import {
    type RyveClaimMaterial,
    buildRyveClaimDeepLink,
    resolvePreferredRyveName,
} from "@/src/components/ryveClaim";
import { RYVE_CLAIM_DEEP_LINK } from "@/src/constants";

/**
 * Release gate for Ryve claim bundles (wire version 2,
 * `ryve-claim-bundles.md`). Default ON (the Ryve
 * release that reads version 2 is assumed to ship soon). A build with
 * `EXPO_PUBLIC_RYVE_CLAIM_BUNDLES=0` turns it OFF; any other value or none
 * leaves it ON. Receiver-first risk (accepted): Ryve builds
 * without the version 2 reader reject a 2–16 station bundle as invalid
 * (nothing is claimed), and `canOpenURL` cannot tell Ryve versions apart.
 * OFF: the single-station version 1 claim (Android: this device's station;
 * web/iOS: the first hosted claim), never a downgrade of a bundle.
 */
export const RYVE_CLAIM_BUNDLES_ENABLED =
    process.env.EXPO_PUBLIC_RYVE_CLAIM_BUNDLES !== "0";

/** The release gate as the Ryve owner reads it (one place to stub in tests). */
export function ryveClaimBundlesEnabled(): boolean {
    return RYVE_CLAIM_BUNDLES_ENABLED;
}

/** Ryve accepts at most 16 stations per bundle. */
export const RYVE_CLAIM_BUNDLE_MAX_STATIONS = 16;

/** Where a claimed station runs (display only in Ryve). */
export type RyveClaimSource = "local" | "hosted";

/** Every hosted conduit's Ryve claim in one snapshot, in snapshot order. */
export function selectHostedRyveClaims(
    conduits: readonly { readonly ryve_claim?: RyveClaimMaterial }[],
): readonly RyveClaimMaterial[] {
    return conduits.flatMap((conduit) =>
        conduit.ryve_claim ? [conduit.ryve_claim] : [],
    );
}

/**
 * Whether the hosted claims in a snapshot can be planned from: `ready`
 * (loaded, or no hosted account: nothing to load), `loading` (the session is
 * still being restored, or a signed-in account's conduits have not arrived)
 * or `error` (signed in, but the conduits could not be loaded: a failed
 * fetch or offline, with nothing loaded earlier). An empty list only means
 * "no hosted claim" when `ready`.
 */
export type HostedRyveClaimsStatus = "ready" | "loading" | "error";

export function selectHostedRyveClaimsStatus({
    initialSessionResolved,
    signedIn,
    snapshotLoaded,
    loadFailed,
    offline,
}: {
    readonly initialSessionResolved: boolean;
    readonly signedIn: boolean;
    readonly snapshotLoaded: boolean;
    readonly loadFailed: boolean;
    readonly offline: boolean;
}): HostedRyveClaimsStatus {
    if (snapshotLoaded) return "ready";
    if (!initialSessionResolved) return "loading";
    if (!signedIn) return "ready";
    return loadFailed || offline ? "error" : "loading";
}

/** The hosted claims a Ryve handoff plans from, as of one moment. */
export interface HostedRyveClaimsSnapshot {
    readonly claims: readonly RyveClaimMaterial[];
    readonly status: HostedRyveClaimsStatus;
    /** Changes whenever `status` changes (and only then). */
    readonly statusVersion: number;
    /** Fetches the hosted claims again; rejects when it cannot. */
    readonly refresh?: () => Promise<void>;
}

/**
 * Live hosted claims, readable and subscribable outside React. Owned by
 * `ConduitActionsProvider`, so an open Ryve modal keeps following it after
 * the control that opened it unmounts (for example a route change under
 * the modal).
 */
export interface HostedRyveClaimsSource {
    readonly getSnapshot: () => HostedRyveClaimsSnapshot;
    readonly subscribe: (listener: () => void) => () => void;
}

export interface HostedRyveClaimsStore extends HostedRyveClaimsSource {
    /**
     * Replaces the snapshot and notifies subscribers, unless nothing changed
     * (same claims list, status and refresh).
     */
    readonly publish: (next: {
        readonly claims: readonly RyveClaimMaterial[];
        readonly status: HostedRyveClaimsStatus;
        readonly refresh?: () => Promise<void>;
    }) => void;
}

const NO_HOSTED_CLAIMS: readonly RyveClaimMaterial[] = [];

export function createHostedRyveClaimsStore(
    initial: {
        readonly claims?: readonly RyveClaimMaterial[];
        readonly status?: HostedRyveClaimsStatus;
        readonly refresh?: () => Promise<void>;
    } = {},
): HostedRyveClaimsStore {
    let snapshot: HostedRyveClaimsSnapshot = {
        claims: initial.claims ?? NO_HOSTED_CLAIMS,
        status: initial.status ?? "ready",
        statusVersion: 0,
        refresh: initial.refresh,
    };
    const listeners = new Set<() => void>();
    return {
        getSnapshot: () => snapshot,
        subscribe: (listener) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        publish: (next) => {
            if (
                next.claims === snapshot.claims &&
                next.status === snapshot.status &&
                next.refresh === snapshot.refresh
            )
                return;
            snapshot = {
                claims: next.claims,
                status: next.status,
                statusVersion:
                    snapshot.statusVersion +
                    (next.status === snapshot.status ? 0 : 1),
                refresh: next.refresh,
            };
            for (const listener of [...listeners]) listener();
        },
    };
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
 * The station identity (base64 Ed25519 public key) of an 86-character key,
 * or null unless it is exactly 64 bytes of unpadded standard base64 with
 * zero trailing bits whose seed derives the supplied public half — the
 * checks Ryve applies before accepting any station.
 */
export function ryveStationIdentity(key: string): string | null {
    if (key.length !== 86 || !/^[A-Za-z0-9+/]+$/.test(key)) return null;
    try {
        const bytes = base64nopad.decode(key);
        if (bytes.length !== 64 || base64nopad.encode(bytes) !== key)
            return null;
        const derived = ed25519.getPublicKey(bytes.slice(0, 32));
        const supplied = bytes.slice(32);
        if (base64nopad.encode(derived) !== base64nopad.encode(supplied))
            return null;
        return base64nopad.encode(supplied);
    } catch {
        return null;
    }
}

/**
 * A name Ryve keeps (its nickname policy: PRECIS nickname normalization,
 * 3–32 letters, digits, marks, `-`, `.`, `_` and spaces, no reserved names;
 * unlike Conduit's policy no apostrophe), else undefined so it is omitted.
 */
export function ryveNickname(
    candidate: string | null | undefined,
): string | undefined {
    if (!candidate) return undefined;
    const normalized = normalizeNickname(candidate);
    if (normalized.includes("'")) return undefined;
    return isValidNickname(normalized) ? normalized : undefined;
}

interface RyveStation {
    readonly source: RyveClaimSource;
    readonly claim: RyveClaimMaterial;
    /** The station identity Ryve stores (`ryveStationIdentity`). */
    readonly identity: string;
}

/**
 * The stations one claim covers, before any claim status is applied:
 * Android: this device's station first, then hosted claims (gate ON); gate
 * OFF: the first only. Deduplicated by identity (first wins).
 */
type RyveStationSelection =
    | { readonly kind: "stations"; readonly stations: readonly RyveStation[] }
    | { readonly kind: "unavailable" }
    | { readonly kind: "invalid" };

function selectRyveStations({
    platform,
    localClaim,
    hostedClaims,
    bundles,
}: {
    readonly platform: string;
    readonly localClaim: RyveClaimMaterial | null | undefined;
    readonly hostedClaims: readonly RyveClaimMaterial[];
    readonly bundles: boolean;
}): RyveStationSelection {
    const android = platform === "android";
    if (android && !localClaim) return { kind: "unavailable" };
    const candidates = [
        ...(android && localClaim
            ? [{ source: "local" as const, claim: localClaim }]
            : []),
        ...hostedClaims.map((claim) => ({ source: "hosted" as const, claim })),
    ];
    const considered = bundles ? candidates : candidates.slice(0, 1);
    const stations: RyveStation[] = [];
    for (const station of considered) {
        const identity = ryveStationIdentity(station.claim.key);
        if (!identity) return { kind: "invalid" };
        if (stations.some((kept) => kept.identity === identity)) continue;
        stations.push({ ...station, identity });
    }
    return { kind: "stations", stations };
}

/**
 * The identities of the stations a claim from this snapshot covers (the
 * same set `planRyveClaim` hands over, before claim status), or null when
 * no claim can be planned (no local identity on Android, a malformed key).
 */
export function ryveClaimStationIdentities(options: {
    readonly platform: string;
    readonly localClaim: RyveClaimMaterial | null | undefined;
    readonly hostedClaims: readonly RyveClaimMaterial[];
    readonly bundles?: boolean;
}): readonly string[] | null {
    const selection = selectRyveStations({
        ...options,
        bundles: options.bundles ?? ryveClaimBundlesEnabled(),
    });
    return selection.kind === "stations"
        ? selection.stations.map((station) => station.identity)
        : null;
}

/** What one OAT / Rewards tap hands to Ryve, from one snapshot. */
export type RyveClaimPlan =
    | {
          readonly kind: "link";
          /** The same string is opened and encoded as QR content. */
          readonly link: string;
          readonly version: 1 | 2;
          readonly stationCount: number;
          /**
           * Eligible stations left out because Ryve on this device reports
           * them claimed (absent when none were).
           */
          readonly alreadyClaimed?: number;
      }
    /** Every eligible station is already claimed in Ryve on this device. */
    | { readonly kind: "claimed"; readonly stationCount: number }
    /** Web/iOS: no hosted claim to hand over. */
    | { readonly kind: "none" }
    /** Android: this device's station identity is not available. */
    | { readonly kind: "unavailable" }
    /** A claim's key material is malformed; nothing is sent. */
    | { readonly kind: "invalid" }
    /** More eligible stations than one bundle holds; nothing is sent. */
    | { readonly kind: "too-many"; readonly count: number };

/**
 * The one claim every Ryve entry (OAT, Settings › Rewards) hands over
 * (claimed identity set), from one snapshot.
 *
 * Gate OFF (`bundles: false`, `EXPO_PUBLIC_RYVE_CLAIM_BUNDLES=0`): one
 * station, wire version 1.
 * Android: this device's station (local key pair), even when hosted claims
 * exist; web/iOS: the first hosted claim. Named by the local alias, then the
 * hosted default name (unchanged v1 naming).
 *
 * Gate ON: exactly all eligible acknowledged stations — Android: this
 * device's station plus every hosted conduit carrying a claim; web/iOS:
 * every hosted claim — deduplicated by derived public key (first wins,
 * local first). One station keeps the version 1 link (readable by every
 * Ryve build, nothing dropped); 2–16 make a version 2 bundle with names
 * only where Ryve keeps them; more than 16 is `too-many` (never truncated).
 *
 * Android without a local key pair is `unavailable` in both modes: the
 * device's own station would otherwise be silently missing. Any malformed
 * key is `invalid` rather than silently dropped.
 *
 * `claimed` (Android, from Ryve's claim status report on this device):
 * identities already claimed are left out. All of them claimed is
 * `claimed` (nothing to hand over); some is a claim of the rest, with
 * `alreadyClaimed` counting the ones left out. The limit of 16 applies to
 * what is handed over.
 */
export function planRyveClaim({
    platform,
    localClaim,
    hostedClaims,
    stationName,
    bundles = ryveClaimBundlesEnabled(),
    claimed,
}: {
    readonly platform: string;
    readonly localClaim: RyveClaimMaterial | null | undefined;
    readonly hostedClaims: readonly RyveClaimMaterial[];
    readonly stationName: string | null | undefined;
    readonly bundles?: boolean;
    readonly claimed?: ReadonlySet<string>;
}): RyveClaimPlan {
    const selection = selectRyveStations({
        platform,
        localClaim,
        hostedClaims,
        bundles,
    });
    if (selection.kind !== "stations") return { kind: selection.kind };
    const eligible = selection.stations;
    if (eligible.length === 0) return { kind: "none" };
    const stations = claimed
        ? eligible.filter((station) => !claimed.has(station.identity))
        : eligible;
    if (stations.length === 0)
        return { kind: "claimed", stationCount: eligible.length };
    const alreadyClaimed = eligible.length - stations.length;
    const omitted = alreadyClaimed > 0 ? { alreadyClaimed } : {};
    if (stations.length > RYVE_CLAIM_BUNDLE_MAX_STATIONS)
        return { kind: "too-many", count: stations.length };
    try {
        if (stations.length === 1) {
            const only = stations[0];
            // Android: a lone Cloud station (the rest already claimed) keeps
            // its own name, never this phone's alias. Web/iOS keep the v1
            // naming (alias, then the hosted default name).
            const name =
                only.source === "hosted" && platform === "android"
                    ? resolvePreferredRyveName(only.claim.default_name)
                    : resolvePreferredRyveName(
                          stationName,
                          only.claim.default_name,
                      );
            return {
                kind: "link",
                link: buildRyveClaimDeepLink(only.claim, name),
                version: 1,
                stationCount: 1,
                ...omitted,
            };
        }
        return {
            kind: "link",
            link: buildRyveClaimBundleLink(
                stations.map((station) => ({
                    source: station.source,
                    key: station.claim.key,
                    name: ryveNickname(
                        station.source === "local"
                            ? stationName
                            : station.claim.default_name,
                    ),
                })),
            ),
            version: 2,
            stationCount: stations.length,
            ...omitted,
        };
    } catch {
        return { kind: "invalid" };
    }
}

/**
 * Version 2 claim bundle link: compact JSON
 * `{"version":2,"data":{"stations":[{"source","key","name"?}]}}`, UTF-8,
 * padded base64url, exact destination, one `claim` parameter. Never log or
 * persist the claim link.
 */
export function buildRyveClaimBundleLink(
    stations: readonly {
        readonly source: RyveClaimSource;
        readonly key: string;
        readonly name?: string;
    }[],
): string {
    if (stations.length < 1 || stations.length > RYVE_CLAIM_BUNDLE_MAX_STATIONS)
        throw new Error("A claim bundle holds 1 to 16 stations");
    const payload = {
        version: 2,
        data: {
            // JSON.stringify drops an undefined `name`.
            stations: stations.map(({ source, key, name }) => ({
                source,
                key,
                name: name || undefined,
            })),
        },
    };
    return `${RYVE_CLAIM_DEEP_LINK}${base64url.encode(new TextEncoder().encode(JSON.stringify(payload)))}`;
}
