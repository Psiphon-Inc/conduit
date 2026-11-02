import {
    InproxyRuntimeSettings,
    type RuntimeSelectionGuard,
} from "@/src/inproxy/runtimeSettings";
import type { InproxyParameters } from "@/src/inproxy/types";
import { getDefaultInproxyParameters } from "@/src/inproxy/utils";

const parameters: InproxyParameters = {
    ...getDefaultInproxyParameters(),
    personalCompartmentId: "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g",
    maxPersonalClients: 5,
};

function deferred() {
    let resolve = () => {};
    let reject = (_error: Error) => {};
    const promise = new Promise<void>((done, fail) => {
        resolve = done;
        reject = fail;
    });
    return { promise, resolve, reject };
}

function harness(station: "RUNNING" | "STOPPED" | "UNKNOWN" = "RUNNING") {
    const persisted: InproxyParameters[] = [];
    const dispatched: InproxyParameters[] = [];
    const effects: string[] = [];
    let storageWait = Promise.resolve();
    let dispatchWait = Promise.resolve();
    let fail = false;
    let owner: InproxyRuntimeSettings;
    owner = new InproxyRuntimeSettings(parameters, {
        async select(params, guard: RuntimeSelectionGuard) {
            const permission = guard.check();
            if (permission !== "current") return permission;
            effects.push("storage-start");
            await storageWait;
            persisted.push(params);
            effects.push("persisted");
            guard.persisted();
            const dispatchPermission = guard.check();
            if (dispatchPermission !== "current") return dispatchPermission;
            guard.dispatching();
            if (fail)
                throw new Error("private adapter failure must not reach UI");
            dispatched.push(params);
            effects.push("dispatch");
            // Faithful native behavior: paramsChanged never starts a stopped station.
            if (owner.getSnapshot().station === "RUNNING")
                effects.push("restart-and-reset-stats");
            await dispatchWait;
            return "dispatched";
        },
    });
    owner.replaceBaseline(parameters);
    owner.observe(station, null);
    return {
        owner,
        persisted,
        dispatched,
        effects,
        delayStorage: (wait: Promise<void>) => {
            storageWait = wait;
        },
        delayDispatch: (wait: Promise<void>) => {
            dispatchWait = wait;
        },
        failDispatch: () => {
            fail = true;
        },
    };
}

async function flush() {
    for (let i = 0; i < 12; ++i) await Promise.resolve();
}

it("stages live feedback, confirms before all effects, and cancels to baseline with no persistence/dispatch/stats reset", async () => {
    const h = harness();
    h.owner.stage({ maxClients: 4 });
    expect(h.owner.getSnapshot().desired.maxClients).toBe(4);
    expect(h.effects).toEqual([]);
    expect(h.owner.release()).toBe("confirmation-required");
    h.owner.cancel();
    expect(h.owner.getSnapshot().desired).toEqual(
        h.owner.getSnapshot().baseline,
    );
    await flush();
    expect(h.effects).toEqual([]);
    expect(h.owner.release({ maxClients: 4 })).toBe("confirmation-required");
    expect(h.owner.confirm()).toBe("queued");
    expect(h.owner.confirm()).toBe("duplicate");
    await flush();
    expect(h.effects).toEqual([
        "storage-start",
        "persisted",
        "dispatch",
        "restart-and-reset-stats",
    ]);
    expect(h.owner.getSnapshot().phase).toBe("dispatched");
    expect(h.dispatched[0].privateKey).toBe(parameters.privateKey);
    expect(h.dispatched[0].personalCompartmentId).toBe(
        parameters.personalCompartmentId,
    );
});

it("rejects invalid, no-op and duplicate submissions without extra effects", async () => {
    const h = harness();
    expect(h.owner.release()).toBe("no-op");
    expect(h.owner.release({ maxClients: 0 })).toBe("invalid");
    expect(h.owner.getSnapshot().error).toBe("invalid");
    expect(h.owner.release({ maxClients: 3 })).toBe("confirmation-required");
    expect(h.owner.release()).toBe("duplicate");
    h.owner.confirm();
    expect(h.owner.release()).toBe("duplicate");
    await flush();
    expect(h.owner.release()).toBe("no-op");
    expect(h.dispatched).toHaveLength(1);
});

