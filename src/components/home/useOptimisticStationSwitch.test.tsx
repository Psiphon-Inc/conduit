import { act, create } from "react-test-renderer";

import {
    type StationSwitchFailure,
    useOptimisticStationSwitch,
} from "@/src/components/home/useOptimisticStationSwitch";
import type { InproxyFailureReport } from "@/src/inproxy/proxyFailures";
import type { InproxyStatusEnum } from "@/src/inproxy/types";

type Hook = ReturnType<typeof useOptimisticStationSwitch>;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

async function mount(options: {
    status: InproxyStatusEnum;
    toggle?: () => Promise<void>;
    blockedReason?: "upgrade-required" | "preparing" | null;
    failure?: InproxyFailureReport | null;
}) {
    const failures: StationSwitchFailure[] = [];
    const toggles: string[] = [];
    let hook: Hook | undefined;
    let props = {
        status: options.status,
        toggle:
            options.toggle ??
            (async () => {
                toggles.push("toggle");
            }),
        blockedReason: options.blockedReason ?? null,
        failure: options.failure ?? null,
    };
    function Probe(p: typeof props) {
        hook = useOptimisticStationSwitch({
            ...p,
            onFailure: (failure) => failures.push(failure),
            deadlineMs: 1000,
        });
        return null;
    }
    let renderer: ReturnType<typeof create> | undefined;
    await act(async () => {
        renderer = create(<Probe {...props} />);
    });
    const update = async (patch: Partial<typeof props>) => {
        props = { ...props, ...patch };
        await act(async () => renderer?.update(<Probe {...props} />));
    };
    return {
        failures,
        toggles,
        get hook() {
            if (!hook) throw new Error("hook not mounted");
            return hook;
        },
        report: (status: InproxyStatusEnum) => update({ status }),
        nativeFailure: (failure: InproxyFailureReport) => update({ failure }),
        unmount: () => act(async () => renderer?.unmount()),
    };
}

test("flips immediately and settles when the native status reports the request", async () => {
    const h = await mount({ status: "STOPPED" });
    await act(async () => h.hook.setOn(true));
    expect(h.hook).toMatchObject({ displayedOn: true, pending: true });
    expect(h.toggles).toEqual(["toggle"]);
    // Repeating the pending request never sends a duplicate toggle.
    await act(async () => h.hook.setOn(true));
    expect(h.toggles).toEqual(["toggle"]);
    await h.report("RUNNING");
    expect(h.hook).toMatchObject({ displayedOn: true, pending: false });
    await act(async () => jest.advanceTimersByTime(2000));
    expect(h.failures).toEqual([]);
    await h.unmount();
});

test("a native start failure report rolls back immediately, before the deadline", async () => {
    // A replayed report from before the request must not count.
    const h = await mount({
        status: "STOPPED",
        failure: { action: "inProxyStartFailed", sequence: 3 },
    });
    await act(async () => h.hook.setOn(true));
    expect(h.hook.displayedOn).toBe(true);
    await h.nativeFailure({ action: "inProxyStartFailed", sequence: 3 });
    expect(h.hook.displayedOn).toBe(true);
    await act(async () => jest.advanceTimersByTime(100));
    await h.nativeFailure({ action: "inProxyStartFailed", sequence: 4 });
    expect(h.hook).toMatchObject({ displayedOn: false, pending: false });
    expect(h.failures).toEqual(["start-failed"]);
    // The backstop does not report the same request again.
    await act(async () => jest.advanceTimersByTime(2000));
    expect(h.failures).toEqual(["start-failed"]);
    await h.unmount();
});

test("the deadline backstop rolls back, and a late success reconciles to the real state", async () => {
    const h = await mount({ status: "STOPPED" });
    await act(async () => h.hook.setOn(true));
    await act(async () => jest.advanceTimersByTime(999));
    expect(h.hook.displayedOn).toBe(true);
    await act(async () => jest.advanceTimersByTime(1));
    expect(h.hook).toMatchObject({ displayedOn: false, pending: false });
    expect(h.failures).toEqual(["start-failed"]);
    // Slow but successful start after the deadline: no stuck false failure.
    await h.report("RUNNING");
    expect(h.hook).toMatchObject({ displayedOn: true, pending: false });
    await h.report("STOPPED");
    expect(h.hook.displayedOn).toBe(false);
    await h.unmount();
});

test("rolls back immediately when the toggle rejects, including stop", async () => {
    const h = await mount({
        status: "RUNNING",
        toggle: async () => {
            throw new Error("native failure");
        },
    });
    await act(async () => h.hook.setOn(false));
    expect(h.hook).toMatchObject({ displayedOn: true, pending: false });
    expect(h.failures).toEqual(["stop-failed"]);
    await act(async () => jest.advanceTimersByTime(2000));
    expect(h.failures).toEqual(["stop-failed"]);
    await h.unmount();
});

test("a pending start can be reversed with one more toggle", async () => {
    const h = await mount({ status: "STOPPED" });
    await act(async () => h.hook.setOn(true));
    await act(async () => h.hook.setOn(false));
    expect(h.toggles).toEqual(["toggle", "toggle"]);
    expect(h.hook).toMatchObject({ displayedOn: false, pending: false });
    // If the first start still reports RUNNING, the display follows reality.
    await h.report("RUNNING");
    expect(h.hook.displayedOn).toBe(true);
    await act(async () => jest.advanceTimersByTime(2000));
    expect(h.failures).toEqual([]);
    await h.unmount();
});

test("blocked preconditions explain without moving the thumb or toggling", async () => {
    const h = await mount({ status: "STOPPED", blockedReason: "preparing" });
    await act(async () => h.hook.setOn(true));
    expect(h.hook).toMatchObject({ displayedOn: false, pending: false });
    expect(h.toggles).toEqual([]);
    expect(h.failures).toEqual(["preparing"]);
    await h.unmount();
});

test("requests that already match the reported state do nothing", async () => {
    const h = await mount({ status: "RUNNING" });
    await act(async () => h.hook.setOn(true));
    expect(h.toggles).toEqual([]);
    expect(h.hook.pending).toBe(false);
    await h.unmount();
});
