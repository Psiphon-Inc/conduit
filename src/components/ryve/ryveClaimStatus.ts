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
import { z } from "zod";

import { ryveStationIdentity } from "@/src/components/ryve/ryveHandoff";
import { type RyveClaimMaterial } from "@/src/components/ryveClaim";

/**
 * Ryve's claim status report for this device's stations (Android): Ryve
 * calls `IConduitStateService.reportClaimStatus` with the station keys it
 * checked against the account signed in to Ryve and the subset that
 * account has claimed. The native module stores the last one and forwards
 * each new one (`getRyveClaimStatus`, `ryveClaimStatus` events).
 */
export interface RyveClaimReport {
    readonly checked: ReadonlySet<string>;
    readonly claimed: ReadonlySet<string>;
    /** When the native module accepted it (ms since the epoch). */
    readonly receivedAt: number;
}

/** Most keys a report lists (the native module's cap). */
export const RYVE_CLAIM_REPORT_MAX_KEYS = 64;

const StationPublicKeySchema = z
    .string()
    .refine((value) => normalizeStationPublicKey(value) === value);

const StoredRyveClaimReportSchema = z
    .object({
        schema: z.literal(1),
        checked: z
            .array(StationPublicKeySchema)
            .max(RYVE_CLAIM_REPORT_MAX_KEYS),
        claimed: z
            .array(StationPublicKeySchema)
            .max(RYVE_CLAIM_REPORT_MAX_KEYS),
        receivedAt: z.number().int().nonnegative(),
    })
    .refine(({ checked, claimed }) =>
        claimed.every((key) => checked.includes(key)),
    );

/**
 * The stored report the native module returns, or null (none, an unknown
 * schema, or malformed).
 */
export function parseRyveClaimReport(
    json: string | null | undefined,
): RyveClaimReport | null {
    if (!json) return null;
    let value: unknown;
    try {
        value = JSON.parse(json);
    } catch {
        return null;
    }
    const parsed = StoredRyveClaimReportSchema.safeParse(value);
    if (!parsed.success) return null;
    return {
        checked: new Set(parsed.data.checked),
        claimed: new Set(parsed.data.claimed),
        receivedAt: parsed.data.receivedAt,
    };
}

/**
 * A 32-byte station public key in the encoding Ryve stores (standard
 * base64, no padding), from standard or URL-safe base64 with or without
 * padding; null for anything else.
 */
export function normalizeStationPublicKey(value: string): string | null {
    const unpadded = value.replace(/=+$/, "");
    if (!/^[A-Za-z0-9+/_-]{43}$/.test(unpadded)) return null;
    const standard = unpadded.replace(/-/g, "+").replace(/_/g, "/");
    try {
        const bytes = base64nopad.decode(standard);
        if (bytes.length !== 32) return null;
        const canonical = base64nopad.encode(bytes);
        return canonical === standard ? canonical : null;
    } catch {
        return null;
    }
}

/**
 * The public keys of the hosted conduits a claim can include (those
 * carrying a Ryve claim), for `fetchStationPublicKeys`: each conduit's
 * `inproxy_public_key`, else the identity its claim key carries. Distinct,
 * in snapshot order.
 */
export function hostedStationPublicKeys(
    conduits: readonly {
        readonly inproxy_public_key?: string;
        readonly ryve_claim?: RyveClaimMaterial;
    }[],
): readonly string[] {
    const keys: string[] = [];
    for (const conduit of conduits) {
        if (!conduit.ryve_claim) continue;
        const key =
            (conduit.inproxy_public_key
                ? normalizeStationPublicKey(conduit.inproxy_public_key)
                : null) ?? ryveStationIdentity(conduit.ryve_claim.key);
        if (key && !keys.includes(key)) keys.push(key);
        if (keys.length === RYVE_CLAIM_REPORT_MAX_KEYS) break;
    }
    return keys;
}

/** What the last report says about one station. */
export type RyveStationClaimStatus = "claimed" | "unclaimed" | "unknown";