it("persists stopped edits without confirmation or starting the station", async () => {
    const h = harness("STOPPED");
    expect(h.owner.release({ maxPersonalClients: 1 })).toBe("queued");
    await flush();
    expect(h.persisted[0].maxPersonalClients).toBe(1);
    expect(h.effects).toEqual(["storage-start", "persisted", "dispatch"]);
    expect(h.owner.getSnapshot().station).toBe("STOPPED");
});

it("never persists or dispatches zero personal peers with a compartment ID", async () => {
    const h = harness("STOPPED");
    expect(h.owner.release({ maxPersonalClients: 0 })).toBe("invalid");
    await flush();
    expect(h.persisted).toEqual([]);
    expect(h.dispatched).toEqual([]);
    h.owner.replaceBaseline(getDefaultInproxyParameters());
    expect(h.owner.release({ maxClients: 3, maxPersonalClients: 0 })).toBe(
        "queued",
    );
    await flush();
    expect(h.dispatched[0]).toMatchObject({ maxPersonalClients: 0 });
    expect(h.dispatched[0].personalCompartmentId).toBeUndefined();
});

it("retains pairing on status-only events, but explicitly invalidates it on refresh", () => {
    const h = harness();
    const pairing = {
        revision: 10,
        status: "applied" as const,
        personalCompartmentId: parameters.personalCompartmentId ?? null,
    };
    h.owner.observe("RUNNING", pairing);
    h.owner.observe("STOPPED");
    expect(h.owner.getSnapshot().observedPairing).toEqual(pairing);
    h.owner.observe("STOPPED", { ...pairing, status: "persisted" });
    expect(h.owner.getSnapshot().observedPairing).toEqual(pairing); // Same revision matches query-cache retention.
    h.owner.observe("STOPPED", null);
    expect(h.owner.getSnapshot().observedPairing).toBeNull();
    h.owner.observe("STOPPED", { ...pairing, revision: 9 });
    expect(h.owner.getSnapshot().observedPairing).toBeNull();
    h.owner.observe("STOPPED", pairing);
    expect(h.owner.getSnapshot().observedPairing).toEqual(pairing);
});

it("cancelled newer consent cannot revive an older stopped edit after storage completes", async () => {
    const h = harness("STOPPED");
    const blocked = deferred();
    h.delayStorage(blocked.promise);
    h.owner.release({ maxClients: 3 });
    h.owner.observe("RUNNING");
    expect(h.owner.release({ maxClients: 4 })).toBe("confirmation-required");
    h.owner.cancel();
    blocked.resolve();
    await flush();
    expect(h.dispatched).toEqual([]);
    expect(h.owner.getSnapshot()).toMatchObject({
        phase: "idle",
        desired: { maxClients: parameters.maxClients },
    });
    expect(h.owner.confirm()).toBe("duplicate");
    // The older accepted write was already in progress; cancellation cannot recall it.
    expect(h.persisted.map((p) => p.maxClients)).toEqual([3]);
});

it("does not fabricate numeric readback or success from a resolved dispatch", async () => {
    const h = harness();
    h.owner.observe("RUNNING", {
        revision: 1,
        status: "applied",
        personalCompartmentId: parameters.personalCompartmentId ?? null,
    });
    h.owner.release({ maxClients: 3 });
    h.owner.confirm();
    await flush();
    expect(h.owner.getSnapshot().phase).toBe("dispatched");
    expect(h.owner.getSnapshot().observedPairing?.revision).toBe(1);
    h.owner.observe("RUNNING", {
        revision: 3,
        status: "applying",
        personalCompartmentId: null,
    });
    h.owner.observe("RUNNING", {
        revision: 2,
        status: "applied",
        personalCompartmentId: parameters.personalCompartmentId ?? null,
    });
    expect(h.owner.getSnapshot().observedPairing).toEqual({
        revision: 3,
        status: "applying",
        personalCompartmentId: null,
    });
    h.owner.observe("RUNNING", {
        revision: 4,
        status: "applied",
        personalCompartmentId: parameters.personalCompartmentId ?? null,
    });
    expect(h.owner.getSnapshot().phase).toBe("dispatched");
    expect(h.owner.getSnapshot().observedPairing).not.toHaveProperty(
        "maxClients",
    );
});

