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
import * as Haptics from "expo-haptics";
import React from "react";
import { BackHandler, Platform, Pressable, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import { QRDisplay } from "@/src/components/QRDisplay";
import {
    type HostedRyveClaimsStatus,
    type HostedRyveClaimsStore,
    createHostedRyveClaimsStore,
} from "@/src/components/ryve/ryveHandoff";
import {
    type RyveLinking,
    useRyveHandoff,
} from "@/src/components/ryve/useRyveHandoff";
import {
    type RyveClaimMaterial,
    getRyveInstallUrl,
} from "@/src/components/ryveClaim";
import { Button } from "@/src/components/ui/Button";
import {
    QUERYKEY_CONDUIT_NAME,
    QUERYKEY_INPROXY_KEYPAIR,
    RYVE_CONDUITS_DEEP_LINK,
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
const RYVE_APP = "network.ryve.app://";

beforeAll(() => i18nService.initI18n());
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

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
            const store = !url.startsWith(RYVE_APP);
            if ((store && storeFails) || (!store && openFails))
                throw new Error("cannot open");
            opened.push(url);
        },
    };
}

/**
 * The owner's options, with the hosted claims as plain values: `mount`
 * publishes them to a store that, like `ConduitActionsProvider`'s, outlives
 * the launcher.
 */
type HandoffProps = Omit<
    Parameters<typeof useRyveHandoff>[0],
    "hostedClaims"
> & {
    readonly hostedClaims: readonly RyveClaimMaterial[];
    readonly hostedClaimsStatus?: HostedRyveClaimsStatus;
    readonly refreshHostedClaims?: () => Promise<void>;
};

/** Publishes the hosted claims, as `ConduitActionsProvider` does. */
function Publisher({
    store,
    props,
}: {
    readonly store: HostedRyveClaimsStore;
    readonly props: HandoffProps;
}) {
    React.useLayoutEffect(() => {
        store.publish({
            claims: props.hostedClaims,
            status: props.hostedClaimsStatus ?? "ready",
            refresh: props.refreshHostedClaims,
        });
    });
    return null;
}

