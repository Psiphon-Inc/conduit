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
import { ConduitStatus, ConduitsSnapshot } from "@/src/hosted/contracts";
import {
    CloudStationReadyTracker,
    INITIAL_CLOUD_STATION_READY_TRACKER,
    isCloudStationReady,
    observeCloudStationReadiness,
    takeCloudStationReadyAnnouncement,
} from "@/src/hosted/experience/cloudStationReady";

function snapshot(
    entitlement: string,
    ...statuses: ConduitStatus[]
): ConduitsSnapshot {
    return {
        entitlement: { status: entitlement },
        conduits: statuses.map((status, index) => ({
            conduit_id: `cond_${index}`,
            proxy_id: `proxy_${index}`,
            status,
        })),
    };
}

const NOTHING = snapshot("inactive");
const PROVISIONING = snapshot("active", "provisioning", "provisioning");
const HALF_READY = snapshot("active", "active", "provisioning");
const READY = snapshot("active", "active", "active");

/** Runs observations (null = signed out) and returns how many toasts showed. */
function run(
    steps: readonly (
        | {
              readonly account?: string | null;
              readonly snapshot: ConduitsSnapshot | null;
              readonly onHome?: boolean;
          }
        | { readonly onHome: boolean }
    )[],
    start: CloudStationReadyTracker = INITIAL_CLOUD_STATION_READY_TRACKER,
): { readonly toasts: number; readonly tracker: CloudStationReadyTracker } {
    let tracker = start;
    let account: string | null = "acc_1";
    let current: ConduitsSnapshot | null = null;
    let toasts = 0;
    for (const step of steps) {
        if ("snapshot" in step) {
            if (step.account !== undefined) account = step.account;
            current = step.snapshot;
        }
        tracker = observeCloudStationReadiness(tracker, {
            accountId: account,
            snapshot: current,
        });
        const taken = takeCloudStationReadyAnnouncement(
            tracker,
            step.onHome ?? true,
        );
        tracker = taken.tracker;
        if (taken.show) toasts += 1;
    }
    return { toasts, tracker };
}

describe("isCloudStationReady (Home's Cloud card condition)", () => {
    it.each([
        ["no conduits", false, NOTHING],
        ["provisioning", false, PROVISIONING],
        ["one active conduit", true, HALF_READY],
        ["all active", true, READY],
        ["active but expired", false, snapshot("expired", "active")],
        ["grace", true, snapshot("grace", "active")],
        [
            "canceled, not expired",
            true,
            snapshot("canceled_not_expired", "active"),
        ],
        ["suspended", false, snapshot("active", "suspended")],
    ])("%s → ready %s", (_name, ready, value) => {
        expect(isCloudStationReady(value)).toBe(ready);
    });
});

describe("Conduit Cloud is on: observed transitions only", () => {
    it("announces exactly once when an observed station becomes ready", () => {
        expect(
            run([
                { snapshot: NOTHING },
                { snapshot: PROVISIONING },
                { snapshot: HALF_READY },
                { snapshot: READY },
                { snapshot: READY },
            ]).toasts,
        ).toBe(1);
    });

    it("purchase success alone (entitlement confirmed, station provisioning) is not ready", () => {
        expect(
            run([
                { snapshot: NOTHING },
                { snapshot: snapshot("active") },
                { snapshot: PROVISIONING },
                { snapshot: PROVISIONING },
            ]).toasts,
        ).toBe(0);
    });

    it("an unconfirmed activation timeout (snapshot unchanged) is not ready", () => {
        expect(
            run([
                { snapshot: NOTHING },
                { snapshot: NOTHING },
                { snapshot: NOTHING },
            ]).toasts,
        ).toBe(0);
    });

    it("never announces a station already ready at launch or sign-in", () => {
        expect(run([{ snapshot: READY }, { snapshot: READY }]).toasts).toBe(0);
        // Nothing is known before the first snapshot of the session.
        expect(
            run([{ snapshot: null }, { snapshot: READY }, { snapshot: READY }])
                .toasts,
        ).toBe(0);
    });

    it("a relaunch (fresh owner) baselines an already-ready station", () => {
        const before = run([{ snapshot: PROVISIONING }, { snapshot: READY }]);
        expect(before.toasts).toBe(1);
        expect(run([{ snapshot: READY }, { snapshot: READY }]).toasts).toBe(0);
    });

    it("re-renders and refetches of an unchanged snapshot never repeat it", () => {
        const { tracker } = run([
            { snapshot: PROVISIONING },
            { snapshot: READY },
        ]);
        expect(
            run(
                [{ snapshot: READY }, { snapshot: READY }, { onHome: true }],
                tracker,
            ).toasts,
        ).toBe(0);
    });

    it("waits for Home, then shows once (leaving setup loses nothing)", () => {
        expect(
            run([
                { snapshot: PROVISIONING, onHome: false },
                { snapshot: READY, onHome: false },
                { onHome: false },
                { onHome: true },
                { onHome: true },
            ]).toasts,
        ).toBe(1);
    });

    it("withdraws an unshown announcement if the station is no longer ready", () => {
        expect(
            run([
                { snapshot: PROVISIONING, onHome: false },
                { snapshot: READY, onHome: false },
                { snapshot: PROVISIONING, onHome: false },
                { onHome: true },
            ]).toasts,
        ).toBe(0);
    });

    it("a station that goes down and comes back is a new observed transition", () => {
        expect(
            run([
                { snapshot: READY },
                { snapshot: snapshot("active", "provisioning") },
                { snapshot: READY },
            ]).toasts,
        ).toBe(1);
    });

    it("signing out or switching accounts starts over without announcing", () => {
        expect(
            run([
                { snapshot: PROVISIONING },
                { account: null, snapshot: null },
                { account: "acc_1", snapshot: READY },
            ]).toasts,
        ).toBe(0);
        expect(
            run([
                { snapshot: PROVISIONING },
                { account: "acc_2", snapshot: READY },
            ]).toasts,
        ).toBe(0);
    });
});
