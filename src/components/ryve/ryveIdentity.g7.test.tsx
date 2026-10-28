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
 * acceptance (, `ryve-claim-bundles.md` sender check):
 * from one fixed snapshot, every Ryve entry — the OAT button (real
 * `AppBottomNav` → `FloatingBottomNav`) and Settings › Rewards (real
 * `RewardsRow`) — is tapped, and what each actually hands over (Android:
 * the URL opened; web: the Open in Ryve URL and the QR data when the QR
 * fits) is decoded with an independent decoder (Node `URL`-free string
 * parsing, `Buffer` base64url/base64, `@noble/curves`). It asserts the
 * exact destination, a single `claim` parameter, and that the set of
 * derived Ed25519 public keys equals the eligible acknowledged identities
 * of that snapshot — Android's station key pair (the `conduitKeyPair`
 * query the inproxy owner runs with) and/or the hosted conduits' claims —
 * with the release gate OFF (single station) and ON (bundle, the default).
 * On web the claim QR's content is present for every case (bundles of up
 * to 3 stations now fit) and must equal the opened link; that `QRDisplay`
 * encodes exactly its data is pinned against an independent encoder in
 * `QRDisplay.test.tsx`. Fixture keys from fixed seeds only, including the
 * spec's 0x01/0x02 fixture.
 */
import { ed25519 } from "@noble/curves/ed25519";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { base64nopad } from "@scure/base";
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
    // AppBottomNav reads the (app) stack for tab switches / Back.
    useRootNavigationState: () => undefined,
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

// The provider exposes `selectHostedRyveClaims(conduitsSnapshot.conduits)`
// (pinned in ConduitActionsContext.test); the same function runs here.
const mockActions: { conduits: HostedConduitFixture[] } = { conduits: [] };
jest.mock("@/src/components/ConduitActionsContext", () => ({
    useConduitActions: () => ({
        hostedRyveClaims: jest
            .requireActual("@/src/components/ryve/ryveHandoff")
            .selectHostedRyveClaims(mockActions.conduits),
    }),
}));
// The release gate as the owner reads it (`EXPO_PUBLIC_RYVE_CLAIM_BUNDLES`;
// ON unless the build sets it to 0). Tests that don't set it run the default.
const mockGate = { on: true };
jest.mock("@/src/components/ryve/ryveHandoff", () => {
    const actual = jest.requireActual("@/src/components/ryve/ryveHandoff");
    return {
        ...actual,
        ryveClaimBundlesEnabled: () => mockGate.on,
    };
});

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
const SPEC_LINK =
    "network.ryve.app://(app)/conduits?claim=eyJ2ZXJzaW9uIjoyLCJkYXRhIjp7InN0YXRpb25zIjpbeyJzb3VyY2UiOiJsb2NhbCIsImtleSI6IkFRRUJBUUVCQVFFQkFRRUJBUUVCQVFFQkFRRUJBUUVCQVFFQkFRRUJBUUdLaU9QZGRBbnhsZjFTMnkwOHVsMXl5bWNKdngyVUVodnpkSWdCdEE5dlhBIiwibmFtZSI6IlRlc3QgcGhvbmUifSx7InNvdXJjZSI6Imhvc3RlZCIsImtleSI6IkFnSUNBZ0lDQWdJQ0FnSUNBZ0lDQWdJQ0FnSUNBZ0lDQWdJQ0FnSUNBZ0tCT1hjT3FIMFhYMWFqVkdiRFRIN015NDJLa2JUdU42SmQ5ZzliajhtemxBIiwibmFtZSI6IlRlc3QgaG9zdGVkIn1dfX0=";

/** Deterministic fixture key pair (never a real station key). */
function fixtureKeyPair(seed: number) {
    const privateKey = new Uint8Array(32).fill(seed);
    return {
        privateKey,
        publicKey: new Uint8Array(ed25519.getPublicKey(privateKey)),
    };
}

/** Station identity as Ryve defines it: base64 (no padding) Ed25519 public key. */
function identityOf(publicKey: Uint8Array): string {
    return base64nopad.encode(publicKey);
}

// Spec fixture: station 0 (seed 0x01) is this phone, station 1 (0x02) hosted.
const LOCAL = fixtureKeyPair(0x01);
const LOCAL_ID = identityOf(LOCAL.publicKey);
const LOCAL_NAME = "Test phone";

function hostedConduit(seed: number, name: string): HostedConduitFixture {
    const pair = fixtureKeyPair(seed);
    return {
        conduit_id: `conduit-${seed}`,
        proxy_id: base64nopad.encode(
            ed25519.utils.toMontgomery(pair.publicKey),
        ),
        ryve_claim: {
            version: 1,
            key: base64nopad.encode(
                new Uint8Array([...pair.privateKey, ...pair.publicKey]),
            ),
            default_name: name,
        },
    };
}
/** Expected identity of a hosted conduit's claim (its key's public half). */
const idOfConduit = (conduit: HostedConduitFixture) =>
    identityOf(base64nopad.decode(conduit.ryve_claim!.key).slice(32));

