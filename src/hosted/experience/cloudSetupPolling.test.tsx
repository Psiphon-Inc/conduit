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
import { ReactTestRenderer, act, create } from "react-test-renderer";

import type { ConduitStatus, ConduitsSnapshot } from "@/src/hosted/contracts";
import {
    CLOUD_SETUP_POLL_WINDOW_MS,
    useCloudSetupPollingWindow,
} from "@/src/hosted/experience/cloudSetupPolling";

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

const WAITING_EMPTY = snapshot("active");
const PROVISIONING = snapshot("active", "provisioning");

let latest: boolean | null = null;
function Probe(props: {
    snapshot: ConduitsSnapshot | null;
    appIsActive: boolean;
}) {
    latest = useCloudSetupPollingWindow(props);
    return null;
}

let renderer: ReactTestRenderer | null = null;
async function render(props: {
    snapshot: ConduitsSnapshot | null;
    appIsActive: boolean;
}) {
    await act(async () => {
        if (renderer) renderer.update(<Probe {...props} />);
        else renderer = create(<Probe {...props} />);
    });
}
async function advance(ms: number) {
    await act(async () => {
        jest.advanceTimersByTime(ms);
    });
}

beforeEach(() => {
    jest.useFakeTimers();
    latest = null;
});
afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = null;
    jest.useRealTimers();
});

describe("Cloud setup polling window", () => {
    it("polls while waiting in the foreground and stops after 30 min without change", async () => {
        expect(CLOUD_SETUP_POLL_WINDOW_MS).toBe(30 * 60_000);
        await render({ snapshot: WAITING_EMPTY, appIsActive: true });
        expect(latest).toBe(true);
        await advance(CLOUD_SETUP_POLL_WINDOW_MS - 1);
        expect(latest).toBe(true);
        // Equal refetched snapshots are not a change.
        await render({ snapshot: snapshot("active"), appIsActive: true });
        await advance(1);
        expect(latest).toBe(false);
    });

    it("a snapshot change opens a new window", async () => {
        await render({ snapshot: WAITING_EMPTY, appIsActive: true });
        await advance(CLOUD_SETUP_POLL_WINDOW_MS - 1000);
        await render({ snapshot: PROVISIONING, appIsActive: true });
        await advance(CLOUD_SETUP_POLL_WINDOW_MS - 1000);
        expect(latest).toBe(true);
        await advance(1000);
        expect(latest).toBe(false);
    });

    it("pauses in the background and resumes with a fresh window on foreground", async () => {
        await render({ snapshot: PROVISIONING, appIsActive: true });
        await advance(CLOUD_SETUP_POLL_WINDOW_MS);
        expect(latest).toBe(false);
        await render({ snapshot: PROVISIONING, appIsActive: false });
        expect(latest).toBe(false);
        await advance(CLOUD_SETUP_POLL_WINDOW_MS * 2);
        await render({ snapshot: PROVISIONING, appIsActive: true });
        expect(latest).toBe(true);
        await advance(CLOUD_SETUP_POLL_WINDOW_MS - 1);
        expect(latest).toBe(true);
    });

    it("has no window outside the waiting phase (ready, signed out, no entitlement)", async () => {
        for (const value of [
            snapshot("active", "active"),
            null,
            snapshot("inactive"),
        ]) {
            await render({ snapshot: value, appIsActive: true });
            await advance(CLOUD_SETUP_POLL_WINDOW_MS * 2);
            // Never expires; the query ignores it outside the waiting phase.
            expect(latest).toBe(true);
        }
    });
});
