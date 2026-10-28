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
import { ed25519 } from "@noble/curves/ed25519";
import { base64nopad } from "@scure/base";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BackHandler, Platform, Pressable, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import { QRDisplay } from "@/src/components/QRDisplay";
import {
    type RyveFirstUseStore,
    createRyveFirstUseStore,
} from "@/src/components/ryve/ryveHandoff";
import {
    type RyveLinking,
    useRyveHandoff,
} from "@/src/components/ryve/useRyveHandoff";
import {
    type RyveClaimMaterial,
    getRyveInstallUrl,
} from "@/src/components/ryveClaim";
import {
    QUERYKEY_CONDUIT_NAME,
    QUERYKEY_INPROXY_KEYPAIR,
} from "@/src/constants";
import i18nService from "@/src/i18n/i18n";
import en from "@/src/i18n/locales/en/translation.json";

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
        Rect: mock("Rect"),
        Path: mock("Path"),
    };
});

// Fixture identity from a fixed test seed; not a real station key.
const privateKey = new Uint8Array(32).fill(7);
const KEY_PAIR = { privateKey, publicKey: ed25519.getPublicKey(privateKey) };
function fixtureClaim(seedByte: number): RyveClaimMaterial {
    const seed = new Uint8Array(32).fill(seedByte);
    return {
        version: 1,
        key: base64nopad.encode(
            new Uint8Array([...seed, ...ed25519.getPublicKey(seed)]),
        ),
    };
}
const HOSTED = fixtureClaim(2);
const RYVE_PREFIX = "network.ryve.app://(app)/conduits?claim=";

beforeAll(() => i18nService.initI18n());
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

function memoryFirstUse(seen = false): RyveFirstUseStore & {
    seen: () => boolean;
} {
    let value = seen ? "1" : null;
    const store = createRyveFirstUseStore("test", {
        getItem: async () => value,
        setItem: async (_key: string, next: string) => {
            value = next;
        },
    });
    return { ...store, seen: () => value === "1" };
}

function fakeLinking({
    installed = true,
    openFails = false,
    storeFails = false,
}: {
    installed?: boolean;
    openFails?: boolean;
    storeFails?: boolean;
} = {}): RyveLinking & { opened: string[] } {
    const opened: string[] = [];
    return {
        opened,
        canOpenURL: async () => installed,
        openURL: async (url: string) => {
            const store = !url.startsWith(RYVE_PREFIX);
            if ((store && storeFails) || (!store && openFails))
                throw new Error("cannot open");
            opened.push(url);
        },
    };
}

let modal: ReturnType<typeof useModal> | undefined;
function Trigger(props: Parameters<typeof useRyveHandoff>[0]) {
    const { onOpenRyve } = useRyveHandoff(props);
    modal = useModal();
    return (
        <Pressable
            testID="trigger"
            accessibilityRole="button"
            onPress={() => onOpenRyve(null)}
        />
    );
}

async function mount(
    props: Parameters<typeof useRyveHandoff>[0],
    { keyPair = KEY_PAIR as unknown }: { keyPair?: unknown } = {},
) {
    const client = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
        },
    });
    client.setQueryData([QUERYKEY_INPROXY_KEYPAIR], keyPair);
    client.setQueryData([QUERYKEY_CONDUIT_NAME], "Fixture Station");
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <ModalProvider>
                    <Trigger {...props} />
                    <ModalHost />
                </ModalProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    const mounted = renderer;
    return {
        renderer: mounted,
        async tap() {
            await act(async () => control(mounted, "trigger").props.onPress());
            await settle();
        },
        async press(testID: string) {
            await act(async () => control(mounted, testID).props.onPress());
            await settle();
        },
        exists: (testID: string) =>
            mounted.root.findAll((node) => node.props.testID === testID)
                .length > 0,
        texts: () =>
            mounted.root
                .findAllByType(Text)
                .map((node) => [node.props.children].flat().join("")),
        async dispose() {
            await act(async () => mounted.unmount());
            client.clear();
        },
    };
}

const control = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function",
        { deep: false },
    )[0];

async function settle() {
    for (let i = 0; i < 4; i++)
        await act(async () => {
            jest.advanceTimersByTime(200);
        });
}

