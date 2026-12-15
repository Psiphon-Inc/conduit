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
import * as ExpoCrypto from "expo-crypto";

import type { PairingConfiguration } from "@/src/inproxy/pairingConfiguration";
import {
    type PersonalCompartmentId,
    PersonalCompartmentIdSchema,
    generatePersonalCompartmentId,
} from "@/src/pairing/compartmentId";
import {
    type AndroidResetDependencies,
    type HostedPairingSnapshot,
    type HostedResetDependencies,
    PersonalPairingResetError,
    createPersonalPairingResetAttempt,
    isPairingResetAcknowledged,
    resetAndroidPersonalPairing,
    resetHostedPersonalPairing,
} from "@/src/pairing/reset";

// Redacted fixtures: not real pairing identities.
const OLD = "A".repeat(43) as PersonalCompartmentId;
const NEW = `${"B".repeat(42)}A` as PersonalCompartmentId;
const OTHER = `${"C".repeat(42)}A` as PersonalCompartmentId;

const bytes = (fill: number) => (n: number) => new Uint8Array(n).fill(fill);

function readback(
    revision: number,
    status: PairingConfiguration["status"],
    id: PersonalCompartmentId | null,
): PairingConfiguration {
    return status === "applying"
        ? { revision, status, personalCompartmentId: null }
        : { revision, status, personalCompartmentId: id };
}

/** In-memory native readback channel driven by the fake native service below. */
function nativeChannel(initial: PairingConfiguration | null) {
    let current = initial;
    const listeners = new Set<() => void>();
    return {
        observer: {
            read: () => current,
            subscribe: (listener: () => void) => {
                listeners.add(listener);
                return () => listeners.delete(listener);
            },
        },
        emit(next: PairingConfiguration | null) {
            current = next;
            listeners.forEach((listener) => listener());
        },
        listenerCount: () => listeners.size,
    };
}

function fakeTimers() {
    const pending: { callback: () => void; ms: number }[] = [];
    return {
        timers: {
            schedule: (callback: () => void, ms: number) => {
                const entry = { callback, ms };
                pending.push(entry);
                return () => {
                    const index = pending.indexOf(entry);
                    if (index >= 0) pending.splice(index, 1);
                };
            },
        },
        fireAll: () => pending.splice(0).forEach((entry) => entry.callback()),
        pendingCount: () => pending.length,
    };
}

function androidDeps(
    channel: ReturnType<typeof nativeChannel>,
    overrides: Partial<AndroidResetDependencies> = {},
) {
    const calls: string[] = [];
    let account: string | null = null;
    const deps: AndroidResetDependencies = {
        pairing: channel.observer,
        currentHostedAccountId: () => account,
        rollHosted: async (_attempt, accountId) => {
            calls.push(`roll:${accountId}`);
            return { personalCompartmentId: NEW, pollAfterSeconds: 5 };
        },
        commitDesired: async (id) => {
            calls.push(
                `commit:${id === NEW ? "new" : id === OLD ? "old" : "other"}`,
            );
            return "committed";
        },
        publishDesired: async (id) => {
            calls.push("publish");
            // Fake native service: stopped station persists the new identity.
            queueMicrotask(() => channel.emit(readback(11, "persisted", id)));
        },
        generate: () => NEW,
        timers: fakeTimers().timers,
        ...overrides,
    };
    return {
        deps,
        calls,
        signIn: (id: string | null) => {
            account = id;
        },
    };
}

describe("isPairingResetAcknowledged", () => {
    it("needs a newer revision that persisted or applied the expected ID", () => {
        expect(isPairingResetAcknowledged(null, NEW, 10)).toBe(false);
        expect(
            isPairingResetAcknowledged(readback(10, "applied", NEW), NEW, 10),
        ).toBe(false);
        expect(
            isPairingResetAcknowledged(readback(11, "applying", null), NEW, 10),
        ).toBe(false);
        expect(
            isPairingResetAcknowledged(readback(11, "applied", OLD), NEW, 10),
        ).toBe(false);
        expect(
            isPairingResetAcknowledged(readback(11, "applied", NEW), NEW, 10),
        ).toBe(true);
        expect(
            isPairingResetAcknowledged(readback(11, "persisted", NEW), NEW, 10),
        ).toBe(true);
    });
});

