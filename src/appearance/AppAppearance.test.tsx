import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    AppAppearanceProvider,
    type SystemAppearance,
    useAppAppearance,
} from "@/src/appearance/AppAppearance";
import { SkinRadioOption } from "@/src/appearance/SkinRadioOption";
import { APP_SKINS } from "@/src/appearance/appSkins";
import {
    AppAppearancePreferenceSchema,
    resolveAppAppearanceSkin,
} from "@/src/appearance/appearancePreference";
import {
    type SkinPreferenceStorage,
    loadAppSkinPreference,
    saveAppSkinPreference,
} from "@/src/appearance/skinPreference";
import { getOrbSceneTheme } from "@/src/components/orb-scene/orbSceneTheme";
import { ASYNCSTORAGE_APP_SKIN_KEY } from "@/src/constants";
import i18nService from "@/src/i18n/i18n";

class MemorySkinStorage implements SkinPreferenceStorage {
    readonly values = new Map<string, string>();
    async getItem(key: string): Promise<string | null> {
        return this.values.get(key) ?? null;
    }
    async setItem(key: string, value: string): Promise<void> {
        this.values.set(key, value);
    }
}

function RendererPaintProbe() {
    const { skin } = useAppAppearance();
    const theme = getOrbSceneTheme(skin.id, 1);
    return (
        <Text testID="renderer-paint" style={{ color: theme.hintColor }}>
            {skin.id}
        </Text>
    );
}

// Exercise preference ordering independently of the dropdown's measured layout.
// The real browser verifier covers the compact row and modal interactions.
function PreferenceControls() {
    const { selectPreference, preference, persistence } = useAppAppearance();
    return (
        <>
            {AppAppearancePreferenceSchema.options.map((id) => (
                <SkinRadioOption
                    key={id}
                    id={id}
                    label={id}
                    onSelect={selectPreference}
                />
            ))}
            <Text testID="skin-persistence">{persistence}</Text>
            <Text testID="skin-preference">{preference}</Text>
        </>
    );
}

async function mountAppearance(
    storage: SkinPreferenceStorage,
    systemAppearance?: SystemAppearance,
) {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <AppAppearanceProvider
                    storage={storage}
                    systemAppearance={systemAppearance}
                >
                    <PreferenceControls />
                    <RendererPaintProbe />
                </AppAppearanceProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("Appearance test renderer did not mount");
    return { renderer, client };
}

async function settleQueryUpdates() {
    await act(async () => {
        await jest.runOnlyPendingTimersAsync();
    });
}

beforeAll(() => i18nService.initI18n());
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test("Skin option selection updates renderer paint and survives a new query client", async () => {
    const storage = new MemorySkinStorage();
    const first = await mountAppearance(storage);
    await settleQueryUpdates();
    expect(
        first.renderer.root.findByProps({ testID: "skin-match-system" }).props
            .accessibilityState.checked,
    ).toBe(true);
    await act(async () => {
        first.renderer.root
            .findByProps({ testID: "skin-classic-dark" })
            .props.onPress();
    });
    await settleQueryUpdates();
    expect(
        first.renderer.root.findByProps({ testID: "skin-classic-dark" }).props
            .accessibilityState.checked,
    ).toBe(true);
    expect(
        first.renderer.root.findByProps({ testID: "renderer-paint" }).props
            .style.color,
    ).toBe("#E0E0E0");
    expect(storage.values.get(ASYNCSTORAGE_APP_SKIN_KEY)).toBe("classic-dark");
    await act(async () => first.renderer.unmount());
    first.client.clear();
    const restarted = await mountAppearance(storage);
    await settleQueryUpdates();
    expect(
        restarted.renderer.root.findByProps({ testID: "skin-classic-dark" })
            .props.accessibilityState.checked,
    ).toBe(true);
    await act(async () =>
        restarted.renderer.root
            .findByProps({ testID: "skin-current" })
            .props.onPress(),
    );
    await settleQueryUpdates();
    expect(
        restarted.renderer.root.findByProps({ testID: "renderer-paint" }).props
            .style.color,
    ).toBe("#231F20");
    expect(await loadAppSkinPreference(storage)).toEqual({
        status: "loaded",
        skinId: "current",
    });
    await act(async () => restarted.renderer.unmount());
    restarted.client.clear();
});