/** The claim status inputs as of one moment. */
export interface RyveClaimStatusSnapshot {
    /** The last report, or null when Ryve never sent one. */
    readonly report: RyveClaimReport | null;
    /** Android install detection (`canOpenURL`); null until checked. */
    readonly ryveInstalled: boolean | null;
    /**
     * E2E builds only: an injected report stands in for Ryve being
     * installed, so the claimed states can be tested without it.
     */
    readonly assumeRyveInstalled: boolean;
}

/** A report only counts on Android, and only while Ryve is installed. */
export function honoursRyveClaimReport(
    platform: string,
    ryveInstalled: boolean | null,
    snapshot: RyveClaimStatusSnapshot,
): boolean {
    return (
        platform === "android" &&
        snapshot.report != null &&
        (ryveInstalled === true || snapshot.assumeRyveInstalled)
    );
}

/**
 * `claimed` when the last report lists the key as claimed, `unclaimed` when
 * it was checked but not claimed, `unknown` otherwise: no report, a key the
 * report does not cover (a reset key, a new Cloud station), Ryve not
 * installed, or a platform without a channel to Ryve (iOS, web).
 */
export function ryveStationClaimStatus(
    identity: string,
    platform: string,
    ryveInstalled: boolean | null,
    snapshot: RyveClaimStatusSnapshot,
): RyveStationClaimStatus {
    const report = snapshot.report;
    if (!report || !honoursRyveClaimReport(platform, ryveInstalled, snapshot))
        return "unknown";
    if (report.claimed.has(identity)) return "claimed";
    if (report.checked.has(identity)) return "unclaimed";
    return "unknown";
}

/** How many of `identities` are known claimed. */
export function countClaimedRyveStations(
    identities: readonly string[],
    platform: string,
    snapshot: RyveClaimStatusSnapshot,
): number {
    return identities.filter(
        (identity) =>
            ryveStationClaimStatus(
                identity,
                platform,
                snapshot.ryveInstalled,
                snapshot,
            ) === "claimed",
    ).length;
}

/** Live claim status, readable and subscribable outside React. */
export interface RyveClaimStatusSource {
    readonly getSnapshot: () => RyveClaimStatusSnapshot;
    readonly subscribe: (listener: () => void) => () => void;
}

export interface RyveClaimStatusStore extends RyveClaimStatusSource {
    /** Merges `next` into the snapshot and notifies when anything changed. */
    readonly publish: (next: Partial<RyveClaimStatusSnapshot>) => void;
}

const EMPTY_SNAPSHOT: RyveClaimStatusSnapshot = {
    report: null,
    ryveInstalled: null,
    assumeRyveInstalled: false,
};

export function createRyveClaimStatusStore(
    initial: Partial<RyveClaimStatusSnapshot> = {},
): RyveClaimStatusStore {
    let snapshot: RyveClaimStatusSnapshot = { ...EMPTY_SNAPSHOT, ...initial };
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
            const merged = { ...snapshot, ...next };
            if (
                merged.report === snapshot.report &&
                merged.ryveInstalled === snapshot.ryveInstalled &&
                merged.assumeRyveInstalled === snapshot.assumeRyveInstalled
            )
                return;
            snapshot = merged;
            for (const listener of [...listeners]) listener();
        },
    };
}

/** No report, ever (web, iOS, tests that do not exercise claim status). */
export const NO_RYVE_CLAIM_STATUS: RyveClaimStatusSource = {
    getSnapshot: () => EMPTY_SNAPSHOT,
    subscribe: () => () => {},
};

/**
 * The report an E2E build injects for `kind`, through the native
 * validation path: `claimed` claims every station, `partial` every station
 * but the last, `unclaimed` none, and `unknown` checks none.
 */
export function e2eRyveClaimReport(
    kind: "claimed" | "partial" | "unclaimed" | "unknown",
    identities: readonly string[],
): string {
    const checked = kind === "unknown" ? [] : [...identities];
    const claimed =
        kind === "claimed"
            ? checked
            : kind === "partial"
              ? checked.slice(0, Math.max(0, checked.length - 1))
              : [];
    return JSON.stringify({ schema: 1, checked, claimed });
}