let modal: ReturnType<typeof useModal> | undefined;
function Trigger({
    store,
    props: {
        hostedClaims: _claims,
        hostedClaimsStatus: _status,
        refreshHostedClaims: _refresh,
        ...options
    },
}: {
    readonly store: HostedRyveClaimsStore;
    readonly props: HandoffProps;
}) {
    const { onOpenRyve } = useRyveHandoff({ ...options, hostedClaims: store });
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
    props: HandoffProps,
    { keyPair = KEY_PAIR as unknown }: { keyPair?: unknown } = {},
) {
    const store = createHostedRyveClaimsStore();
    const client = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
        },
    });
    client.setQueryData([QUERYKEY_INPROXY_KEYPAIR], keyPair);
    client.setQueryData([QUERYKEY_CONDUIT_NAME], "Fixture Station");
    const tree = (current: HandoffProps, launcher = true) => (
        <QueryClientProvider client={client}>
            <ModalProvider>
                <Publisher store={store} props={current} />
                {launcher ? <Trigger store={store} props={current} /> : null}
                <ModalHost />
            </ModalProvider>
        </QueryClientProvider>
    );
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(tree(props));
    });
    if (!renderer) throw new Error("did not mount");
    const mounted = renderer;
    return {
        renderer: mounted,
        client,
        store,
        /** Re-renders the owner with a new snapshot (the modal stays open). */
        async update(next: HandoffProps) {
            await act(async () => mounted.update(tree(next)));
            await settle();
        },
        /**
         * Unmounts the control that opened the modal (a route change under
         * it); the hosted claims store keeps publishing `next`.
         */
        async unmountLauncher(next: HandoffProps) {
            await act(async () => mounted.update(tree(next, false)));
            await settle();
        },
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
        /** The modal's buttons in order: testID and variant. */
        buttons: () =>
            mounted.root
                .findAllByType(Button)
                .map((node) => [
                    node.props.testID as string,
                    (node.props.variant as string | undefined) ?? "primary",
                ]),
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

/** The claim the QR encodes, shown without a tap (desktop browser). */
function shownQRData(h: Awaited<ReturnType<typeof mount>>) {
    const qr = h.renderer.root.findAllByType(QRDisplay);
    expect(qr).toHaveLength(1);
    return qr[0].props.data as string;
}

/** The claim the revealed QR encodes (reveals it first). */
async function revealedQRData(h: Awaited<ReturnType<typeof mount>>) {
    await h.press("ryve-claim-qr-reveal");
    const qr = h.renderer.root.findAllByType(QRDisplay);
    expect(qr).toHaveLength(1);
    return qr[0].props.data as string;
}

describe("Android: every tap opens the Ryve claim modal", () => {
    test("Ryve installed: explainer copy, Open in Ryve and the claim QR carry one link; Open in Ryve closes the modal", async () => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking,
        });
        try {
            for (let i = 0; i < 2; i++) {
                await h.tap();
                // Tapping alone hands nothing over: the modal opens every time.
                expect(linking.opened).toEqual([]);
                expect(h.exists("ryve-claim")).toBe(true);
                expect(h.texts()).toEqual(
                    expect.arrayContaining([
                        en.RYVE_EXPLAINER_TITLE_I18N.string,
                        en.RYVE_EXPLAINER_BODY_I18N.string,
                        en.OPEN_IN_RYVE_I18N.string,
                        en.SCAN_THIS_FROM_RYVE_APP_I18N.string,
                        en.REVEAL_QR_I18N.string,
                    ]),
                );
                expect(h.exists("ryve-claim-get")).toBe(false);
                await h.press("ryve-claim-close");
                expect(modal?.isOpen).toBe(false);
            }
            await h.tap();
            const qr = await revealedQRData(h);
            expect(qr.startsWith(RYVE_PREFIX)).toBe(true);
            await h.press("ryve-claim-open");
            expect(linking.opened).toEqual([qr]);
            // Ryve took over: nothing is left open behind it.
            expect(modal?.isOpen).toBe(false);
        } finally {
            await h.dispose();
        }
    });

    test("the tap haptic fires in E2E builds too", async () => {
        const previous = process.env.EXPO_PUBLIC_E2E;
        process.env.EXPO_PUBLIC_E2E = "true";
        const impact = jest.mocked(Haptics.impactAsync);
        impact.mockClear();
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking: fakeLinking(),
        });
        try {
            await h.tap();
            expect(impact).toHaveBeenCalledWith(
                Haptics.ImpactFeedbackStyle.Medium,
            );
        } finally {
            await h.dispose();
            if (previous === undefined) delete process.env.EXPO_PUBLIC_E2E;
            else process.env.EXPO_PUBLIC_E2E = previous;
        }
    });

    test.each([
        ["X", "ryve-claim-close"],
        ["scrim", "ryve-claim-scrim"],
    ])("%s dismisses without handing anything over", async (_name, closer) => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking,
        });
        try {
            await h.tap();
            await h.press(closer);
            expect(modal?.isOpen).toBe(false);
            expect(linking.opened).toEqual([]);
        } finally {
            await h.dispose();
        }
    });

    test("Android Back dismisses the modal", async () => {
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
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking: fakeLinking(),
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim")).toBe(true);
            await act(async () => {
                expect(handlers.at(-1)?.()).toBe(true);
            });
            await settle();
            expect(modal?.isOpen).toBe(false);
        } finally {
            await h.dispose();
            Object.defineProperty(Platform, "OS", {
                configurable: true,
                value: platform,
            });
        }
    });

    test("Ryve not installed: Get Ryve ↗ (Google Play) instead of Open in Ryve; the QR still carries the claim", async () => {
        const linking = fakeLinking({ installed: false });
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim")).toBe(true);
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    en.RYVE_GET_TITLE_I18N.string,
                    en.RYVE_GET_BODY_I18N.string,
                    en.GET_RYVE_EXTERNAL_I18N.string,
                ]),
            );
            expect(h.exists("ryve-claim-open")).toBe(false);
            expect((await revealedQRData(h)).startsWith(RYVE_PREFIX)).toBe(
                true,
            );
            await h.press("ryve-claim-get");
            expect(linking.opened).toEqual([getRyveInstallUrl("android")]);
            expect(modal?.isOpen).toBe(false);
        } finally {
            await h.dispose();
        }
    });

    test("Ryve not installed and a claim too long for a QR: the copy says to install Ryve here, never points at a hidden Open in Ryve", async () => {
        const linking = fakeLinking({ installed: false });
        const h = await mount({
            // This phone + 16 hosted: well beyond a legible QR.
            hostedClaims: Array.from({ length: 15 }, (_, i) =>
                fixtureClaim(40 + i),
            ),
            platform: "android",
            linking,
            bundles: true,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim-qr-too-long")).toBe(true);
            expect(h.exists("ryve-claim-open")).toBe(false);
            expect(h.texts()).toContain(
                en.RYVE_QR_TOO_LONG_NOT_INSTALLED_I18N.string,
            );
            expect(h.texts()).not.toContain(en.RYVE_QR_TOO_LONG_I18N.string);
            expect(en.RYVE_QR_TOO_LONG_NOT_INSTALLED_I18N.string).toBe(
                "This claim is too long for a QR code. Install Ryve on this phone to claim it.",
            );
            expect(linking.opened).toEqual([]);
        } finally {
            await h.dispose();
        }
    });

    test("Ryve installed and a claim too long for a QR: Use Open in Ryve instead", async () => {
        const h = await mount({
            hostedClaims: Array.from({ length: 15 }, (_, i) =>
                fixtureClaim(40 + i),
            ),
            platform: "android",
            linking: fakeLinking(),
            bundles: true,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim-open")).toBe(true);
            expect(h.texts()).toContain(en.RYVE_QR_TOO_LONG_I18N.string);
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
        });
        try {
            await h.tap();
            await h.press("ryve-claim-get");
            expect(h.exists("ryve-claim")).toBe(true);
            expect(h.exists("ryve-claim-notice")).toBe(true);
            expect(h.texts()).toContain(en.RYVE_STORE_FAILURE_I18N.string);
        } finally {
            await h.dispose();
        }
    });

    test("an installed Ryve that refuses the link reports it in the modal; Open in Ryve can be tried again", async () => {
        const linking = fakeLinking({ openFails: true });
        const open = jest.spyOn(linking, "openURL");
        const h = await mount({
            hostedClaims: [],
            platform: "android",
            linking,
        });
        try {
            await h.tap();
            await h.press("ryve-claim-open");
            expect(h.exists("ryve-claim")).toBe(true);
            expect(h.texts()).toContain(en.RYVE_LINK_FAILURE_I18N.string);
            await h.press("ryve-claim-open");
            expect(open).toHaveBeenCalledTimes(2);
            expect(h.exists("ryve-claim")).toBe(true);
        } finally {
            await h.dispose();
        }
    });

    test("without a local station identity nothing is claimed, even with a hosted claim; Try again re-plans in place", async () => {
        const linking = fakeLinking();
        const h = await mount(
            { hostedClaims: [HOSTED], platform: "android", linking },
            { keyPair: {} },
        );
        try {
            await h.tap();
            expect(h.exists("ryve-claim-failure")).toBe(true);
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    en.RYVE_FAILURE_TITLE_I18N.string,
                    en.RYVE_IDENTITY_UNAVAILABLE_I18N.string,
                ]),
            );
            expect(h.exists("ryve-claim-open")).toBe(false);
            expect(h.exists("ryve-claim-qr-reveal")).toBe(false);
            expect(linking.opened).toEqual([]);
            // The identity arrives; Try again plans from the fresh snapshot.
            await act(async () => {
                h.client.setQueryData([QUERYKEY_INPROXY_KEYPAIR], KEY_PAIR);
            });
            await settle();
            await h.press("ryve-claim-retry");
            expect(h.exists("ryve-claim-failure")).toBe(false);
            expect(h.exists("ryve-claim-open")).toBe(true);
            expect(linking.opened).toEqual([]);
        } finally {
            await h.dispose();
        }
    });
});

