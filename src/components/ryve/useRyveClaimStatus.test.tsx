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
import { base64nopad } from "@scure/base";
import { AppState, type AppStateStatus } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { type RyveClaimStatusStore } from "@/src/components/ryve/ryveClaimStatus";
import {
    type RyveClaimStatusNative,
    getRyveClaimStatusNative,
} from "@/src/components/ryve/ryveClaimStatusNative";
import { ryveStationIdentity } from "@/src/components/ryve/ryveHandoff";
import {
    type RyveClaimStatusOwnerOptions,
    useRyveClaimStatusOwner,
} from "@/src/components/ryve/useRyveClaimStatus";
import { type ConduitView } from "@/src/hosted/contracts";

// Synthetic keys from fixed seeds; not real station keys.
const key = (fill: number) => base64nopad.encode(new Uint8Array(32).fill(fill));
const A = key(0x11);
const B = key(0x22);
function conduit(seedByte: number): ConduitView {
    const seed = new Uint8Array(32).fill(seedByte);
    return {
        conduit_id: `conduit-${seedByte}`,
        proxy_id: `proxy-${seedByte}`,
        status: "active",
        ryve_claim: {
            version: 1,
            key: base64nopad.encode(
                new Uint8Array([...seed, ...ed25519.getPublicKey(seed)]),
            ),
        },
    };
}
const C1 = conduit(4);
const C2 = conduit(5);
const K1 = ryveStationIdentity(C1.ryve_claim!.key)!;
const K2 = ryveStationIdentity(C2.ryve_claim!.key)!;

function fakeNative(initial: string | null = null) {
    let stored = initial;
    const listeners = new Set<(json: string) => void>();
    const pushed: string[][] = [];
    const native: RyveClaimStatusNative & {
        pushed: string[][];
        reads: number;
        send: (json: string) => void;
    } = {
        pushed,
        reads: 0,
        readStatus: jest.fn(async () => {
            native.reads++;
            return stored;
        }),
        addStatusListener: (listener) => {
            listeners.add(listener);
            return { remove: () => listeners.delete(listener) };
        },
        setHostedStationPublicKeys: jest.fn(async (keys) => {
            pushed.push([...keys]);
        }),
        injectStatusForTesting: jest.fn(async () => {}),
        send: (json: string) => {
            stored = json;
            for (const listener of [...listeners]) listener(json);
        },
    };
    return native;
}

const stored = (checked: string[], claimed: string[]) =>
    JSON.stringify({ schema: 1, checked, claimed, receivedAt: 1 });

const SIGNED_OUT = {
    initialSessionResolved: true,
    accountId: null,
    snapshotLoaded: false,
    conduits: [],
} as const;

async function mount(options: RyveClaimStatusOwnerOptions) {
    let store: RyveClaimStatusStore | undefined;
    function Owner(props: RyveClaimStatusOwnerOptions) {
        store = useRyveClaimStatusOwner(props);
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(<Owner {...options} />);
    });
    const mounted = renderer!;
    return {
        get store() {
            return store!;
        },
        async update(next: RyveClaimStatusOwnerOptions) {
            await act(async () => mounted.update(<Owner {...next} />));
        },
        async dispose() {
            await act(async () => mounted.unmount());
        },
    };
}

let appStateListeners: ((state: AppStateStatus) => void)[] = [];
beforeEach(() => {
    appStateListeners = [];
    jest.spyOn(AppState, "addEventListener").mockImplementation(
        (_type, listener) => {
            appStateListeners.push(listener as (s: AppStateStatus) => void);
            return { remove: () => {} } as ReturnType<
                typeof AppState.addEventListener
            >;
        },
    );
});
afterEach(() => jest.restoreAllMocks());

test("reads the stored report on start, follows new reports and re-reads on foreground", async () => {
    const native = fakeNative(stored([A, B], [A]));
    let installed = true;
    const h = await mount({
        hosted: SIGNED_OUT,
        platform: "android",
        native,
        canOpenRyve: async () => installed,
    });
    try {
        expect(h.store.getSnapshot().report?.claimed).toEqual(new Set([A]));
        expect(h.store.getSnapshot().ryveInstalled).toBe(true);

        await act(async () => native.send(stored([A, B], [A, B])));
        expect(h.store.getSnapshot().report?.claimed).toEqual(new Set([A, B]));

        // Ryve was uninstalled while Conduit was in the background.
        installed = false;
        const reads = native.reads;
        await act(async () => {
            for (const listener of appStateListeners) listener("active");
        });
        expect(native.reads).toBe(reads + 1);
        expect(h.store.getSnapshot().ryveInstalled).toBe(false);

        // A malformed stored report reads as none.
        await act(async () => native.send("{"));
        expect(h.store.getSnapshot().report).toBeNull();
    } finally {
        await h.dispose();
    }
});