it("serializes rapid committed edits and discards superseded completion", async () => {
    const h = harness("STOPPED");
    const blocked = deferred();
    h.delayDispatch(blocked.promise);
    h.owner.release({ maxClients: 3 });
    await flush();
    h.owner.release({ maxClients: 4 });
    h.owner.release({ maxClients: 5 });
    expect(h.dispatched.map((p) => p.maxClients)).toEqual([3]);
    blocked.resolve();
    await flush();
    expect(h.dispatched.map((p) => p.maxClients)).toEqual([3, 5]);
    expect(h.owner.getSnapshot().desired.maxClients).toBe(5);
    expect(h.owner.getSnapshot().baseline.maxClients).toBe(5);
});

it("does not overwrite a newer live preview when the previous dispatch finishes", async () => {
    const h = harness("STOPPED");
    const blocked = deferred();
    h.delayDispatch(blocked.promise);
    h.owner.release({ maxClients: 3 });
    await flush();
    h.owner.stage({ maxClients: 5 });
    blocked.resolve();
    await flush();
    expect(h.owner.getSnapshot().baseline.maxClients).toBe(3);
    expect(h.owner.getSnapshot().desired.maxClients).toBe(5);
    expect(h.owner.getSnapshot().phase).toBe("editing");
});

it("keeps a stop during apply stopped and reports only dispatch", async () => {
    const h = harness();
    const blocked = deferred();
    h.delayStorage(blocked.promise);
    h.owner.release({ maxClients: 3 });
    h.owner.confirm();
    h.owner.observe("STOPPED", {
        revision: 5,
        status: "persisted",
        personalCompartmentId: parameters.personalCompartmentId ?? null,
    });
    blocked.resolve();
    await flush();
    expect(h.effects).not.toContain("restart-and-reset-stats");
    expect(h.owner.getSnapshot().station).toBe("STOPPED");
    expect(h.owner.getSnapshot().phase).toBe("dispatched");
});

it("requires consent if a stopped station becomes running before dispatch", async () => {
    const h = harness("STOPPED");
    const blocked = deferred();
    h.delayStorage(blocked.promise);
    h.owner.release({ maxClients: 3 });
    h.owner.observe("RUNNING", null);
    blocked.resolve();
    await flush();
    expect(h.dispatched).toEqual([]);
    expect(h.owner.getSnapshot().phase).toBe("confirming");
    h.owner.confirm();
    await flush();
    expect(h.dispatched).toHaveLength(1);
});

it("cancel restores the old baseline when a completed write still needs new restart consent", async () => {
    const h = harness("STOPPED");
    const blocked = deferred();
    h.delayStorage(blocked.promise);
    h.owner.release({ maxClients: 3 });
    h.owner.observe("RUNNING");
    blocked.resolve();
    await flush();
    expect(h.owner.getSnapshot()).toMatchObject({
        phase: "confirming",
        baseline: { maxClients: parameters.maxClients },
        persisted: { maxClients: 3 },
    });
    h.owner.cancel();
    expect(h.owner.getSnapshot()).toMatchObject({
        phase: "idle",
        desired: { maxClients: parameters.maxClients },
        baseline: { maxClients: parameters.maxClients },
        dirty: false,
        error: null,
    });
    expect(h.persisted.map((p) => p.maxClients)).toEqual([3]);
    expect(h.dispatched).toEqual([]);
    expect(h.owner.release({ maxClients: 3 })).toBe("confirmation-required");
});

it.each(["selection-failed", "restart-failed"] as const)(
    "keeps %s retryable after a declined retry confirmation",
    (failure) => {
        const h = harness();
        if (failure === "selection-failed") h.owner.selectionFailed();
        else h.owner.restartFailed();
        expect(h.owner.release()).toBe("confirmation-required");
        h.owner.cancel();
        expect(h.owner.getSnapshot()).toMatchObject({
            error: failure,
            dirty: false,
            phase: "idle",
        });
        expect(h.owner.release()).toBe("confirmation-required");
        h.owner.cancel();
        // An intervening invalid draft must not erase an outstanding apply failure either.
        expect(h.owner.release({ maxClients: 0 })).toBe("invalid");
        h.owner.cancel();
        expect(h.owner.getSnapshot().error).toBe(failure);
        expect(h.owner.release()).toBe("confirmation-required");
        expect(h.effects).toEqual([]);
    },
);

