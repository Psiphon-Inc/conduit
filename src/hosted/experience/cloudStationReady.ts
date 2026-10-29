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
import { ConduitsSnapshot } from "@/src/hosted/contracts";
import {
    isEntitlementAllowed,
    normalizeHostedEntitlementStatus,
} from "@/src/hosted/experience/stateMachine";

/**
 * The account's Cloud station is ready when the hosted conduits snapshot
 * (the provider's conduits query, the existing status owner) has an allowed
 * entitlement and at least one `active` conduit — the same condition that
 * shows Home's Cloud card (`hasHostedSession && entitlementAllowed &&
 * hasActiveHostedConduit`). Purchase success and the activation window's
 * entitlement confirmation say nothing about the station itself.
 */
export function isCloudStationReady(snapshot: ConduitsSnapshot): boolean {
    return (
        isEntitlementAllowed(
            normalizeHostedEntitlementStatus(snapshot.entitlement.status),
        ) && snapshot.conduits.some((conduit) => conduit.status === "active")
    );
}

/**
 * Waiting for a Cloud station: the entitlement is allowed but no conduit is
 * `active` yet — including a snapshot with zero conduits, which carries no
 * HCB `poll_after_seconds`. Polling during this phase is what lets the
 * ready transition be observed (`resolveConduitsRefetchInterval`).
 */
export function isAwaitingCloudStation(snapshot: ConduitsSnapshot): boolean {
    return (
        isEntitlementAllowed(
            normalizeHostedEntitlementStatus(snapshot.entitlement.status),
        ) && !snapshot.conduits.some((conduit) => conduit.status === "active")
    );
}

/**
 * “Conduit Cloud is on” announcement state, one per mounted owner.
 * `ready` is the last *observed* readiness of `accountId`'s Cloud station,
 * `null` until a snapshot for that account has been seen (the baseline: a
 * station already ready at launch or sign-in is never announced). `pending`
 * is an observed not-ready → ready transition that has not been shown yet.
 */
export interface CloudStationReadyTracker {
    readonly accountId: string | null;
    readonly ready: boolean | null;
    readonly pending: boolean;
}

export const INITIAL_CLOUD_STATION_READY_TRACKER: CloudStationReadyTracker = {
    accountId: null,
    ready: null,
    pending: false,
};

/**
 * Folds one observation into the tracker. No account (signed out) or a
 * different account starts over. Without a snapshot nothing is known, so the
 * last observation stands. Only not-ready → ready raises `pending`; becoming
 * not-ready again withdraws an unshown announcement (it would no longer be
 * true). Pure and idempotent for repeated equal observations, so re-renders
 * and refetches of an unchanged snapshot never announce twice.
 */
export function observeCloudStationReadiness(
    tracker: CloudStationReadyTracker,
    observation: {
        readonly accountId: string | null;
        readonly snapshot: ConduitsSnapshot | null;
    },
): CloudStationReadyTracker {
    const base =
        observation.accountId === tracker.accountId
            ? tracker
            : {
                  ...INITIAL_CLOUD_STATION_READY_TRACKER,
                  accountId: observation.accountId,
              };
    if (observation.accountId === null || observation.snapshot === null) {
        return base;
    }
    const ready = isCloudStationReady(observation.snapshot);
    if (base.ready === null) {
        return { ...base, ready, pending: false };
    }
    if (!ready) {
        return { ...base, ready, pending: false };
    }
    return { ...base, ready, pending: base.pending || base.ready === false };
}

/**
 * Shows a pending announcement only on Home (“We'll let you know on Home”),
 * exactly once; elsewhere it waits until Home is the current screen.
 */
export function takeCloudStationReadyAnnouncement(
    tracker: CloudStationReadyTracker,
    onHome: boolean,
): { readonly tracker: CloudStationReadyTracker; readonly show: boolean } {
    if (!tracker.pending || !onHome) return { tracker, show: false };
    return { tracker: { ...tracker, pending: false }, show: true };
}