describe("web, phone browser (no install detection, no local identity)", () => {
    const webDevice = "mobile";

    test("a hosted claim: Open in Ryve first, “Don’t have Ryve?” Get Ryve ↗ second, and the QR; Open in Ryve keeps the modal (success is not detectable)", async () => {
        const linking = fakeLinking();
        const canOpen = jest.spyOn(linking, "canOpenURL");
        const h = await mount({
            hostedClaims: [HOSTED],
            platform: "web",
            linking,
            webDevice,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim")).toBe(true);
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    en.RYVE_EXPLAINER_TITLE_I18N.string,
                    en.RYVE_EXPLAINER_BODY_I18N.string,
                    en.SCAN_THIS_FROM_RYVE_APP_I18N.string,
                    en.DONT_HAVE_RYVE_I18N.string,
                ]),
            );
            expect(h.texts()).not.toContain(en.RYVE_GET_TITLE_I18N.string);
            expect(h.buttons()).toEqual([
                ["ryve-claim-open", "primary"],
                ["ryve-claim-get", "secondary"],
            ]);
            const qr = await revealedQRData(h);
            await h.press("ryve-claim-open");
            expect(linking.opened).toEqual([qr]);
            expect(qr.startsWith(RYVE_PREFIX)).toBe(true);
            expect(canOpen).not.toHaveBeenCalled();
            expect(h.exists("ryve-claim")).toBe(true);
            await h.press("ryve-claim-get");
            expect(linking.opened[1]).toBe(getRyveInstallUrl("web"));
            expect(modal?.isOpen).toBe(false);
        } finally {
            await h.dispose();
        }
    });

    test("no hosted claim: Open Ryve (no claim) first and “Don’t have Ryve?” Get Ryve ↗ second; never says Ryve is missing", async () => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: [],
            platform: "web",
            linking,
            webDevice,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim")).toBe(true);
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    en.RYVE_EXPLAINER_TITLE_I18N.string,
                    en.RYVE_EXPLAINER_BODY_I18N.string,
                    en.OPEN_RYVE_I18N.string,
                    en.DONT_HAVE_RYVE_I18N.string,
                    en.GET_RYVE_EXTERNAL_I18N.string,
                ]),
            );
            expect(h.texts()).not.toContain(en.RYVE_GET_TITLE_I18N.string);
            expect(h.buttons()).toEqual([
                ["ryve-claim-open-app", "primary"],
                ["ryve-claim-get", "secondary"],
            ]);
            expect(h.exists("ryve-claim-qr-reveal")).toBe(false);
            await h.press("ryve-claim-open-app");
            expect(linking.opened).toEqual([RYVE_CONDUITS_DEEP_LINK]);
            expect(h.exists("ryve-claim")).toBe(true);
            await h.press("ryve-claim-get");
            expect(linking.opened[1]).toBe(getRyveInstallUrl("web"));
            expect(modal?.isOpen).toBe(false);
        } finally {
            await h.dispose();
        }
    });

    test("a refused Open Ryve shows an inline notice", async () => {
        const h = await mount({
            hostedClaims: [],
            platform: "web",
            linking: fakeLinking({ openFails: true }),
            webDevice,
        });
        try {
            await h.tap();
            await h.press("ryve-claim-open-app");
            expect(h.exists("ryve-claim-notice")).toBe(true);
            expect(h.texts()).toContain(en.RYVE_LINK_FAILURE_I18N.string);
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
            webDevice,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim-failure")).toBe(true);
            expect(h.exists("ryve-claim-get")).toBe(false);
            expect(h.exists("ryve-claim-get-prompt")).toBe(false);
            expect(h.texts()).toContain(en.RYVE_INVALID_CLAIM_I18N.string);
            await h.press("ryve-claim-retry");
            expect(h.exists("ryve-claim-failure")).toBe(true);
            await h.press("ryve-claim-dismiss");
            expect(modal?.isOpen).toBe(false);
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
            bundles: true,
            webDevice,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim-failure")).toBe(true);
            expect(h.exists("ryve-claim-retry")).toBe(false);
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    en.RYVE_TOO_MANY_TITLE_I18N.string,
                    en.RYVE_TOO_MANY_BODY_I18N.string.replace(
                        "{{count}}",
                        "17",
                    ),
                ]),
            );
            await h.press("ryve-claim-dismiss");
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
            bundles: true,
            webDevice,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim-qr-too-long")).toBe(false);
            const qr = await revealedQRData(h);
            await h.press("ryve-claim-open");
            expect(linking.opened).toEqual([qr]);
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
            bundles: true,
            webDevice,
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

    test("a refused Open in Ryve shows an inline notice instead of claiming success", async () => {
        const h = await mount({
            hostedClaims: [HOSTED],
            platform: "web",
            linking: fakeLinking({ openFails: true }),
            webDevice,
        });
        try {
            await h.tap();
            await h.press("ryve-claim-open");
            expect(h.exists("ryve-claim-notice")).toBe(true);
            expect(h.texts()).toContain(en.RYVE_LINK_FAILURE_I18N.string);
        } finally {
            await h.dispose();
        }
    });
});

