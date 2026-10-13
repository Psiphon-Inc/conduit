import { Platform } from "react-native";
import { act, create } from "react-test-renderer";

import { useHostedAuthReadiness } from "@/src/hosted/auth/sdkReadiness";
import type { HostedAuthReadiness } from "@/src/hosted/auth/types";

const mountedRenderers: ReturnType<typeof create>[] = [];

beforeEach(() => {
    jest.useFakeTimers({
        doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
    });
});

afterEach(async () => {
    try {
        await act(async () => {
            mountedRenderers
                .splice(0)
                .forEach((renderer) => renderer.unmount());
        });
        expect(jest.getTimerCount()).toBe(0);
    } finally {
        jest.useRealTimers();
    }
});

it("bounds SDK startup, offers recovery, and clears failure when the SDK arrives", async () => {
    let readiness: HostedAuthReadiness = { status: "loading" };
    function Consumer({ loaded }: { loaded: boolean }) {
        readiness = useHostedAuthReadiness(loaded);
        return null;
    }
    let root: ReturnType<typeof create>;
    await act(async () => {
        root = create(<Consumer loaded={false} />);
        mountedRenderers.push(root);
    });
    expect(readiness.status).toBe("loading");
    await act(async () => {
        jest.advanceTimersByTime(15000);
    });
    expect(readiness).toMatchObject({
        status: "failed",
        error: {
            code: "unavailable",
            userMessage: expect.stringContaining("try again"),
        },
        retry: expect.any(Function),
    });
    await act(async () => {
        root.update(<Consumer loaded />);
    });
    expect(readiness).toEqual({ status: "ready" });
    // No pending startup work remains while the ready consumer stays mounted.
    expect(jest.getTimerCount()).toBe(0);
});

it("restarts the native SDK wait on retry, can fail again, and accepts eventual readiness", async () => {
    // Jest's native renderer exercises the retry path that does not reload a browser.
    expect(["ios", "android"]).toContain(Platform.OS);
    let readiness: HostedAuthReadiness = { status: "loading" };
    function Consumer({ loaded }: { loaded: boolean }) {
        readiness = useHostedAuthReadiness(loaded);
        return null;
    }
    function currentReadiness(): HostedAuthReadiness {
        return readiness;
    }
    let root: ReturnType<typeof create>;
    await act(async () => {
        root = create(<Consumer loaded={false} />);
        mountedRenderers.push(root);
    });
    expect(currentReadiness()).toEqual({ status: "loading" });
    await act(async () => jest.advanceTimersByTime(15_000));
    const failedReadiness = currentReadiness();
    expect(failedReadiness.status).toBe("failed");
    if (failedReadiness.status !== "failed") {
        throw new Error("Expected failed native SDK startup to expose retry");
    }

    await act(async () => failedReadiness.retry());
    expect(currentReadiness()).toEqual({ status: "loading" });
    expect(jest.getTimerCount()).toBe(1);
    await act(async () => jest.advanceTimersByTime(14_999));
    expect(currentReadiness()).toEqual({ status: "loading" });
    await act(async () => jest.advanceTimersByTime(1));
    expect(currentReadiness()).toMatchObject({
        status: "failed",
        error: { code: "unavailable" },
        retry: expect.any(Function),
    });

    await act(async () => root.update(<Consumer loaded />));
    expect(currentReadiness()).toEqual({ status: "ready" });
    expect(jest.getTimerCount()).toBe(0);
});

it("releases the pending SDK timeout when a loading consumer unmounts", async () => {
    let renders = 0;
    function Consumer() {
        useHostedAuthReadiness(false);
        renders += 1;
        return null;
    }
    let root: ReturnType<typeof create>;
    await act(async () => {
        root = create(<Consumer />);
        mountedRenderers.push(root);
    });
    expect(jest.getTimerCount()).toBe(1);
    await act(async () => root.unmount());
    expect(jest.getTimerCount()).toBe(0);
    const rendersAtUnmount = renders;
    await act(async () => jest.advanceTimersByTime(16000));
    expect(renders).toBe(rendersAtUnmount);
});