it("cancel clears an invalid draft without inventing a retry failure", () => {
    const h = harness();
    h.owner.release({ maxClients: 0 });
    h.owner.cancel();
    expect(h.owner.getSnapshot().error).toBeNull();
    expect(h.owner.release()).toBe("no-op");
});

it("surfaces dispatch failure as retryable, preserving persisted vs dispatched distinction", async () => {
    const h = harness("STOPPED");
    h.failDispatch();
    h.owner.release({ maxClients: 3 });
    await flush();
    expect(h.owner.getSnapshot()).toMatchObject({
        phase: "failed",
        error: "selection-failed",
        dispatched: null,
        persisted: { maxClients: 3 },
        baseline: { maxClients: 3 },
    });
    expect(h.owner.release()).toBe("queued");
    await flush();
    expect(h.persisted).toHaveLength(2);
});

it("drain(): a newer edit queued behind a failing edit is not dropped; it supersedes the older failure", async () => {
    const h = harness("STOPPED");
    const dispatch = deferred();
    h.delayDispatch(dispatch.promise);
    expect(h.owner.release({ maxClients: 3 })).toBe("queued");
    await flush();
    // Edit A is dispatching; edit B queues behind it.
    expect(h.owner.release({ maxClients: 4 })).toBe("queued");
    h.delayDispatch(Promise.resolve());
    dispatch.reject(new Error("native dispatch failed"));
    await flush();
    // A failed, but B (cumulative desired values) ran and its outcome is the
    // one reported: no selection-failed error and the queued edit is kept.
    expect(h.dispatched.map((p) => p.maxClients)).toEqual([3, 4]);
    expect(h.owner.getSnapshot()).toMatchObject({
        phase: "dispatched",
        error: null,
        baseline: { maxClients: 4 },
        dispatched: { maxClients: 4 },
    });
});

it("drain(): a failing edit is reported only while it is the latest committed edit", async () => {
    const h = harness("STOPPED");
    const dispatch = deferred();
    h.delayDispatch(dispatch.promise);
    h.owner.release({ maxClients: 3 });
    await flush();
    dispatch.reject(new Error("native dispatch failed"));
    await flush();
    // Nothing was queued behind A, so selectionFailed() clears no other edit.
    expect(h.owner.getSnapshot()).toMatchObject({
        phase: "failed",
        error: "selection-failed",
    });
    h.delayDispatch(Promise.resolve());
    expect(h.owner.release()).toBe("queued");
    await flush();
    expect(h.dispatched.map((p) => p.maxClients)).toEqual([3, 3]);
    expect(h.owner.getSnapshot().error).toBeNull();
});

it("native restart failure wins over late dispatch completion and can be retried", async () => {
    const h = harness();
    const blocked = deferred();
    h.delayDispatch(blocked.promise);
    h.owner.release({ maxClients: 3 });
    h.owner.confirm();
    await flush();
    h.owner.restartFailed();
    h.owner.observe("STOPPED", null);
    blocked.resolve();
    await flush();
    expect(h.owner.getSnapshot().error).toBe("restart-failed");
    expect(h.owner.getSnapshot().phase).toBe("failed");
    expect(h.owner.release()).toBe("queued");
    await flush();
});

it("identity reconciliation invalidates old queued work and preserves the new identity", async () => {
    const h = harness("STOPPED");
    const blocked = deferred();
    h.delayStorage(blocked.promise);
    h.owner.release({ maxClients: 3 });
    const replacement = {
        ...parameters,
        personalCompartmentId: "N8nN1DTLcuNj3DG39uUyIqBP+xKujq6IAklKO1f1Ftk",
    };
    h.owner.replaceBaseline(replacement);
    blocked.resolve();
    await flush();
    expect(h.dispatched).toEqual([]);
    h.owner.release({ maxClients: 4 });
    await flush();
    expect(h.dispatched[0].personalCompartmentId).toBe(
        replacement.personalCompartmentId,
    );
    expect(h.dispatched[0].privateKey).toBe(parameters.privateKey);
});

it("teardown discards stale completion", async () => {
    const h = harness("STOPPED");
    const blocked = deferred();
    h.delayStorage(blocked.promise);
    h.owner.release({ maxClients: 3 });
    h.owner.dispose();
    blocked.resolve();
    await flush();
    expect(h.dispatched).toEqual([]);
});