describe("first tap explainer (option C)", () => {
    test.each([
        ["Not now", "ryve-explainer-secondary"],
        ["X", "ryve-explainer-close"],
        ["scrim", "ryve-explainer-scrim"],
    ])(
        "is consumed by the first tap when closed with %s; the next tap hands off",
        async (_name, closer) => {
            const firstUse = memoryFirstUse();
            const linking = fakeLinking();
            const h = await mount({
                hostedClaims: [],
                platform: "android",
                linking,
                firstUse,
            });
            try {
                await h.tap();
                expect(h.exists("ryve-explainer")).toBe(true);
                expect(h.texts()).toEqual(
                    expect.arrayContaining([
                        en.RYVE_EXPLAINER_TITLE_I18N.string,
                        en.RYVE_EXPLAINER_BODY_I18N.string,
                        en.OPEN_RYVE_I18N.string,
                        en.NOT_NOW_I18N.string,
                    ]),
                );
                expect(firstUse.seen()).toBe(true);
                await h.press(closer);
                expect(modal?.isOpen).toBe(false);
                expect(linking.opened).toEqual([]);
                await h.tap();
                expect(h.exists("ryve-explainer")).toBe(false);
                expect(linking.opened).toHaveLength(1);
                expect(linking.opened[0].startsWith(RYVE_PREFIX)).toBe(true);
            } finally {
                await h.dispose();
            }
        },
    );

    test("Android Back closes the explainer and consumes it too", async () => {
        const platform = Platform.OS;
        const handlers: (() => boolean)[] = [];
        jest.spyOn(BackHandler, "addEventListener").mockImplementation(
            (_event, handler) => {
                handlers.push(handler as () => boolean);
                return { remove: () => {} };
            },
        );
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: "android",
        });
        const firstUse = memoryFirstUse();
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking: fakeLinking(),
            firstUse,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-explainer")).toBe(true);
            await act(async () => {
                expect(handlers.at(-1)?.()).toBe(true);
            });
            await settle();
            expect(modal?.isOpen).toBe(false);
            expect(firstUse.seen()).toBe(true);
        } finally {
            await h.dispose();
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: platform,
            });
        }
    });

    test("Open Ryve closes the explainer, then opens Ryve's Conduits screen", async () => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking,
            firstUse: memoryFirstUse(),
        });
        try {
            await h.tap();
            await h.press("ryve-explainer-primary");
            expect(modal?.isOpen).toBe(false);
            expect(linking.opened).toHaveLength(1);
            expect(linking.opened[0].startsWith(RYVE_PREFIX)).toBe(true);
        } finally {
            await h.dispose();
        }
    });

    test("Ryve not installed: the first tap goes straight to Get Ryve and keeps the explainer for later", async () => {
        const firstUse = memoryFirstUse();
        const linking = fakeLinking({ installed: false });
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking,
            firstUse,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-get")).toBe(true);
            expect(h.exists("ryve-explainer")).toBe(false);
            expect(firstUse.seen()).toBe(false);
            await h.press("ryve-get-secondary");
            // Ryve installed later: now the first tap explains.
            jest.spyOn(linking, "canOpenURL").mockResolvedValue(true);
            await h.tap();
            expect(h.exists("ryve-explainer")).toBe(true);
            expect(firstUse.seen()).toBe(true);
        } finally {
            await h.dispose();
        }
    });

    test("an unreadable first-use flag shows the explainer rather than guessing", async () => {
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking: fakeLinking(),
            firstUse: createRyveFirstUseStore("test", {
                getItem: async () => {
                    throw new Error("storage");
                },
                setItem: async () => {
                    throw new Error("storage");
                },
            }),
        });
        try {
            await h.tap();
            expect(h.exists("ryve-explainer")).toBe(true);
        } finally {
            await h.dispose();
        }
    });
});

