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
 * acceptance (“one Conduit ID everywhere”): every Ryve
 * entry — the OAT button (real `AppBottomNav` → `FloatingBottomNav`) and
 * Settings › Rewards (real `RewardsRow`) — is tapped, and the claim payload
 * each one actually hands over (Android: the URL opened; web: the Open in
 * Ryve URL and the QR's data) is decoded and compared with the acknowledged
 * identity: Android's station key pair (the `conduitKeyPair` query the
 * inproxy owner runs with, proxy ID = Dashboard's This Device) or the
 * hosted conduit's `proxy_id` from the conduits snapshot. Shared code alone
 * is not taken as proof. All identities are fixtures from fixed test seeds.
 */
import { ed25519 } from "@noble/curves/ed25519";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { base64nopad, base64url } from "@scure/base";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import { InteractionManager, Platform } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { AppBottomNav } from "@/src/components/AppBottomNav";
import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { RevealableQR } from "@/src/components/RevealableQR";
import { RYVE_EXPLAINER_SEEN_STORAGE_KEY } from "@/src/components/ryve/ryveHandoff";
import { RewardsRow } from "@/src/components/settings/SettingsSections";
import {
    QUERYKEY_CONDUIT_NAME,
    QUERYKEY_INPROXY_KEYPAIR,
} from "@/src/constants";
import i18nService from "@/src/i18n/i18n";
import { getProxyId } from "@/src/inproxy/utils";
import { NavigationClearanceProvider } from "@/src/layout/NavigationClearance";
import { NavigationScrollProvider } from "@/src/layout/NavigationScroll";

const mockOpened: string[] = [];
const mockLinking = { installed: true };
jest.mock("expo-linking", () => ({
    canOpenURL: jest.fn(async () => mockLinking.installed),
    openURL: jest.fn(async (url: string) => {
        mockOpened.push(url);
    }),
}));
jest.mock("expo-router", () => ({
    usePathname: () => "/settings",
    useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
}));
jest.mock("expo-blur", () => ({
    BlurView: "BlurView",
    BlurTargetView: "BlurTargetView",
}));
jest.mock("react-native-svg", () => {
    const React = require("react");
    const mock = (name: string) => {
        const Component = (props: Record<string, unknown>) =>
            React.createElement(name, props);
        Component.displayName = name;
        return Component;
    };
    return {
        __esModule: true,
        default: mock("Svg"),
        Svg: mock("Svg"),
        Rect: mock("Rect"),
        Path: mock("Path"),
        Circle: mock("Circle"),
        G: mock("G"),
        Defs: mock("Defs"),
        LinearGradient: mock("LinearGradient"),
        Stop: mock("Stop"),
    };
});
jest.mock("@/src/app/(app)/hosted-dashboard", () => ({}));
jest.mock("@/src/app/(app)/settings", () => ({}));

// The provider exposes `selectHostedRyveClaim(conduitsSnapshot.conduits)`
// (pinned in ConduitActionsContext.test); the same function runs here.
const mockActions: { conduits: HostedConduitFixture[] } = { conduits: [] };
jest.mock("@/src/components/ConduitActionsContext", () => ({
    useConduitActions: () => ({
        hostedRyveClaim: jest
            .requireActual("@/src/components/ryve/ryveHandoff")
            .selectHostedRyveClaim(mockActions.conduits),
    }),
}));

interface HostedConduitFixture {
    readonly conduit_id: string;
    readonly proxy_id: string;
    readonly ryve_claim?: {
        version: number;
        key: string;
        default_name?: string;
    };
}

const CONDUITS_DESTINATION = "network.ryve.app://(app)/conduits";

/** Deterministic fixture key pair (never a real station key). */
function fixtureKeyPair(seed: number) {
    const privateKey = new Uint8Array(32).fill(seed);
    return {
        privateKey,
        publicKey: new Uint8Array(ed25519.getPublicKey(privateKey)),
    };
}

function proxyIdOf(publicKey: Uint8Array): string {
    return base64nopad.encode(ed25519.utils.toMontgomery(publicKey));
}

const LOCAL = fixtureKeyPair(3);
const LOCAL_PROXY_ID = getProxyId(LOCAL);
const LOCAL_NAME = "Fixture Phone";

function hostedConduit(seed: number, name: string): HostedConduitFixture {
    const pair = fixtureKeyPair(seed);
    const both = new Uint8Array(64);
    both.set(pair.privateKey, 0);
    both.set(pair.publicKey, 32);
    return {
        conduit_id: `conduit-${seed}`,
        proxy_id: proxyIdOf(pair.publicKey),
        ryve_claim: {
            version: 1,
            key: base64nopad.encode(both),
            default_name: name,
        },
    };
}

const CLOUD = hostedConduit(5, "Fixture Cloud");
const CLOUD_2 = hostedConduit(6, "Fixture Cloud Two");
const PERSONAL_ONLY: HostedConduitFixture = {
    conduit_id: "conduit-personal",
    proxy_id: proxyIdOf(fixtureKeyPair(8).publicKey),
};

interface DecodedClaim {
    readonly destination: string;
    readonly version: number;
    readonly name?: string;
    readonly proxyId: string;
    readonly keyPairConsistent: boolean;
}

/** Decodes a claim link in-test; asserts structure, returns derived identity only. */
function decodeClaim(link: string): DecodedClaim {
    const [destination, encoded] = link.split("?claim=");
    const payload = JSON.parse(
        new TextDecoder().decode(base64url.decode(encoded)),
    ) as { version: number; data: { key: string; name?: string } };
    const pair = base64nopad.decode(payload.data.key);
    expect(pair).toHaveLength(64);
    const privateKey = pair.slice(0, 32);
    const publicKey = pair.slice(32);
    return {
        destination,
        version: payload.version,
        name: payload.data.name,
        proxyId: proxyIdOf(publicKey),
        keyPairConsistent:
            base64nopad.encode(ed25519.getPublicKey(privateKey)) ===
            base64nopad.encode(publicKey),
    };
}

beforeAll(() => i18nService.initI18n());
beforeEach(async () => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.spyOn(InteractionManager, "runAfterInteractions").mockReturnValue({
        cancel: () => {},
        then: jest.fn(),
        done: jest.fn(),
    } as unknown as ReturnType<typeof InteractionManager.runAfterInteractions>);
    mockOpened.length = 0;
    mockLinking.installed = true;
    await AsyncStorage.setItem(RYVE_EXPLAINER_SEEN_STORAGE_KEY, "1");
});
afterEach(async () => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    await AsyncStorage.clear();
});