const CLOUD = hostedConduit(0x02, "Test hosted");
const CLOUD_B = hostedConduit(0x03, "Cloud B");
const CLOUD_C = hostedConduit(0x04, "Cloud C");
const PERSONAL_ONLY: HostedConduitFixture = {
    conduit_id: "conduit-personal",
    proxy_id: "personal-proxy",
};
/** The same identity as this phone, reported by the account. */
const DUPLICATE_OF_LOCAL: HostedConduitFixture = {
    conduit_id: "conduit-dup",
    proxy_id: "dup",
    ryve_claim: { ...hostedConduit(0x01, "Duplicate").ryve_claim! },
};
const SEVENTEEN = Array.from({ length: 17 }, (_, i) =>
    hostedConduit(0x20 + i, `Cloud ${i}`),
);

interface Decoded {
    readonly destination: string;
    readonly claimParams: number;
    readonly version: number;
    readonly stations: readonly {
        readonly identity: string;
        readonly source?: string;
        readonly name?: string;
        readonly keyConsistent: boolean;
    }[];
}

/**
 * Independent decoder: string-split destination and query, Node `Buffer`
 * base64url → UTF-8 JSON, `Buffer` base64 keys, seed → public key via
 * `@noble/curves`. Returns identities only (never key material).
 */