describe("generatePersonalCompartmentId", () => {
    it("encodes 32 random bytes as a valid compartment ID", () => {
        const id = generatePersonalCompartmentId(bytes(0));
        expect(id).toBe(OLD);
        expect(
            PersonalCompartmentIdSchema.safeParse(
                generatePersonalCompartmentId(),
            ).success,
        ).toBe(true);
        expect(generatePersonalCompartmentId()).not.toBe(
            generatePersonalCompartmentId(),
        );
    });

    it("uses expo-crypto getRandomValues directly and propagates RNG failure without fallback", () => {
        const getRandomValuesSpy = jest
            .spyOn(ExpoCrypto, "getRandomValues")
            .mockImplementationOnce(() => {
                throw new Error("CSPRNG unavailable");
            });
        try {
            expect(() => generatePersonalCompartmentId()).toThrow(
                "CSPRNG unavailable",
            );
        } finally {
            getRandomValuesSpy.mockRestore();
        }
    });
});

describe("resetAndroidPersonalPairing", () => {
    it("signed out: commits a fresh local ID and succeeds on persisted readback", async () => {
        const channel = nativeChannel(readback(10, "persisted", OLD));
        const { deps, calls } = androidDeps(channel);
        const attempt = createPersonalPairingResetAttempt(bytes(1));

        await expect(resetAndroidPersonalPairing(attempt, deps)).resolves.toBe(
            NEW,
        );
        expect(calls).toEqual(["commit:new", "publish"]);
        expect(attempt.baselineRevision).toBe(10);
        expect(channel.listenerCount()).toBe(0);
    });

    it("running: ignores applying and stale revisions until the new ID is applied", async () => {
        const channel = nativeChannel(readback(10, "applied", OLD));
        let settled = false;
        const { deps } = androidDeps(channel, {
            publishDesired: async () => {},
        });
        const result = resetAndroidPersonalPairing(
            createPersonalPairingResetAttempt(bytes(1)),
            deps,
        ).then((id) => {
            settled = true;
            return id;
        });
        await Promise.resolve();
        await Promise.resolve();
        channel.emit(readback(11, "applying", null));
        // An older revision reporting the new ID is not an acknowledgement.
        channel.emit(readback(9, "applied", NEW));
        channel.emit(readback(12, "applied", OLD));
        await Promise.resolve();
        expect(settled).toBe(false);
        channel.emit(readback(13, "applied", NEW));
        await expect(result).resolves.toBe(NEW);
    });

    it("signed in: rolls the hosted account ID and adopts the server's ID locally", async () => {
        const channel = nativeChannel(readback(10, "applied", OLD));
        const afterHostedRoll = jest.fn();
        const { deps, calls, signIn } = androidDeps(channel, {
            afterHostedRoll,
            // A locally generated ID would be reverted by account sync.
            generate: () => OTHER,
        });
        signIn("acct_1");

        await expect(
            resetAndroidPersonalPairing(
                createPersonalPairingResetAttempt(bytes(1)),
                deps,
            ),
        ).resolves.toBe(NEW);
        expect(calls).toEqual(["roll:acct_1", "commit:new", "publish"]);
        expect(afterHostedRoll).toHaveBeenCalledTimes(1);
    });

    it("discards a roll whose account changed before the local commit", async () => {
        const channel = nativeChannel(readback(10, "applied", OLD));
        const harness = androidDeps(channel);
        harness.signIn("acct_1");
        const deps: AndroidResetDependencies = {
            ...harness.deps,
            rollHosted: async () => {
                harness.signIn("acct_2");
                return { personalCompartmentId: NEW, pollAfterSeconds: null };
            },
        };
        await expect(
            resetAndroidPersonalPairing(
                createPersonalPairingResetAttempt(bytes(1)),
                deps,
            ),
        ).rejects.toMatchObject({ reason: "stale" });
        expect(harness.calls).toEqual([]);
    });

    it("refuses without acknowledged readback (applying/missing)", async () => {
        for (const initial of [null, readback(10, "applying", null)]) {
            const { deps, calls } = androidDeps(nativeChannel(initial));
            await expect(
                resetAndroidPersonalPairing(
                    createPersonalPairingResetAttempt(bytes(1)),
                    deps,
                ),
            ).rejects.toMatchObject({ reason: "unavailable" });
            expect(calls).toEqual([]);
        }
    });

    it("maps storage failure and stale commit", async () => {
        for (const [result, reason] of [
            ["unavailable", "storage"],
            ["stale", "stale"],
        ] as const) {
            const { deps, calls } = androidDeps(
                nativeChannel(readback(10, "persisted", OLD)),
                { commitDesired: async () => result },
            );
            await expect(
                resetAndroidPersonalPairing(
                    createPersonalPairingResetAttempt(bytes(1)),
                    deps,
                ),
            ).rejects.toMatchObject({ reason });
            expect(calls).toEqual([]);
        }
    });

    it("times out without readback, then a retry with a new ID can succeed", async () => {
        const channel = nativeChannel(readback(10, "persisted", OLD));
        const clock = fakeTimers();
        let generated = 0;
        let nativeResponds = false;
        const published: PersonalCompartmentId[] = [];
        const { deps } = androidDeps(channel, {
            timers: clock.timers,
            generate: () => (++generated === 1 ? OTHER : NEW),
            publishDesired: async (id) => {
                published.push(id);
                if (nativeResponds)
                    queueMicrotask(() =>
                        channel.emit(readback(12, "persisted", id)),
                    );
            },
        });
        const attempt = createPersonalPairingResetAttempt(bytes(1));
        const first = resetAndroidPersonalPairing(attempt, deps);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(clock.pendingCount()).toBe(1);
        clock.fireAll();
        await expect(first).rejects.toEqual(
            new PersonalPairingResetError("not-acknowledged"),
        );

        nativeResponds = true;
        await expect(resetAndroidPersonalPairing(attempt, deps)).resolves.toBe(
            NEW,
        );
        // The unacknowledged candidate is replaced so the owner dispatches again.
        expect(published).toEqual([OTHER, NEW]);
        expect(attempt.baselineRevision).toBe(10);
    });

    it("a retry after late acknowledgement succeeds without another change", async () => {
        const channel = nativeChannel(readback(10, "persisted", OLD));
        const clock = fakeTimers();
        const { deps, calls } = androidDeps(channel, {
            timers: clock.timers,
            publishDesired: async () => {},
        });
        const attempt = createPersonalPairingResetAttempt(bytes(1));
        const first = resetAndroidPersonalPairing(attempt, deps);
        await new Promise((resolve) => setTimeout(resolve, 0));
        clock.fireAll();
        await expect(first).rejects.toMatchObject({
            reason: "not-acknowledged",
        });
        channel.emit(readback(11, "persisted", NEW));
        calls.length = 0;
        await expect(resetAndroidPersonalPairing(attempt, deps)).resolves.toBe(
            NEW,
        );
        expect(calls).toEqual([]);
    });
});