async function withPlatform<T>(os: string, run: () => Promise<T>) {
    const original = Platform.OS;
    const win = globalThis as unknown as { matchMedia?: unknown };
    const originalMatchMedia = win.matchMedia;
    Object.defineProperty(Platform, "OS", { configurable: true, value: os });
    // Web preference hooks (reduced motion/transparency) read matchMedia.
    if (os === "web")
        win.matchMedia = () => ({
            matches: false,
            addEventListener: () => {},
            removeEventListener: () => {},
        });
    try {
        return await run();
    } finally {
        win.matchMedia = originalMatchMedia;
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: original,
        });
    }
}

async function mount({
    keyPair,
    conduits,
}: {
    keyPair: unknown;
    conduits: HostedConduitFixture[];
}) {
    mockActions.conduits = conduits;
    const client = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
        },
    });
    client.setQueryData([QUERYKEY_INPROXY_KEYPAIR], keyPair);
    client.setQueryData([QUERYKEY_CONDUIT_NAME], LOCAL_NAME);
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <SafeAreaInsetsContext.Provider
                    value={{ top: 0, bottom: 0, left: 0, right: 0 }}
                >
                    <NavigationClearanceProvider>
                        <ModalProvider>
                            <NavigationScrollProvider>
                                <RewardsRow />
                                <AppBottomNav />
                            </NavigationScrollProvider>
                            <ModalHost />
                        </ModalProvider>
                    </NavigationClearanceProvider>
                </SafeAreaInsetsContext.Provider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    const mounted = renderer;
    const press = async (testID: string) => {
        await act(async () =>
            mounted.root
                .findAll(
                    (node) =>
                        node.props.testID === testID &&
                        typeof node.props.onPress === "function",
                    { deep: false },
                )[0]
                .props.onPress(),
        );
        for (let i = 0; i < 4; i++)
            await act(async () => {
                jest.advanceTimersByTime(200);
            });
    };
    const exists = (testID: string) =>
        mounted.root.findAll((node) => node.props.testID === testID).length > 0;
    return {
        press,
        exists,
        /** Taps an entry and returns every claim link it handed over. */
        async claimFrom(entry: "nav-ryve" | "settings-rewards") {
            mockOpened.length = 0;
            await press(entry);
            const links: string[] = [];
            if (Platform.OS === "web" && exists("ryve-claim")) {
                links.push(mounted.root.findByType(RevealableQR).props.data);
                await press("ryve-claim-open");
                await press("ryve-claim-close");
            }
            links.push(...mockOpened.filter((url) => url.includes("?claim=")));
            return links;
        },
        async dispose() {
            await act(async () => mounted.unmount());
            client.clear();
        },
    };
}

const ENTRIES = ["nav-ryve", "settings-rewards"] as const;