describe("later taps on Android", () => {
    test("Ryve not installed shows Get Ryve on every tap; Get Ryve ↗ opens Google Play", async () => {
        const linking = fakeLinking({ installed: false });
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking,
            firstUse: memoryFirstUse(true),
        });
        try {
            for (let i = 0; i < 2; i++) {
                await h.tap();
                expect(h.exists("ryve-get")).toBe(true);
                expect(h.texts()).toEqual(
                    expect.arrayContaining([
                        en.RYVE_GET_TITLE_I18N.string,
                        en.RYVE_GET_BODY_I18N.string,
                        en.GET_RYVE_EXTERNAL_I18N.string,
                        en.NOT_NOW_I18N.string,
                    ]),
                );
                await h.press("ryve-get-secondary");
                expect(modal?.isOpen).toBe(false);
            }
            await h.tap();
            await h.press("ryve-get-primary");
            expect(linking.opened).toEqual([getRyveInstallUrl("android")]);
            expect(modal?.isOpen).toBe(false);
        } finally {
            await h.dispose();
        }
    });

    test("a store that cannot be opened stays open with an inline notice", async () => {
        const linking = fakeLinking({ installed: false, storeFails: true });
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking,
            firstUse: memoryFirstUse(true),
        });
        try {
            await h.tap();
            await h.press("ryve-get-primary");
            expect(h.exists("ryve-get")).toBe(true);
            expect(h.texts()).toContain(en.RYVE_STORE_FAILURE_I18N.string);
        } finally {
            await h.dispose();
        }
    });

    test("an installed Ryve that refuses the link reports it; Try again repeats the handoff", async () => {
        const linking = fakeLinking({ openFails: true });
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking,
            firstUse: memoryFirstUse(true),
        });
        try {
            await h.tap();
            expect(h.exists("ryve-failure")).toBe(true);
            expect(h.texts()).toContain(en.RYVE_LINK_FAILURE_I18N.string);
            const open = jest.spyOn(linking, "openURL");
            await h.press("ryve-failure-primary");
            expect(open).toHaveBeenCalledTimes(1);
            expect(h.exists("ryve-failure")).toBe(true);
        } finally {
            await h.dispose();
        }
    });

    test("without a local station identity nothing is claimed, even with a hosted claim", async () => {
        const linking = fakeLinking();
        const h = await mount(
            {
                hostedClaims: [HOSTED],
                platform: "android",
                linking,
                firstUse: memoryFirstUse(true),
            },
            { keyPair: {} },
        );
        try {
            await h.tap();
            expect(h.exists("ryve-failure")).toBe(true);
            expect(h.texts()).toContain(
                en.RYVE_IDENTITY_UNAVAILABLE_I18N.string,
            );
            expect(linking.opened).toEqual([]);
        } finally {
            await h.dispose();
        }
    });

    test("leaving for Ryve leaves no modal open (return lands where the person left)", async () => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking,
            firstUse: memoryFirstUse(true),
        });
        try {
            await h.tap();
            expect(linking.opened).toHaveLength(1);
            expect(modal?.isOpen).toBe(false);
        } finally {
            await h.dispose();
        }
    });
});