it("blocks release during identity hydration and conservatively confirms unknown station state", () => {
    const h = harness("UNKNOWN");
    expect(h.owner.release({ maxClients: 3 })).toBe("confirmation-required");
    h.owner.beginHydration();
    expect(h.owner.release({ maxClients: 4 })).toBe("not-ready");
    expect(h.owner.confirm()).toBe("duplicate");
    expect(h.effects).toEqual([]);
});

it("ignores an old rejection after a newer edit is queued", async () => {
    const h = harness("STOPPED");
    const blocked = deferred();
    h.delayDispatch(blocked.promise);
    h.owner.release({ maxClients: 3 });
    await flush();
    h.delayDispatch(Promise.resolve());
    h.owner.release({ maxClients: 4 });
    blocked.reject(new Error("old dispatch failure"));
    await flush();
    expect(h.owner.getSnapshot()).toMatchObject({
        phase: "dispatched",
        error: null,
        baseline: { maxClients: 4 },
        desired: { maxClients: 4 },
    });
});

it("adopts a different start candidate but keeps the preview when the candidate is unchanged", () => {
    const h = harness("STOPPED");
    h.owner.stage({ maxClients: 9 });
    expect(h.owner.adoptStartParameters({ ...parameters })).toBe(false);
    expect(h.owner.getSnapshot()).toMatchObject({
        desired: { maxClients: 9 },
        dirty: true,
    });
    expect(h.owner.adoptStartParameters({ ...parameters, maxClients: 4 })).toBe(
        true,
    );
    expect(h.owner.getSnapshot()).toMatchObject({
        baseline: { maxClients: 4 },
        desired: { maxClients: 4 },
        dirty: false,
    });
    expect(h.persisted).toEqual([]);
    expect(h.dispatched).toEqual([]);
});

it("blocks release after a storage read failure until reload succeeds", async () => {
    const reloads: string[] = [];
    const owner = new InproxyRuntimeSettings(parameters, {
        async select() {
            reloads.push("select");
            return "dispatched";
        },
        reload: () => reloads.push("reload"),
    });
    owner.replaceBaseline(parameters, { persisted: false });
    owner.observe("STOPPED", null);
    owner.storageLoadFailed();
    expect(owner.getSnapshot()).toMatchObject({
        error: "load-failed",
        phase: "failed",
    });
    expect(owner.release({ maxClients: 3 })).toBe("not-ready");
    owner.cancel();
    expect(owner.getSnapshot().error).toBe("load-failed");
    owner.reload();
    expect(reloads).toEqual(["reload"]);
    owner.replaceBaseline({ ...parameters, maxClients: 6 });
    expect(owner.getSnapshot()).toMatchObject({
        error: null,
        baseline: { maxClients: 6 },
    });
    owner.reload();
    expect(reloads).toEqual(["reload"]);
    expect(owner.release({ maxClients: 3 })).toBe("queued");
    await flush();
    expect(reloads).toEqual(["reload", "select"]);
});