describe("web, desktop browser (Ryve runs on a phone)", () => {
    const webDevice = "desktop";

    test("a hosted claim: the claim QR is the way to claim, with “Don’t have Ryve?” Get Ryve ↗ below; no Open in Ryve", async () => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: [HOSTED],
            platform: "web",
            linking,
            webDevice,
        });
        try {
            await h.tap();
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    en.RYVE_EXPLAINER_TITLE_I18N.string,
                    en.RYVE_GET_BODY_I18N.string,
                    en.SCAN_THIS_FROM_RYVE_APP_I18N.string,
                    en.DONT_HAVE_RYVE_I18N.string,
                ]),
            );
            expect(h.texts()).not.toContain(en.RYVE_GET_TITLE_I18N.string);
            expect(h.buttons()).toEqual([["ryve-claim-get", "secondary"]]);
            expect(h.exists("ryve-claim-open")).toBe(false);
            expect(h.exists("ryve-claim-open-app")).toBe(false);
            // Shown from the start; tapping the code hides it.
            expect(h.exists("ryve-claim-qr-reveal")).toBe(false);
            const qr = shownQRData(h);
            expect(qr.startsWith(RYVE_PREFIX)).toBe(true);
            await h.press("ryve-claim-qr-code");
            expect(h.exists("ryve-claim-qr-reveal")).toBe(true);
            expect(linking.opened).toEqual([]);
            await h.press("ryve-claim-get");
            expect(linking.opened).toEqual([getRyveInstallUrl("web")]);
            expect(modal?.isOpen).toBe(false);
        } finally {
            await h.dispose();
        }
    });

    test("the QR carries the same link a phone browser opens", async () => {
        const links: string[] = [];
        for (const webDevice of ["desktop", "mobile"] as const) {
            const linking = fakeLinking();
            const h = await mount({
                hostedClaims: [fixtureClaim(2), fixtureClaim(3)],
                platform: "web",
                linking,
                bundles: true,
                webDevice,
            });
            try {
                await h.tap();
                links.push(
                    webDevice === "mobile"
                        ? await revealedQRData(h)
                        : shownQRData(h),
                );
                if (webDevice === "mobile") {
                    await h.press("ryve-claim-open");
                    links.push(...linking.opened);
                }
            } finally {
                await h.dispose();
            }
        }
        expect(links).toHaveLength(3);
        expect(new Set(links).size).toBe(1);
    });

    test("no hosted claim: Get Ryve ↗ only, under the explainer title", async () => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: [],
            platform: "web",
            linking,
            webDevice,
        });
        try {
            await h.tap();
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    en.RYVE_EXPLAINER_TITLE_I18N.string,
                    en.RYVE_GET_BODY_I18N.string,
                ]),
            );
            expect(h.texts()).not.toContain(en.RYVE_GET_TITLE_I18N.string);
            expect(h.buttons()).toEqual([["ryve-claim-get", "primary"]]);
            expect(h.exists("ryve-claim-get-prompt")).toBe(false);
            expect(h.exists("ryve-claim-qr-reveal")).toBe(false);
            await h.press("ryve-claim-get");
            expect(linking.opened).toEqual([getRyveInstallUrl("web")]);
        } finally {
            await h.dispose();
        }
    });

    test("a claim with no legible QR offers Open in Ryve, as the too-long message says", async () => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: Array.from({ length: 16 }, (_, i) =>
                fixtureClaim(40 + i),
            ),
            platform: "web",
            linking,
            bundles: true,
            webDevice,
        });
        try {
            await h.tap();
            expect(h.texts()).toContain(en.RYVE_QR_TOO_LONG_I18N.string);
            expect(h.buttons()).toEqual([
                ["ryve-claim-open", "primary"],
                ["ryve-claim-get", "secondary"],
            ]);
            await h.press("ryve-claim-open");
            expect(linking.opened).toHaveLength(1);
        } finally {
            await h.dispose();
        }
    });
});