describe("web (no install detection, no local identity)", () => {
    test("the first tap shows one panel with the explainer copy and the claim; later taps the claim panel", async () => {
        const firstUse = memoryFirstUse();
        const h = await mount({
            hostedClaims: [HOSTED],
            platform: "web",
            linking: fakeLinking(),
            firstUse,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim")).toBe(true);
            expect(h.exists("ryve-claim-explainer")).toBe(true);
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    en.RYVE_EXPLAINER_TITLE_I18N.string,
                    en.RYVE_EXPLAINER_BODY_I18N.string,
                ]),
            );
            expect(firstUse.seen()).toBe(true);
            await h.press("ryve-claim-close");
            await h.tap();
            expect(h.exists("ryve-claim")).toBe(true);
            expect(h.exists("ryve-claim-explainer")).toBe(false);
            expect(h.texts()).toContain(en.CLAIM_REWARDS_IN_RYVE_I18N.string);
        } finally {
            await h.dispose();
        }
    });

    test("without a claim, Get Ryve does not consume the explainer", async () => {
        const firstUse = memoryFirstUse();
        const h = await mount({
            hostedClaims: [],
            platform: "web",
            linking: fakeLinking(),
            firstUse,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-get")).toBe(true);
            expect(firstUse.seen()).toBe(false);
        } finally {
            await h.dispose();
        }
    });

    test("a malformed hosted claim is a truthful failure, not Get Ryve", async () => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: [{ version: 1, key: "h".repeat(86) }],
            platform: "web",
            linking,
            firstUse: memoryFirstUse(true),
        });
        try {
            await h.tap();
            expect(h.exists("ryve-failure")).toBe(true);
            expect(h.exists("ryve-get")).toBe(false);
            expect(h.texts()).toContain(en.RYVE_INVALID_CLAIM_I18N.string);
            expect(linking.opened).toEqual([]);
        } finally {
            await h.dispose();
        }
    });

    test("bundles: more than 16 stations show the explicit notice (Close only); nothing is sent", async () => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: Array.from({ length: 17 }, (_, i) =>
                fixtureClaim(20 + i),
            ),
            platform: "web",
            linking,
            firstUse: memoryFirstUse(true),
            bundles: true,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-failure")).toBe(true);
            expect(h.exists("ryve-failure-secondary")).toBe(false);
            expect(h.texts()).toContain(
                en.RYVE_TOO_MANY_BODY_I18N.string.replace("{{count}}", "17"),
            );
            await h.press("ryve-failure-primary");
            expect(modal?.isOpen).toBe(false);
            expect(linking.opened).toEqual([]);
        } finally {
            await h.dispose();
        }
    });

    test("bundles: a multi-station link renders a QR that carries the opened link", async () => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: [fixtureClaim(2), fixtureClaim(3), fixtureClaim(4)],
            platform: "web",
            linking,
            firstUse: memoryFirstUse(true),
            bundles: true,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim-qr-too-long")).toBe(false);
            await h.press("ryve-claim-qr-reveal");
            const qr = h.renderer.root.findAllByType(QRDisplay);
            expect(qr).toHaveLength(1);
            await h.press("ryve-claim-open");
            expect(linking.opened).toEqual([qr[0].props.data]);
        } finally {
            await h.dispose();
        }
    });

    test("bundles: a link with no legible QR shows the too-long message, Open in Ryve still works", async () => {
        const linking = fakeLinking();
        const h = await mount({
            // 16 stations: beyond QR version 40 at 2 px modules on any panel.
            hostedClaims: Array.from({ length: 16 }, (_, i) =>
                fixtureClaim(40 + i),
            ),
            platform: "web",
            linking,
            firstUse: memoryFirstUse(true),
            bundles: true,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim-qr-too-long")).toBe(true);
            expect(h.exists("ryve-claim-qr-reveal")).toBe(false);
            expect(h.texts()).toContain(en.RYVE_QR_TOO_LONG_I18N.string);
            await h.press("ryve-claim-open");
            expect(linking.opened).toHaveLength(1);
        } finally {
            await h.dispose();
        }
    });

    test("a hosted claim opens the claim panel; Open in Ryve and the QR carry one link", async () => {
        const linking = fakeLinking();
        const canOpen = jest.spyOn(linking, "canOpenURL");
        const h = await mount({
            hostedClaims: [HOSTED],
            platform: "web",
            linking,
            firstUse: memoryFirstUse(true),
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim")).toBe(true);
            await h.press("ryve-claim-qr-reveal");
            const qr = h.renderer.root.findAll(
                (node) =>
                    node.props.testID === "ryve-claim-qr-code" &&
                    typeof node.props.onPress === "function",
            )[0];
            expect(qr).toBeDefined();
            await h.press("ryve-claim-open");
            expect(linking.opened).toHaveLength(1);
            expect(linking.opened[0].startsWith(RYVE_PREFIX)).toBe(true);
            expect(canOpen).not.toHaveBeenCalled();
            await h.press("ryve-claim-get");
            expect(linking.opened[1]).toBe(getRyveInstallUrl("web"));
        } finally {
            await h.dispose();
        }
    });

    test("a refused Open in Ryve shows an inline notice instead of claiming success", async () => {
        const h = await mount({
            hostedClaims: [HOSTED],
            platform: "web",
            linking: fakeLinking({ openFails: true }),
            firstUse: memoryFirstUse(true),
        });
        try {
            await h.tap();
            await h.press("ryve-claim-open");
            expect(h.exists("ryve-claim-notice")).toBe(true);
        } finally {
            await h.dispose();
        }
    });

    test("no hosted claim shows Get Ryve (the Ryve site); the browser key is never claimed", async () => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: [],
            platform: "web",
            linking,
            firstUse: memoryFirstUse(true),
        });
        try {
            await h.tap();
            expect(h.exists("ryve-get")).toBe(true);
            await h.press("ryve-get-primary");
            expect(linking.opened).toEqual([getRyveInstallUrl("web")]);
        } finally {
            await h.dispose();
        }
    });
});

test("web store links open in a new tab so Conduit keeps its route; a blocked tab is reported", async () => {
    const platform = Platform.OS;
    const g = globalThis as unknown as { open?: unknown };
    const originalOpen = g.open;
    const tab = { opener: {} as unknown };
    const open = jest.fn().mockReturnValueOnce(tab).mockReturnValueOnce(null);
    g.open = open;
    Object.defineProperty(Platform, "OS", {
        configurable: true,
        value: "web",
    });
    const win = globalThis as unknown as { matchMedia?: unknown };
    const originalMatchMedia = win.matchMedia;
    win.matchMedia = () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
    });
    const h = await mount({
        hostedClaims: [],
        platform: "web",
        firstUse: memoryFirstUse(true),
    });
    try {
        await h.tap();
        await h.press("ryve-get-primary");
        expect(open).toHaveBeenCalledWith(getRyveInstallUrl("web"), "_blank");
        expect(tab.opener).toBeNull();
        expect(modal?.isOpen).toBe(false);
        await h.tap();
        await h.press("ryve-get-primary");
        expect(h.exists("ryve-get-notice")).toBe(true);
    } finally {
        await h.dispose();
        g.open = originalOpen;
        win.matchMedia = originalMatchMedia;
        Object.defineProperty(Platform, "OS", {
            configurable: true,
            value: platform,
        });
    }
});
