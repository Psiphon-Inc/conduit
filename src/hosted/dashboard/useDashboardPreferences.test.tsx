import AsyncStorage from "@react-native-async-storage/async-storage";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    ASYNCSTORAGE_DASHBOARD_RECENT_WINDOW_KEY,
    ASYNCSTORAGE_DASHBOARD_STATION_MODE_KEY,
} from "@/src/constants";
import {
    DEFAULT_DASHBOARD_WINDOW,
    resolveStoredDashboardWindow,
} from "@/src/hosted/dashboard/dashboardChart";
import type { DashboardStation } from "@/src/hosted/dashboard/dashboardViewState";
import { useDashboardPreferences } from "@/src/hosted/dashboard/useDashboardPreferences";

let current: ReturnType<typeof useDashboardPreferences> | null = null;
function Probe({
    requestedStation = null,
}: {
    readonly requestedStation?: DashboardStation | null;
}) {
    current = useDashboardPreferences(true, requestedStation);
    return null;
}

async function mount(requestedStation: DashboardStation | null = null) {
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(<Probe requestedStation={requestedStation} />);
    });
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return renderer;
}

beforeEach(async () => {
    current = null;
    await AsyncStorage.clear();
});

// Live is the default window; explicit choices stay.
test("first launch (nothing stored) opens on Live", async () => {
    const renderer = await mount();
    expect(DEFAULT_DASHBOARD_WINDOW).toBe("5m");
    expect(current?.preferences?.window).toBe("5m");
    await act(async () => renderer.unmount());
});

test("a stored 7d choice is restored", async () => {
    await AsyncStorage.setItem(ASYNCSTORAGE_DASHBOARD_RECENT_WINDOW_KEY, "7d");
    const renderer = await mount();
    expect(current?.preferences?.window).toBe("7d");
    await act(async () => renderer.unmount());
});

test("an invalid stored value falls back to Live", async () => {
    await AsyncStorage.setItem(ASYNCSTORAGE_DASHBOARD_RECENT_WINDOW_KEY, "1y");
    const renderer = await mount();
    expect(current?.preferences?.window).toBe("5m");
    await act(async () => renderer.unmount());
});

test("an explicit selection is remembered", async () => {
    const renderer = await mount();
    await act(async () => current?.update({ window: "30d", station: "cloud" }));
    expect(current?.preferences?.window).toBe("30d");
    expect(
        await AsyncStorage.getItem(ASYNCSTORAGE_DASHBOARD_RECENT_WINDOW_KEY),
    ).toBe("30d");
    expect(
        await AsyncStorage.getItem(ASYNCSTORAGE_DASHBOARD_STATION_MODE_KEY),
    ).toBe("cloud");
    await act(async () => renderer.unmount());
});

test("a requested station wins over the stored one from the first loaded frame and is remembered", async () => {
    await AsyncStorage.setItem(
        ASYNCSTORAGE_DASHBOARD_STATION_MODE_KEY,
        "this-device",
    );
    const seen: (DashboardStation | undefined)[] = [];
    function Recorder() {
        const { preferences } = useDashboardPreferences(true, "cloud");
        seen.push(preferences?.station);
        return null;
    }
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(<Recorder />);
    });
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // Never a This Device frame before Cloud.
    expect(seen.filter(Boolean)).not.toContain("this-device");
    expect(seen.at(-1)).toBe("cloud");
    expect(
        await AsyncStorage.getItem(ASYNCSTORAGE_DASHBOARD_STATION_MODE_KEY),
    ).toBe("cloud");
    await act(async () => renderer.unmount());
});

test("a station requested while mounted selects it; the user can still switch", async () => {
    const renderer = await mount();
    expect(current?.preferences?.station).toBe("this-device");
    await act(async () => renderer.update(<Probe requestedStation="cloud" />));
    expect(current?.preferences?.station).toBe("cloud");
    await act(async () => current?.update({ station: "this-device" }));
    await act(async () => renderer.update(<Probe requestedStation="cloud" />));
    // The same request does not override a later choice.
    expect(current?.preferences?.station).toBe("this-device");
    await act(async () => renderer.unmount());
});

test("a failed write of the requested station keeps it selected, with no unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    const setItem = jest
        .spyOn(AsyncStorage, "setItem")
        .mockRejectedValue(new Error("Storage full"));
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    try {
        const renderer = await mount("cloud");
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(setItem).toHaveBeenCalledWith(
            ASYNCSTORAGE_DASHBOARD_STATION_MODE_KEY,
            "cloud",
        );
        expect(current?.preferences?.station).toBe("cloud");
        await act(async () => current?.update({ window: "7d" }));
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(current?.preferences).toMatchObject({
            station: "cloud",
            window: "7d",
        });
        expect(unhandled).toEqual([]);
        await act(async () => renderer.unmount());
    } finally {
        process.off("unhandledRejection", onUnhandled);
        setItem.mockRestore();
        log.mockRestore();
    }
});

test.each([
    [null, "5m"],
    ["48h", "48h"],
    ["5m", "5m"],
    ["", "5m"],
    [42, "5m"],
])("resolveStoredDashboardWindow(%j) → %s", (stored, window) => {
    expect(resolveStoredDashboardWindow(stored)).toBe(window);
});