test("a stored-status read that resolves after a newer report is dropped", async () => {
    // Every read waits until released, in any order.
    const pending: ((json: string | null) => void)[] = [];
    const native = {
        ...fakeNative(stored([A, B], [A])),
        readStatus: jest.fn(
            () =>
                new Promise<string | null>((resolve) => {
                    pending.push(resolve);
                }),
        ),
    };
    const h = await mount({
        hosted: SIGNED_OUT,
        platform: "android",
        native,
        canOpenRyve: async () => true,
    });
    try {
        // The start-up read is outstanding when Ryve reports.
        expect(pending).toHaveLength(1);
        await act(async () => native.send(stored([A, B], [A, B])));
        expect(h.store.getSnapshot().report?.claimed).toEqual(new Set([A, B]));
        await act(async () => pending[0](stored([A, B], [A])));
        expect(h.store.getSnapshot().report?.claimed).toEqual(new Set([A, B]));

        // Two foreground reads: the older one resolving last is dropped too.
        await act(async () => {
            for (const listener of appStateListeners) listener("active");
            for (const listener of appStateListeners) listener("active");
        });
        expect(pending).toHaveLength(3);
        await act(async () => pending[2](stored([A, B], [])));
        expect(h.store.getSnapshot().report?.claimed).toEqual(new Set());
        await act(async () => pending[1](stored([A, B], [B])));
        expect(h.store.getSnapshot().report?.claimed).toEqual(new Set());
    } finally {
        await h.dispose();
    }
});

test("an older install check resolving last does not overwrite a newer one", async () => {
    const checks: ((installed: boolean) => void)[] = [];
    const h = await mount({
        hosted: SIGNED_OUT,
        platform: "android",
        native: fakeNative(),
        canOpenRyve: () =>
            new Promise<boolean>((resolve) => {
                checks.push(resolve);
            }),
    });
    try {
        await act(async () => {
            for (const listener of appStateListeners) listener("active");
        });
        expect(checks).toHaveLength(2);
        await act(async () => checks[1](false));
        await act(async () => checks[0](true));
        expect(h.store.getSnapshot().ryveInstalled).toBe(false);
    } finally {
        await h.dispose();
    }
});

test("web and iOS: no channel to Ryve, nothing native is called", async () => {
    expect(getRyveClaimStatusNative("web")).toBeNull();
    expect(getRyveClaimStatusNative("ios")).toBeNull();
    for (const platform of ["web", "ios"]) {
        const h = await mount({
            hosted: {
                ...SIGNED_OUT,
                accountId: "acct",
                snapshotLoaded: true,
                conduits: [C1],
            },
            platform,
        });
        try {
            expect(h.store.getSnapshot()).toEqual({
                report: null,
                ryveInstalled: null,
                assumeRyveInstalled: false,
            });
        } finally {
            await h.dispose();
        }
    }
});

describe("Cloud station keys for fetchStationPublicKeys", () => {
    test("nothing before the stored session resolves; none signed out", async () => {
        const native = fakeNative();
        const options = {
            platform: "android",
            native,
            canOpenRyve: async () => false,
        };
        const h = await mount({
            ...options,
            hosted: { ...SIGNED_OUT, initialSessionResolved: false },
        });
        try {
            expect(native.pushed).toEqual([]);
            await h.update({ ...options, hosted: SIGNED_OUT });
            expect(native.pushed).toEqual([[]]);
            // Unchanged: not pushed again.
            await h.update({ ...options, hosted: { ...SIGNED_OUT } });
            expect(native.pushed).toEqual([[]]);
        } finally {
            await h.dispose();
        }
    });

    test("signed in: the snapshot's keys once loaded, and whenever they change; cleared on sign-out", async () => {
        const native = fakeNative();
        const options = {
            platform: "android",
            native,
            canOpenRyve: async () => false,
        };
        const signedIn = {
            initialSessionResolved: true,
            accountId: "acct-1",
            snapshotLoaded: false,
            conduits: [] as ConduitView[],
        };
        const h = await mount({ ...options, hosted: signedIn });
        try {
            // Loading: the keys published earlier stay in place.
            expect(native.pushed).toEqual([]);
            await h.update({
                ...options,
                hosted: { ...signedIn, snapshotLoaded: true, conduits: [C1] },
            });
            expect(native.pushed).toEqual([[K1]]);
            await h.update({
                ...options,
                hosted: {
                    ...signedIn,
                    snapshotLoaded: true,
                    conduits: [C1, C2],
                },
            });
            expect(native.pushed).toEqual([[K1], [K1, K2]]);
            await h.update({ ...options, hosted: SIGNED_OUT });
            expect(native.pushed).toEqual([[K1], [K1, K2], []]);
        } finally {
            await h.dispose();
        }
    });

    test("an account switch clears the previous account's keys while the new ones load", async () => {
        const native = fakeNative();
        const options = {
            platform: "android",
            native,
            canOpenRyve: async () => false,
        };
        const h = await mount({
            ...options,
            hosted: {
                initialSessionResolved: true,
                accountId: "acct-1",
                snapshotLoaded: true,
                conduits: [C1],
            },
        });
        try {
            await h.update({
                ...options,
                hosted: {
                    initialSessionResolved: true,
                    accountId: "acct-2",
                    snapshotLoaded: false,
                    conduits: [],
                },
            });
            expect(native.pushed).toEqual([[K1], []]);
            await h.update({
                ...options,
                hosted: {
                    initialSessionResolved: true,
                    accountId: "acct-2",
                    snapshotLoaded: true,
                    conduits: [C2],
                },
            });
            expect(native.pushed).toEqual([[K1], [], [K2]]);
        } finally {
            await h.dispose();
        }
    });
});