describe("restart prompt only with connected peers", () => {
    it("restarts a running station with no connected peers immediately, without consent UI", async () => {
        const h = harness("RUNNING");
        h.owner.observeConnectedPeers(0);
        h.owner.stage({ maxClients: 4 });
        expect(h.owner.release()).toBe("queued");
        expect(h.owner.getSnapshot()).toMatchObject({
            phase: "applying",
            restartConfirmed: false,
        });
        await flush();
        expect(h.effects).toEqual([
            "storage-start",
            "persisted",
            "dispatch",
            "restart-and-reset-stats",
        ]);
        expect(h.owner.getSnapshot()).toMatchObject({
            phase: "dispatched",
            baseline: { maxClients: 4 },
        });
    });

    it("asks when peers are connected; cancel dispatches nothing and confirm dispatches once", async () => {
        const h = harness("RUNNING");
        h.owner.observeConnectedPeers(3);
        expect(h.owner.release({ maxClients: 4 })).toBe(
            "confirmation-required",
        );
        h.owner.cancel();
        await flush();
        expect(h.effects).toEqual([]);
        expect(h.owner.getSnapshot().desired.maxClients).toBe(
            parameters.maxClients,
        );
        expect(h.owner.release({ maxClients: 4 })).toBe(
            "confirmation-required",
        );
        expect(h.owner.confirm()).toBe("queued");
        await flush();
        expect(h.dispatched.map((p) => p.maxClients)).toEqual([4]);
        expect(h.effects).toContain("restart-and-reset-stats");
    });

    it("decides with the count at release time, not when the drag started", async () => {
        const h = harness("RUNNING");
        h.owner.observeConnectedPeers(2);
        h.owner.stage({ maxClients: 4 });
        h.owner.observeConnectedPeers(0);
        expect(h.owner.release()).toBe("queued");
        await flush();
        expect(h.dispatched.map((p) => p.maxClients)).toEqual([4]);

        h.owner.stage({ maxClients: 6 });
        h.owner.observeConnectedPeers(1);
        expect(h.owner.release()).toBe("confirmation-required");
        await flush();
        expect(h.dispatched).toHaveLength(1);
    });

    it("never prompts retroactively when peers connect during a no-prompt apply", async () => {
        const h = harness("RUNNING");
        const blocked = deferred();
        h.delayStorage(blocked.promise);
        h.owner.observeConnectedPeers(0);
        expect(h.owner.release({ maxClients: 4 })).toBe("queued");
        h.owner.observeConnectedPeers(5);
        blocked.resolve();
        await flush();
        expect(h.dispatched.map((p) => p.maxClients)).toEqual([4]);
        expect(h.owner.getSnapshot().phase).toBe("dispatched");
    });

    it("keeps an open prompt when peers disconnect while it is shown", () => {
        const h = harness("RUNNING");
        h.owner.observeConnectedPeers(2);
        expect(h.owner.release({ maxClients: 4 })).toBe(
            "confirmation-required",
        );
        h.owner.observeConnectedPeers(0);
        expect(h.owner.getSnapshot().phase).toBe("confirming");
        expect(h.effects).toEqual([]);
    });

    it("asks while the running station's peer count is still unknown", () => {
        const h = harness("RUNNING");
        expect(h.owner.getSnapshot().connectedPeers).toBeNull();
        expect(h.owner.release({ maxClients: 4 })).toBe(
            "confirmation-required",
        );
        h.owner.cancel();
        h.owner.observeConnectedPeers(0);
        h.owner.observeConnectedPeers(null);
        expect(h.owner.release({ maxClients: 4 })).toBe(
            "confirmation-required",
        );
    });

    it("re-checks the count when a stopped edit finds the station running before dispatch", async () => {
        const quiet = harness("STOPPED");
        const blockedQuiet = deferred();
        quiet.delayStorage(blockedQuiet.promise);
        expect(quiet.owner.release({ maxClients: 3 })).toBe("queued");
        quiet.owner.observe("RUNNING", null);
        quiet.owner.observeConnectedPeers(0);
        blockedQuiet.resolve();
        await flush();
        expect(quiet.dispatched.map((p) => p.maxClients)).toEqual([3]);
        expect(quiet.owner.getSnapshot().baseline.maxClients).toBe(3);

        const busy = harness("STOPPED");
        const blockedBusy = deferred();
        busy.delayStorage(blockedBusy.promise);
        busy.owner.release({ maxClients: 3 });
        busy.owner.observe("RUNNING", null);
        busy.owner.observeConnectedPeers(4);
        blockedBusy.resolve();
        await flush();
        expect(busy.dispatched).toEqual([]);
        expect(busy.owner.getSnapshot().phase).toBe("confirming");
    });

    it("leaves stopped stations unchanged: persist without a prompt whatever the count", async () => {
        const h = harness("STOPPED");
        h.owner.observeConnectedPeers(7);
        expect(h.owner.release({ maxClients: 3 })).toBe("queued");
        await flush();
        expect(h.effects).toEqual(["storage-start", "persisted", "dispatch"]);
    });

    it("publishes the count only when it changes", () => {
        const h = harness("RUNNING");
        const listener = jest.fn();
        h.owner.subscribe(listener);
        h.owner.observeConnectedPeers(2);
        h.owner.observeConnectedPeers(2);
        expect(listener).toHaveBeenCalledTimes(1);
        expect(h.owner.getSnapshot().connectedPeers).toBe(2);
    });
});