describe("hosted claims not loaded yet: loading, then the real modal", () => {
    test.each([
        ["desktop browser: the QR, shown", "web", "desktop"],
        ["phone browser: Open in Ryve", "web", "mobile"],
        ["Android: Open in Ryve", "android", undefined],
    ] as const)(
        "signed in, the snapshot pending at the tap, then a claim arrives — %s",
        async (_name, platform, webDevice) => {
            const linking = fakeLinking();
            const props = {
                hostedClaims: [] as RyveClaimMaterial[],
                hostedClaimsStatus: "loading" as const,
                platform,
                linking,
                webDevice,
                bundles: true,
            };
            const h = await mount(props);
            try {
                await h.tap();
                expect(h.exists("ryve-claim")).toBe(true);
                expect(h.exists("ryve-claim-loading")).toBe(true);
                expect(h.texts()).toEqual(
                    expect.arrayContaining([
                        en.RYVE_EXPLAINER_TITLE_I18N.string,
                        en.LOADING_CONDUIT_DATA_I18N.string,
                    ]),
                );
                // Never “Get Ryve” for an account whose claims are loading.
                expect(h.texts()).not.toContain(en.RYVE_GET_TITLE_I18N.string);
                expect(h.exists("ryve-claim-get")).toBe(false);
                expect(h.exists("ryve-claim-open")).toBe(false);
                expect(h.exists("ryve-claim-qr-reveal")).toBe(false);
                // Still loading: nothing changes.
                await h.update({ ...props });
                expect(h.exists("ryve-claim-loading")).toBe(true);
                // The snapshot arrives with a claim; the open modal follows it.
                await h.update({
                    ...props,
                    hostedClaims: [HOSTED],
                    hostedClaimsStatus: "ready",
                });
                expect(h.exists("ryve-claim-loading")).toBe(false);
                if (webDevice === "desktop") {
                    expect(h.exists("ryve-claim-qr-code")).toBe(true);
                    expect(h.exists("ryve-claim-open")).toBe(false);
                    expect(shownQRData(h).startsWith(RYVE_PREFIX)).toBe(true);
                } else {
                    expect(h.exists("ryve-claim-open")).toBe(true);
                    expect(h.exists("ryve-claim-qr-reveal")).toBe(true);
                    await h.press("ryve-claim-open");
                    // Android bundles this phone with the hosted station.
                    expect(linking.opened).toHaveLength(1);
                    expect(linking.opened[0].startsWith(RYVE_PREFIX)).toBe(
                        true,
                    );
                }
            } finally {
                await h.dispose();
            }
        },
    );

    test("signed in, the snapshot arrives with no claim: the no-claim modal (not loading)", async () => {
        const props = {
            hostedClaims: [] as RyveClaimMaterial[],
            hostedClaimsStatus: "loading" as const,
            platform: "web",
            linking: fakeLinking(),
            webDevice: "mobile" as const,
        };
        const h = await mount(props);
        try {
            await h.tap();
            expect(h.exists("ryve-claim-loading")).toBe(true);
            await h.update({ ...props, hostedClaimsStatus: "ready" });
            expect(h.exists("ryve-claim-open-app")).toBe(true);
            expect(h.exists("ryve-claim-get")).toBe(true);
        } finally {
            await h.dispose();
        }
    });

    test("a failed load is a truthful failure with Try again, which fetches again; a fetch that fails again stays a failure", async () => {
        const refresh = jest
            .fn<Promise<void>, []>()
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValueOnce(undefined);
        const linking = fakeLinking();
        const props = {
            hostedClaims: [] as RyveClaimMaterial[],
            hostedClaimsStatus: "error" as const,
            refreshHostedClaims: refresh,
            platform: "web",
            linking,
            webDevice: "desktop" as const,
        };
        const h = await mount(props);
        try {
            await h.tap();
            expect(h.exists("ryve-claim-failure")).toBe(true);
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    en.RYVE_FAILURE_TITLE_I18N.string,
                    en.HOSTED_ONBOARDING_OFFLINE_DETAIL_I18N.string,
                    en.TRY_AGAIN_I18N.string,
                ]),
            );
            expect(h.exists("ryve-claim-get")).toBe(false);
            expect(h.texts()).not.toContain(en.RYVE_GET_TITLE_I18N.string);
            // Try again: the fetch fails again.
            await h.press("ryve-claim-retry");
            expect(refresh).toHaveBeenCalledTimes(1);
            expect(h.exists("ryve-claim-failure")).toBe(true);
            // Try again: the fetch succeeds; loading until its snapshot
            // renders, then the claim.
            await h.press("ryve-claim-retry");
            expect(refresh).toHaveBeenCalledTimes(2);
            expect(h.exists("ryve-claim-loading")).toBe(true);
            await h.update({
                ...props,
                hostedClaims: [HOSTED],
                hostedClaimsStatus: "ready",
            });
            expect(h.exists("ryve-claim-qr-code")).toBe(true);
            expect(linking.opened).toEqual([]);
        } finally {
            await h.dispose();
        }
    });

    test("Try again, then an unrelated re-render before the fetched snapshot is published: still loading, then the claim", async () => {
        const refresh = jest.fn(async () => {});
        const linking = fakeLinking();
        const props: HandoffProps = {
            hostedClaims: [],
            hostedClaimsStatus: "error",
            refreshHostedClaims: refresh,
            platform: "web",
            linking,
            webDevice: "desktop",
        };
        const h = await mount(props);
        try {
            await h.tap();
            expect(h.exists("ryve-claim-failure")).toBe(true);
            await h.press("ryve-claim-retry");
            expect(refresh).toHaveBeenCalledTimes(1);
            expect(h.exists("ryve-claim-loading")).toBe(true);
            // Unrelated: a new (still empty) list, the same error status.
            await h.update({ ...props, hostedClaims: [] });
            expect(h.exists("ryve-claim-failure")).toBe(false);
            expect(h.exists("ryve-claim-loading")).toBe(true);
            await h.update({
                ...props,
                hostedClaims: [HOSTED],
                hostedClaimsStatus: "ready",
            });
            expect(h.exists("ryve-claim-qr-code")).toBe(true);
        } finally {
            await h.dispose();
        }
    });

    test("the control that opened the modal unmounts while loading (a route change): the modal still follows the hosted claims to the claim", async () => {
        const props: HandoffProps = {
            hostedClaims: [],
            hostedClaimsStatus: "loading",
            platform: "web",
            linking: fakeLinking(),
            webDevice: "mobile",
        };
        const h = await mount(props);
        try {
            await h.tap();
            expect(h.exists("ryve-claim-loading")).toBe(true);
            await h.unmountLauncher(props);
            expect(h.exists("trigger")).toBe(false);
            expect(h.exists("ryve-claim-loading")).toBe(true);
            await h.unmountLauncher({
                ...props,
                hostedClaims: [HOSTED],
                hostedClaimsStatus: "ready",
            });
            expect(h.exists("ryve-claim-loading")).toBe(false);
            expect(h.exists("ryve-claim-open")).toBe(true);
            expect(h.exists("ryve-claim-qr-reveal")).toBe(true);
        } finally {
            await h.dispose();
        }
    });

    test("signed out (ready, no claim) is unchanged: the no-claim modal at once", async () => {
        const h = await mount({
            hostedClaims: [],
            hostedClaimsStatus: "ready",
            platform: "web",
            linking: fakeLinking(),
            webDevice: "desktop",
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim-loading")).toBe(false);
            expect(h.buttons()).toEqual([["ryve-claim-get", "primary"]]);
        } finally {
            await h.dispose();
        }
    });

    test("Android with the bundle gate OFF hands over this phone's station without waiting for hosted claims", async () => {
        const linking = fakeLinking();
        const h = await mount({
            hostedClaims: [],
            hostedClaimsStatus: "loading",
            platform: "android",
            linking,
            bundles: false,
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim-loading")).toBe(false);
            expect(h.exists("ryve-claim-open")).toBe(true);
        } finally {
            await h.dispose();
        }
    });
});