test.each(["light", "dark", null, "unknown"])(
    "system preference resolves %p without changing paint IDs",
    (scheme) => {
        expect(resolveAppAppearanceSkin("match-system", scheme)).toBe(
            scheme === "dark" ? "classic-dark" : "current",
        );
        for (const skin of Object.values(APP_SKINS)) {
            expect(resolveAppAppearanceSkin(skin.id, scheme)).toBe(skin.id);
        }
    },
);

test("Match system follows live appearance events and retains stored intent", async () => {
    const storage = new MemorySkinStorage();
    await storage.setItem(ASYNCSTORAGE_APP_SKIN_KEY, "match-system");
    let scheme: string | null = "light";
    const listeners = new Set<() => void>();
    const systemAppearance: SystemAppearance = {
        getColorScheme: () => scheme,
        addChangeListener: (listener) => {
            listeners.add(listener);
            return {
                remove: () => {
                    listeners.delete(listener);
                },
            };
        },
    };
    const { renderer, client } = await mountAppearance(
        storage,
        systemAppearance,
    );
    await settleQueryUpdates();
    for (const colorScheme of ["dark", "light", null]) {
        await act(async () => {
            scheme = colorScheme;
            listeners.forEach((listener) => listener());
        });
        expect(
            renderer.root.findByProps({ testID: "renderer-paint" }).props
                .children,
        ).toBe(colorScheme === "dark" ? "classic-dark" : "current");
        expect(
            renderer.root.findByProps({ testID: "skin-preference" }).props
                .children,
        ).toBe("match-system");
        expect(storage.values.get(ASYNCSTORAGE_APP_SKIN_KEY)).toBe(
            "match-system",
        );
    }
    await act(async () => renderer.unmount());
    expect(listeners.size).toBe(0);
    client.clear();
});

test.each(["light", "dark"])(
    "with no stored choice the app follows a %s system without saving anything",
    async (scheme) => {
        const storage = new MemorySkinStorage();
        const systemAppearance: SystemAppearance = {
            getColorScheme: () => scheme,
            addChangeListener: () => ({ remove: () => {} }),
        };
        const { renderer, client } = await mountAppearance(
            storage,
            systemAppearance,
        );
        await settleQueryUpdates();
        expect(
            renderer.root.findByProps({ testID: "skin-preference" }).props
                .children,
        ).toBe("match-system");
        expect(
            renderer.root.findByProps({ testID: "renderer-paint" }).props
                .children,
        ).toBe(scheme === "dark" ? "classic-dark" : "current");
        expect(storage.values.has(ASYNCSTORAGE_APP_SKIN_KEY)).toBe(false);
        await act(async () => renderer.unmount());
        client.clear();
    },
);

test.each(["current", "classic-dark"] as const)(
    "an explicit %s choice is kept regardless of the system appearance",
    async (stored) => {
        const storage = new MemorySkinStorage();
        storage.values.set(ASYNCSTORAGE_APP_SKIN_KEY, stored);
        const systemAppearance: SystemAppearance = {
            getColorScheme: () => (stored === "current" ? "dark" : "light"),
            addChangeListener: () => ({ remove: () => {} }),
        };
        const { renderer, client } = await mountAppearance(
            storage,
            systemAppearance,
        );
        await settleQueryUpdates();
        expect(
            renderer.root.findByProps({ testID: "skin-preference" }).props
                .children,
        ).toBe(stored);
        expect(
            renderer.root.findByProps({ testID: "renderer-paint" }).props
                .children,
        ).toBe(stored);
        await act(async () => renderer.unmount());
        client.clear();
    },
);