function independentDecode(link: string): Decoded {
    const queryAt = link.indexOf("?");
    const destination = link.slice(0, queryAt);
    const params = link
        .slice(queryAt + 1)
        .split("&")
        .map((pair) => pair.split("="))
        .map(([name, ...value]) => [
            decodeURIComponent(name),
            decodeURIComponent(value.join("=")),
        ]);
    const claims = params.filter(([name]) => name === "claim");
    const json = JSON.parse(
        Buffer.from(claims[0][1], "base64url").toString("utf8"),
    ) as {
        version: number;
        data: {
            key?: string;
            name?: string;
            stations?: { source: string; key: string; name?: string }[];
        };
    };
    const raw =
        json.version === 2
            ? (json.data.stations ?? [])
            : [{ key: json.data.key!, name: json.data.name }];
    return {
        destination,
        claimParams: claims.length,
        version: json.version,
        stations: raw.map((station) => {
            const bytes = Buffer.from(station.key, "base64");
            expect(station.key).toHaveLength(86);
            expect(bytes).toHaveLength(64);
            const supplied = new Uint8Array(bytes.subarray(32));
            const derived = ed25519.getPublicKey(
                new Uint8Array(bytes.subarray(0, 32)),
            );
            return {
                identity: identityOf(supplied),
                source: "source" in station ? station.source : undefined,
                name: station.name,
                keyConsistent: identityOf(derived) === identityOf(supplied),
            };
        }),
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
    mockGate.on = true;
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
        /** Taps an entry; every claim link it handed over (QR data first on web). */
        async claimFrom(entry: "nav-ryve" | "settings-rewards") {
            mockOpened.length = 0;
            await press(entry);
            const links: string[] = [];
            if (Platform.OS === "web" && exists("ryve-claim")) {
                const qr = mounted.root.findAllByType(RevealableQR);
                if (qr.length) links.push(qr[0].props.data);
                else expect(exists("ryve-claim-qr-too-long")).toBe(true);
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

type Snapshot = {
    readonly platform: "android" | "web";
    readonly local: boolean;
    readonly conduits: readonly HostedConduitFixture[];
};

/** The eligible acknowledged identities of a snapshot under the gate. */
function expectedIdentities(snapshot: Snapshot, gate: boolean): string[] {
    const hosted = snapshot.conduits
        .filter((conduit) => conduit.ryve_claim)
        .map(idOfConduit);
    const all = [
        ...(snapshot.platform === "android" && snapshot.local
            ? [LOCAL_ID]
            : []),
        ...hosted,
    ];
    const unique = [...new Set(all)];
    return gate ? unique : unique.slice(0, 1);
}

const CASES: readonly [string, Snapshot][] = [
    ["Android local only", { platform: "android", local: true, conduits: [] }],
    [
        "Android local + hosted",
        { platform: "android", local: true, conduits: [CLOUD] },
    ],
    [
        "Android local + several hosted",
        {
            platform: "android",
            local: true,
            conduits: [PERSONAL_ONLY, CLOUD, CLOUD_B, CLOUD_C],
        },
    ],
    [
        "Android duplicate identity (account reports this phone)",
        {
            platform: "android",
            local: true,
            conduits: [DUPLICATE_OF_LOCAL, CLOUD],
        },
    ],
    ["web hosted only", { platform: "web", local: false, conduits: [CLOUD] }],
    [
        "web browser key + hosted",
        { platform: "web", local: true, conduits: [CLOUD] },
    ],
    [
        "web several hosted",
        {
            platform: "web",
            local: false,
            conduits: [PERSONAL_ONLY, CLOUD, CLOUD_B],
        },
    ],
    [
        "web duplicate identity",
        {
            platform: "web",
            local: false,
            conduits: [CLOUD, { ...CLOUD, conduit_id: "conduit-2" }],
        },
    ],
];

describe.each([
    ["gate OFF", false],
    ["gate ON", true],
] as const)("%s", (_gate, gate) => {
    test.each(CASES)("%s", async (_name, snapshot) =>
        withPlatform(snapshot.platform, async () => {
            mockGate.on = gate;
            const h = await mount({
                keyPair: snapshot.local ? LOCAL : {},
                conduits: [...snapshot.conduits],
            });
            try {
                const expected = expectedIdentities(snapshot, gate);
                const decoded: Decoded[] = [];
                for (const entry of ENTRIES) {
                    const links = await h.claimFrom(entry);
                    // Web: the QR is shown for every case here (bundles of
                    // up to 3 stations fit the panel) and its content is
                    // the opened link. Android: the opened link.
                    expect(links).toHaveLength(
                        snapshot.platform === "web" ? 2 : 1,
                    );
                    expect(new Set(links).size).toBe(1);
                    decoded.push(independentDecode(links[0]));
                }
                for (const claim of decoded) {
                    expect(claim.destination).toBe(CONDUITS_DESTINATION);
                    expect(claim.claimParams).toBe(1);
                    expect(claim.version).toBe(expected.length > 1 ? 2 : 1);
                    const ids = claim.stations.map((s) => s.identity);
                    // Exactly the eligible set: none missing/extra, each once.
                    expect(ids).toHaveLength(new Set(ids).size);
                    expect(new Set(ids)).toEqual(new Set(expected));
                    for (const station of claim.stations)
                        expect(station.keyConsistent).toBe(true);
                    if (claim.version === 2) {
                        expect(claim.stations[0].source).toBe(
                            snapshot.platform === "android"
                                ? "local"
                                : "hosted",
                        );
                        expect(
                            claim.stations
                                .slice(snapshot.platform === "android" ? 1 : 0)
                                .every((s) => s.source === "hosted"),
                        ).toBe(true);
                    }
                }
                expect(decoded[0]).toEqual(decoded[1]);
            } finally {
                await h.dispose();
            }
        }),
    );

    test("Android hosted only (no local key pair): nothing is handed over", async () =>
        withPlatform("android", async () => {
            mockGate.on = gate;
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

    test("web without a hosted claim: Get Ryve, nothing handed over", async () =>
        withPlatform("web", async () => {
            mockGate.on = gate;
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

    test.each(["android", "web"] as const)(
        "%s more than 16 eligible stations",
        async (platform) =>
            withPlatform(platform, async () => {
                mockGate.on = gate;
                const h = await mount({ keyPair: LOCAL, conduits: SEVENTEEN });
                try {
                    for (const entry of ENTRIES) {
                        const links = await h.claimFrom(entry);
                        if (gate) {
                            // Explicit notice; never a truncated bundle.
                            expect(links).toEqual([]);
                            expect(h.exists("ryve-failure")).toBe(true);
                            await h.press("ryve-failure-primary");
                        } else {
                            // Gate OFF: the documented single station.
                            const claim = independentDecode(links[0]);
                            expect(
                                claim.stations.map((s) => s.identity),
                            ).toEqual([
                                platform === "android"
                                    ? LOCAL_ID
                                    : idOfConduit(SEVENTEEN[0]),
                            ]);
                        }
                    }
                } finally {
                    await h.dispose();
                }
            }),
    );
});

test("gate ON, Android local + hosted: both entries hand over the spec fixture's exact link", async () =>
    withPlatform("android", async () => {
        mockGate.on = true;
        const h = await mount({ keyPair: LOCAL, conduits: [CLOUD] });
        try {
            for (const entry of ENTRIES)
                expect(await h.claimFrom(entry)).toEqual([SPEC_LINK]);
        } finally {
            await h.dispose();
        }
    }));

test("Ryve not installed (Android): both entries show Get Ryve and hand over nothing", async () =>
    withPlatform("android", async () => {
        mockLinking.installed = false;
        await AsyncStorage.clear();
        const h = await mount({ keyPair: LOCAL, conduits: [CLOUD] });
        try {
            for (const entry of ENTRIES) {
                expect(await h.claimFrom(entry)).toEqual([]);
                expect(h.exists("ryve-get")).toBe(true);
                expect(h.exists("ryve-explainer")).toBe(false);
                await h.press("ryve-get-secondary");
            }
            // Fewest taps: the explainer was not consumed.
            expect(
                await AsyncStorage.getItem(RYVE_EXPLAINER_SEEN_STORAGE_KEY),
            ).toBeNull();
        } finally {
            await h.dispose();
        }
    }));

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