describe("resetHostedPersonalPairing", () => {
    function hostedDeps(overrides: Partial<HostedResetDependencies> = {}) {
        let snapshot: HostedPairingSnapshot = {
            accountId: "acct_1",
            acknowledgedId: OLD,
        };
        let now = 0;
        const rolls: string[] = [];
        const deps: HostedResetDependencies = {
            read: () => snapshot,
            rollHosted: async (attempt) => {
                rolls.push(attempt.idempotencyKey);
                // The personal conduit is provisioning with the new desired ID.
                snapshot = { ...snapshot, acknowledgedId: null };
                return { personalCompartmentId: NEW, pollAfterSeconds: 5 };
            },
            poll: async () => {},
            delay: async (ms) => {
                now += ms;
            },
            now: () => now,
            timeoutMs: 30_000,
            ...overrides,
        };
        return {
            deps,
            rolls,
            set: (next: Partial<HostedPairingSnapshot>) => {
                snapshot = { ...snapshot, ...next };
            },
        };
    }

    it("succeeds only once an active conduit reports the rolled ID", async () => {
        const harness = hostedDeps();
        let polls = 0;
        harness.deps = {
            ...harness.deps,
            poll: async () => {
                if (++polls === 3) harness.set({ acknowledgedId: NEW });
            },
        };
        await expect(
            resetHostedPersonalPairing(
                createPersonalPairingResetAttempt(bytes(1)),
                harness.deps,
            ),
        ).resolves.toBe(NEW);
        expect(polls).toBe(3);
    });

    it("accepts an acknowledgement seen on the final poll before the deadline", async () => {
        const harness = hostedDeps();
        const pollTimes: number[] = [];
        let clock = 0;
        harness.deps = {
            ...harness.deps,
            now: () => clock,
            delay: async (ms) => {
                clock += ms;
            },
            poll: async () => {
                pollTimes.push(clock);
                // Becomes active exactly on the last allowed poll (t = 30 s).
                if (clock === 30_000) harness.set({ acknowledgedId: NEW });
            },
        };
        await expect(
            resetHostedPersonalPairing(
                createPersonalPairingResetAttempt(bytes(1)),
                harness.deps,
            ),
        ).resolves.toBe(NEW);
        expect(pollTimes).toEqual([0, 5000, 10000, 15000, 20000, 25000, 30000]);
    });

    it("times out while still provisioning; a retry replays the same roll key", async () => {
        const harness = hostedDeps();
        const attempt = createPersonalPairingResetAttempt(bytes(2));
        await expect(
            resetHostedPersonalPairing(attempt, harness.deps),
        ).rejects.toMatchObject({ reason: "not-acknowledged" });
        let polled = false;
        harness.deps = {
            ...harness.deps,
            poll: async () => {
                polled = true;
                harness.set({ acknowledgedId: NEW });
            },
        };
        await expect(
            resetHostedPersonalPairing(attempt, harness.deps),
        ).resolves.toBe(NEW);
        expect(polled).toBe(true);
        expect(harness.rolls).toEqual([
            attempt.idempotencyKey,
            attempt.idempotencyKey,
        ]);
    });

    it("discards results after an account change", async () => {
        const harness = hostedDeps();
        harness.deps = {
            ...harness.deps,
            poll: async () => harness.set({ accountId: "acct_2" }),
        };
        await expect(
            resetHostedPersonalPairing(
                createPersonalPairingResetAttempt(bytes(1)),
                harness.deps,
            ),
        ).rejects.toMatchObject({ reason: "stale" });
    });

    it("refuses without a session or an acknowledged hosted link", async () => {
        for (const snapshot of [
            { accountId: null, acknowledgedId: OLD },
            { accountId: "acct_1", acknowledgedId: null },
        ]) {
            const harness = hostedDeps();
            harness.set(snapshot);
            await expect(
                resetHostedPersonalPairing(
                    createPersonalPairingResetAttempt(bytes(1)),
                    harness.deps,
                ),
            ).rejects.toMatchObject({ reason: "unavailable" });
            expect(harness.rolls).toEqual([]);
        }
    });
});

describe("createPersonalPairingResetAttempt", () => {
    it("creates a distinct idempotency key per dialog", () => {
        const a = createPersonalPairingResetAttempt(bytes(1));
        const b = createPersonalPairingResetAttempt(bytes(2));
        expect(a.idempotencyKey).toMatch(/^pairing-reset-[A-Za-z0-9_-]+$/);
        expect(a.idempotencyKey).not.toBe(b.idempotencyKey);
        expect(a.baselineRevision).toBeNull();
    });
});
