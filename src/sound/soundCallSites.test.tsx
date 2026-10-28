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

/**
 * End-to-end sound wiring through the real `@/src/sound` module (only the
 * platform player is faked): the 2.6 rebuilds moved the Settings switch
 * (, F2 `SwitchControl`) and the Home station switch ( * `useOptimisticStationSwitch` → `toggleInproxy`). These pin that each still
 * reaches the speaker, so a dropped call fails here rather than on a phone.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppState, Platform, Switch } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    AppAppearanceProvider,
    type SystemAppearance,
} from "@/src/appearance/AppAppearance";
import type { SkinPreferenceStorage } from "@/src/appearance/skinPreference";
import { SoundEffectsRow } from "@/src/components/settings/SettingsSections";
import {
    ASYNCSTORAGE_SOUND_ENABLED_KEY,
    QUERYKEY_INPROXY_KEYPAIR,
} from "@/src/constants";
import i18nService from "@/src/i18n/i18n";
import { InproxyProvider, useInproxyContext } from "@/src/inproxy/context";
import type { ConduitModuleAPI } from "@/src/inproxy/module";
import type { InproxyEvent } from "@/src/inproxy/types";
import { resetSoundStateForTesting } from "@/src/sound";
import { playEffect } from "@/src/sound/player";

jest.mock("@/src/sound/player", () => ({ playEffect: jest.fn() }));
jest.mock("expo-router", () => ({
    router: { canGoBack: jest.fn(() => true), back: jest.fn() },
    useRouter: () => ({ push: jest.fn() }),
}));
jest.mock("@/src/components/nav/useRyveAction", () => ({
    useRyveAction: () => ({ onOpenRyve: jest.fn() }),
}));

const played = jest.mocked(playEffect);
const lightSystem: SystemAppearance = {
    getColorScheme: () => "light",
    addChangeListener: () => ({ remove: () => {} }),
};
const memoryStorage: SkinPreferenceStorage = {
    getItem: async () => null,
    setItem: async () => {},
};

let nowMs = 1_000_000;
const platform = Platform.OS;
beforeAll(() => i18nService.initI18n());
beforeEach(async () => {
    resetSoundStateForTesting();
    played.mockClear();
    await AsyncStorage.clear();
    nowMs = 1_000_000;
    jest.spyOn(Date, "now").mockImplementation(() => nowMs);
    jest.spyOn(AppState, "addEventListener").mockReturnValue({
        remove: () => {},
    } as ReturnType<typeof AppState.addEventListener>);
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: "android",
    });
});
afterEach(() => {
    jest.restoreAllMocks();
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: platform,
    });
});

const mounted: ReactTestRenderer[] = [];
afterEach(async () => {
    for (const renderer of mounted.splice(0))
        await act(async () => renderer.unmount());
});

async function mount(children: React.ReactNode, client: QueryClient) {
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <AppAppearanceProvider
                    storage={memoryStorage}
                    systemAppearance={lightSystem}
                >
                    {children}
                </AppAppearanceProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("sound wiring test did not mount");
    mounted.push(renderer);
    return renderer;
}

test("Settings › Sound effects: the Android switch stores the preference and enabling plays a sample", async () => {
    const renderer = await mount(<SoundEffectsRow />, new QueryClient());
    const toggle = () =>
        renderer.root.find(
            (node) =>
                node.type === Switch &&
                node.props.testID === "settings-sound-toggle",
        );
    expect(toggle().props.value).toBe(true);
    // React Query notifies observers on a macrotask.
    const press = (enabled: boolean) =>
        act(async () => {
            toggle().props.onValueChange(enabled);
            await new Promise((resolve) => setTimeout(resolve, 0));
        });

    await press(false);
    expect(toggle().props.value).toBe(false);
    expect(await AsyncStorage.getItem(ASYNCSTORAGE_SOUND_ENABLED_KEY)).toBe(
        "false",
    );
    expect(played).not.toHaveBeenCalled();

    nowMs += 1_000;
    await press(true);
    expect(toggle().props.value).toBe(true);
    expect(await AsyncStorage.getItem(ASYNCSTORAGE_SOUND_ENABLED_KEY)).toBe(
        "true",
    );
    expect(played.mock.calls).toEqual([["successConfirm"]]);
});

test("Home station switch path: a user start plays going-live, a stop plays going-offline, a background start is silent", async () => {
    const client = new QueryClient();
    client.setQueryData([QUERYKEY_INPROXY_KEYPAIR], {
        privateKey: new Uint8Array(32),
        publicKey: new Uint8Array(32),
    });
    const listeners = new Set<(event: InproxyEvent) => void>();
    const nativeModule: ConduitModuleAPI = {
        paramsChanged: async () => {},
        toggleInProxy: async () => {},
        sendFeedback: async () => null,
        emitCurrentInproxyState: () => {},
        addInproxyEventListener: (listener) => {
            listeners.add(listener);
            return { remove: () => listeners.delete(listener) };
        },
        addIpcEventListener: () => ({ remove: () => {} }),
        logInfo: () => {},
        logWarn: () => {},
        logError: () => {},
    };
    const status = async (next: "RUNNING" | "STOPPED") =>
        act(async () => {
            listeners.forEach((listener) =>
                listener({ type: "proxyState", data: { status: next } }),
            );
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    let inproxy: ReturnType<typeof useInproxyContext> | undefined;
    function Consumer() {
        inproxy = useInproxyContext();
        return null;
    }
    await mount(
        <InproxyProvider module={nativeModule}>
            <Consumer />
        </InproxyProvider>,
        client,
    );
    const toggle = async () => {
        if (!inproxy) throw new Error("inproxy context not ready");
        await act(async () => inproxy?.toggleInproxy());
    };

    // Background (re)start without a user toggle: no activation sound.
    await status("RUNNING");
    expect(played).not.toHaveBeenCalled();

    nowMs += 1_000;
    await toggle();
    await status("STOPPED");
    expect(played.mock.calls).toEqual([["stationGoingOffline"]]);

    nowMs += 1_000;
    await toggle();
    await status("RUNNING");
    expect(played.mock.calls).toEqual([
        ["stationGoingOffline"],
        ["stationGoingLive"],
    ]);
});
