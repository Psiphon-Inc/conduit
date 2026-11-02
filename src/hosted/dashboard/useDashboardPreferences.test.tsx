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
import { useDashboardPreferences } from "@/src/hosted/dashboard/useDashboardPreferences";

let current: ReturnType<typeof useDashboardPreferences> | null = null;
function Probe() {
    current = useDashboardPreferences(true);
    return null;
}

async function mount() {
    let renderer!: ReactTestRenderer;
    await act(async () => {
        renderer = create(<Probe />);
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

test.each([
    [null, "5m"],
    ["48h", "48h"],
    ["5m", "5m"],
    ["", "5m"],
    [42, "5m"],
])("resolveStoredDashboardWindow(%j) → %s", (stored, window) => {
    expect(resolveStoredDashboardWindow(stored)).toBe(window);
});