describe("Android: OAT and Settings › Rewards claim this device's station", () => {
    test.each([
        ["local only", []],
        ["local and hosted", [CLOUD]],
        ["local and several hosted", [PERSONAL_ONLY, CLOUD_2, CLOUD]],
    ] as const)("%s", async (_case, conduits) =>
        withPlatform("android", async () => {
            const h = await mount({ keyPair: LOCAL, conduits: [...conduits] });
            try {
                const perEntry: DecodedClaim[] = [];
                for (const entry of ENTRIES) {
                    const links = await h.claimFrom(entry);
                    expect(links).toHaveLength(1);
                    perEntry.push(decodeClaim(links[0]));
                }
                for (const claim of perEntry) {
                    expect(claim.destination).toBe(CONDUITS_DESTINATION);
                    expect(claim.version).toBe(1);
                    expect(claim.keyPairConsistent).toBe(true);
                    expect(claim.proxyId).toBe(LOCAL_PROXY_ID);
                    expect(claim.name).toBe(LOCAL_NAME);
                    for (const hosted of conduits)
                        expect(claim.proxyId).not.toBe(hosted.proxy_id);
                }
                expect(perEntry[0]).toEqual(perEntry[1]);
            } finally {
                await h.dispose();
            }
        }),
    );

    test("hosted only (no local key pair): neither entry substitutes the hosted claim", async () =>
        withPlatform("android", async () => {
            const h = await mount({ keyPair: {}, conduits: [CLOUD] });
            try {
                for (const entry of ENTRIES) {
                    expect(await h.claimFrom(entry)).toEqual([]);
                    expect(h.exists("ryve-failure")).toBe(true);
                    await h.press("ryve-failure-secondary");
                }
            } finally {
                await h.dispose();
            }
        }));

    test("Ryve not installed: both entries show Get Ryve and hand over nothing", async () =>
        withPlatform("android", async () => {
            mockLinking.installed = false;
            const h = await mount({ keyPair: LOCAL, conduits: [CLOUD] });
            try {
                for (const entry of ENTRIES) {
                    expect(await h.claimFrom(entry)).toEqual([]);
                    expect(h.exists("ryve-get")).toBe(true);
                    await h.press("ryve-get-secondary");
                }
            } finally {
                await h.dispose();
            }
        }));
});

describe("web: OAT and Settings › Rewards claim the account's hosted station", () => {
    test.each([
        ["hosted only", null, [CLOUD], CLOUD],
        ["browser key pair and hosted", LOCAL, [CLOUD], CLOUD],
        ["several hosted", null, [PERSONAL_ONLY, CLOUD, CLOUD_2], CLOUD],
    ] as const)("%s", async (_case, keyPair, conduits, expected) =>
        withPlatform("web", async () => {
            const h = await mount({ keyPair, conduits: [...conduits] });
            try {
                const all: DecodedClaim[] = [];
                for (const entry of ENTRIES) {
                    const links = await h.claimFrom(entry);
                    // QR data and the Open in Ryve URL.
                    expect(links).toHaveLength(2);
                    expect(links[0]).toBe(links[1]);
                    all.push(decodeClaim(links[0]));
                }
                for (const claim of all) {
                    expect(claim.destination).toBe(CONDUITS_DESTINATION);
                    expect(claim.keyPairConsistent).toBe(true);
                    expect(claim.proxyId).toBe(expected.proxy_id);
                    expect(claim.proxyId).not.toBe(LOCAL_PROXY_ID);
                    // The local alias (same browser) names it, as on base.
                    expect(claim.name).toBe(LOCAL_NAME);
                }
                expect(all[0]).toEqual(all[1]);
            } finally {
                await h.dispose();
            }
        }),
    );

    test("no hosted claim: both entries show Get Ryve and hand over nothing", async () =>
        withPlatform("web", async () => {
            const h = await mount({
                keyPair: LOCAL,
                conduits: [PERSONAL_ONLY],
            });
            try {
                for (const entry of ENTRIES) {
                    expect(await h.claimFrom(entry)).toEqual([]);
                    expect(h.exists("ryve-get")).toBe(true);
                    await h.press("ryve-get-secondary");
                }
                expect(Linking.canOpenURL).not.toHaveBeenCalled();
            } finally {
                await h.dispose();
            }
        }));
});

test("the first tap from either entry consumes the shared explainer", async () =>
    withPlatform("android", async () => {
        await AsyncStorage.clear();
        const h = await mount({ keyPair: LOCAL, conduits: [] });
        try {
            await h.press("settings-rewards");
            expect(h.exists("ryve-explainer")).toBe(true);
            await h.press("ryve-explainer-secondary");
            expect(await h.claimFrom("nav-ryve")).toHaveLength(1);
            expect(h.exists("ryve-explainer")).toBe(false);
        } finally {
            await h.dispose();
        }
    }));