describe("phone browser: the QR follows the actions", () => {
    test("Open in Ryve, “Don’t have Ryve?”, Get Ryve ↗, then the QR section", async () => {
        const h = await mount({
            hostedClaims: [HOSTED],
            platform: "web",
            linking: fakeLinking(),
            webDevice: "mobile",
        });
        try {
            await h.tap();
            const order = h.renderer.root
                .findAll(
                    (node) =>
                        typeof node.type === "string" &&
                        [
                            "ryve-claim-body",
                            "ryve-claim-open",
                            "ryve-claim-get-prompt",
                            "ryve-claim-get",
                            "ryve-claim-qr-reveal",
                        ].includes(node.props.testID),
                )
                .map((node) => node.props.testID as string);
            expect([...new Set(order)]).toEqual([
                "ryve-claim-body",
                "ryve-claim-open",
                "ryve-claim-get-prompt",
                "ryve-claim-get",
                "ryve-claim-qr-reveal",
            ]);
        } finally {
            await h.dispose();
        }
    });

    test.each([
        ["desktop browser", "web", "desktop"],
        ["Android", "android", undefined],
    ] as const)(
        "%s keeps the QR above the actions",
        async (_name, platform, webDevice) => {
            const h = await mount({
                hostedClaims: [HOSTED],
                platform,
                linking: fakeLinking({ installed: false }),
                webDevice,
            });
            try {
                await h.tap();
                const qr = webDevice
                    ? "ryve-claim-qr-code"
                    : "ryve-claim-qr-reveal";
                const order = h.renderer.root
                    .findAll(
                        (node) =>
                            typeof node.type === "string" &&
                            [qr, "ryve-claim-get"].includes(node.props.testID),
                    )
                    .map((node) => node.props.testID as string);
                expect([...new Set(order)]).toEqual([qr, "ryve-claim-get"]);
            } finally {
                await h.dispose();
            }
        },
    );
});