test("a late hydration read cannot overwrite a selection; rapid writes preserve tap order", async () => {
    let finishRead: (value: string) => void = () => {};
    let finishWrite: () => void = () => {};
    const values = new Map<string, string>();
    let writes = 0;
    const storage: SkinPreferenceStorage = {
        getItem: () =>
            new Promise((resolve) => {
                finishRead = resolve;
            }),
        setItem: async (key, value) => {
            if (++writes === 1)
                await new Promise<void>((resolve) => {
                    finishWrite = resolve;
                });
            values.set(key, value);
        },
    };
    const { renderer, client } = await mountAppearance(storage);
    await act(async () =>
        renderer.root
            .findByProps({ testID: "skin-classic-dark" })
            .props.onPress(),
    );
    await settleQueryUpdates();
    // The first write is still pending, but paint already changed.
    expect(
        renderer.root.findByProps({ testID: "renderer-paint" }).props.children,
    ).toBe("classic-dark");
    await act(async () => finishRead("current"));
    await settleQueryUpdates();
    expect(
        renderer.root.findByProps({ testID: "renderer-paint" }).props.children,
    ).toBe("classic-dark");
    await act(async () =>
        renderer.root.findByProps({ testID: "skin-current" }).props.onPress(),
    );
    await act(async () => finishWrite());
    await settleQueryUpdates();
    expect(values.get(ASYNCSTORAGE_APP_SKIN_KEY)).toBe("current");
    expect(
        renderer.root.findByProps({ testID: "renderer-paint" }).props.children,
    ).toBe("current");
    await act(async () => renderer.unmount());
    client.clear();
});

test.each(["classic-dark", "match-system"] as const)(
    "storage failure keeps %s selected and exposes a retryable warning",
    async (preference) => {
        const cause = new Error("Storage unavailable");
        const storage: SkinPreferenceStorage = {
            getItem: async () => {
                throw cause;
            },
            setItem: async () => {
                throw cause;
            },
        };
        const readResult = await loadAppSkinPreference(storage);
        expect(readResult.skinId).toBe("match-system");
        expect(readResult.status).toBe("unavailable");
        if (readResult.status === "unavailable")
            expect(readResult.error.cause).toBe(cause);
        const writeResult = await saveAppSkinPreference(preference, storage);
        expect(writeResult.status).toBe("unavailable");
        if (writeResult.status === "unavailable")
            expect(writeResult.error.cause).toBe(cause);
        const { renderer, client } = await mountAppearance(storage);
        await settleQueryUpdates();
        await act(async () =>
            renderer.root
                .findByProps({ testID: `skin-${preference}` })
                .props.onPress(),
        );
        await settleQueryUpdates();
        expect(
            renderer.root.findByProps({ testID: "renderer-paint" }).props
                .children,
        ).toBe(preference === "classic-dark" ? "classic-dark" : "current");
        expect(
            renderer.root.findByProps({ testID: "skin-preference" }).props
                .children,
        ).toBe(preference);
        expect(
            renderer.root.findByProps({ testID: "skin-persistence" }).props
                .children,
        ).toBe("unavailable");
        await act(async () => renderer.unmount());
        client.clear();
    },
);

test.each([
    null,
    "",
    "light",
    "CLASSIC-DARK",
    '"classic-dark"',
    '{"id":"classic-dark"}',
    "__proto__",
    "future-skin",
])(
    "stored invalid skin %p falls back to the system without deleting other preferences",
    async (stored) => {
        const storage = new MemorySkinStorage();
        storage.values.set("unrelated", "keep");
        if (stored !== null)
            storage.values.set(ASYNCSTORAGE_APP_SKIN_KEY, stored);
        expect(await loadAppSkinPreference(storage)).toEqual({
            status: "loaded",
            skinId: "match-system",
        });
        expect(storage.values.get("unrelated")).toBe("keep");
    },
);

test("default adapter uses the app's AsyncStorage preference convention", async () => {
    await AsyncStorage.removeItem(ASYNCSTORAGE_APP_SKIN_KEY);
    expect(await saveAppSkinPreference("classic-dark")).toEqual({
        status: "saved",
    });
    expect(await AsyncStorage.getItem(ASYNCSTORAGE_APP_SKIN_KEY)).toBe(
        "classic-dark",
    );
    expect(await loadAppSkinPreference()).toEqual({
        status: "loaded",
        skinId: "classic-dark",
    });
    await AsyncStorage.setItem(ASYNCSTORAGE_APP_SKIN_KEY, '"classic-dark"');
    expect(await loadAppSkinPreference()).toEqual({
        status: "loaded",
        skinId: "match-system",
    });
    await AsyncStorage.removeItem(ASYNCSTORAGE_APP_SKIN_KEY);
});