describe("web browser kind defaults to the real browser", () => {
    const nav = globalThis.navigator as Navigator;
    let userAgent: PropertyDescriptor | undefined;
    beforeEach(() => {
        userAgent = Object.getOwnPropertyDescriptor(nav, "userAgent");
    });
    afterEach(() => {
        if (userAgent) Object.defineProperty(nav, "userAgent", userAgent);
        else delete (nav as { userAgent?: string }).userAgent;
    });

    test.each([
        [
            "a phone browser offers Open in Ryve and the QR behind Reveal QR",
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36",
            true,
        ],
        [
            "a desktop browser shows the QR, without Open in Ryve",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
            false,
        ],
    ])("%s", async (_name, agent, open) => {
        Object.defineProperty(nav, "userAgent", {
            configurable: true,
            value: agent,
        });
        const h = await mount({
            hostedClaims: [HOSTED],
            platform: "web",
            linking: fakeLinking(),
        });
        try {
            await h.tap();
            expect(h.exists("ryve-claim-open")).toBe(open);
            expect(h.exists("ryve-claim-qr-reveal")).toBe(open);
            expect(h.exists("ryve-claim-qr-code")).toBe(!open);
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
    const h = await mount({ hostedClaims: [], platform: "web" });
    try {
        await h.tap();
        await h.press("ryve-claim-get");
        expect(open).toHaveBeenCalledWith(getRyveInstallUrl("web"), "_blank");
        expect(tab.opener).toBeNull();
        expect(modal?.isOpen).toBe(false);
        await h.tap();
        await h.press("ryve-claim-get");
        expect(h.exists("ryve-claim-notice")).toBe(true);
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
