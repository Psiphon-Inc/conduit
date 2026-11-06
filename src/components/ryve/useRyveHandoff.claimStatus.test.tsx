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
import { base64nopad, base64url } from "@scure/base";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { Pressable, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import { QRDisplay } from "@/src/components/QRDisplay";
import {
    type RyveClaimReport,
    type RyveClaimStatusStore,
    createRyveClaimStatusStore,
} from "@/src/components/ryve/ryveClaimStatus";
import {
    type HostedRyveClaimsStore,
    createHostedRyveClaimsStore,
    ryveStationIdentity,
} from "@/src/components/ryve/ryveHandoff";
import {
    type RyveClaimSummary,
    type RyveLinking,
    useRyveHandoff,
} from "@/src/components/ryve/useRyveHandoff";
import { type RyveClaimMaterial } from "@/src/components/ryveClaim";
import { Button } from "@/src/components/ui/Button";
import {
    QUERYKEY_CONDUIT_NAME,
    QUERYKEY_INPROXY_KEYPAIR,
    RYVE_CLAIM_DEEP_LINK,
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

// Synthetic identities from fixed test seeds; not real station keys.
function fixturePair(seedByte: number) {
    const privateKey = new Uint8Array(32).fill(seedByte);
    return { privateKey, publicKey: ed25519.getPublicKey(privateKey) };
}
function fixtureClaim(seedByte: number): RyveClaimMaterial {
    const pair = fixturePair(seedByte);
    return {
        version: 1,
        key: base64nopad.encode(
            new Uint8Array([...pair.privateKey, ...pair.publicKey]),
        ),
    };
}
const LOCAL_PAIR = fixturePair(7);
const LOCAL = base64nopad.encode(LOCAL_PAIR.publicKey);
const HOSTED_1 = fixtureClaim(2);
const HOSTED_2 = fixtureClaim(3);
const H1 = ryveStationIdentity(HOSTED_1.key)!;
const H2 = ryveStationIdentity(HOSTED_2.key)!;

beforeAll(() => i18nService.initI18n());
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

function report(
    checked: readonly string[],
    claimed: readonly string[],
): RyveClaimReport {
    return {
        checked: new Set(checked),
        claimed: new Set(claimed),
        receivedAt: 1,
    };
}

function fakeLinking({
    installed = true,
}: { installed?: boolean } = {}): RyveLinking & {
    opened: string[];
    checked: string[];
} {
    const opened: string[] = [];
    const checked: string[] = [];
    return {
        opened,
        checked,
        canOpenURL: async (url: string) => {
            checked.push(url);
            return installed;
        },
        openURL: async (url: string) => {
            opened.push(url);
        },
    };
}

/** The station identities a claim link hands over. */
function linkIdentities(link: string): string[] {
    expect(link.startsWith(RYVE_CLAIM_DEEP_LINK)).toBe(true);
    const json = JSON.parse(
        new TextDecoder().decode(
            base64url.decode(link.slice(RYVE_CLAIM_DEEP_LINK.length)),
        ),
    ) as {
        version: number;
        data: { key?: string; stations?: { key: string }[] };
    };
    const keys =
        json.version === 2
            ? (json.data.stations ?? []).map((station) => station.key)
            : [json.data.key ?? ""];
    return keys.map((key) => ryveStationIdentity(key) ?? "invalid");
}

let modal: ReturnType<typeof useModal> | undefined;
let summary: RyveClaimSummary | undefined;

interface Props {
    readonly platform: string;
    readonly linking: RyveLinking;
    readonly hostedClaims?: readonly RyveClaimMaterial[];
    /** The hosted claims failed to load; Try again loads them. */
    readonly hostedError?: boolean;
    /** Try again's fetch waits for `completeRefresh()`. */
    readonly holdRefresh?: boolean;
    readonly openSettings?: () => void;
}

function Trigger({
    hosted,
    status,
    props,
}: {
    readonly hosted: HostedRyveClaimsStore;
    readonly status: RyveClaimStatusStore;
    readonly props: Props;
}) {
    const { onOpenRyve, onClaimAgain, claimSummary } = useRyveHandoff({
        hostedClaims: hosted,
        claimStatus: status,
        platform: props.platform,
        linking: props.linking,
        bundles: true,
        webDevice: "mobile",
        openSettings: props.openSettings,
    });
    modal = useModal();
    summary = claimSummary;
    return (
        <>
            <Pressable testID="trigger" onPress={() => onOpenRyve(null)} />
            <Pressable testID="again" onPress={() => onClaimAgain(null)} />
        </>
    );
}

async function mount(
    props: Props,
    initial: { report?: RyveClaimReport | null; strict?: boolean } = {},
) {
    const claims = props.hostedClaims ?? [];
    const hosted = createHostedRyveClaimsStore({
        claims: props.hostedError ? [] : claims,
        status: props.hostedError ? "error" : "ready",
    });
    const refreshes: (() => void)[] = [];
    if (props.hostedError) {
        const refresh = async (): Promise<void> => {
            if (props.holdRefresh)
                await new Promise<void>((resolve) => refreshes.push(resolve));
            hosted.publish({ claims, status: "ready", refresh });
        };
        hosted.publish({ claims: [], status: "error", refresh });
    }
    const status = createRyveClaimStatusStore({
        report: initial.report ?? null,
    });
    const client = new QueryClient({
        defaultOptions: {
            queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
        },
    });
    client.setQueryData([QUERYKEY_INPROXY_KEYPAIR], LOCAL_PAIR);
    client.setQueryData([QUERYKEY_CONDUIT_NAME], "Fixture Station");
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        const app = (
            <QueryClientProvider client={client}>
                <ModalProvider>
                    <Trigger hosted={hosted} status={status} props={props} />
                    <ModalHost />
                </ModalProvider>
            </QueryClientProvider>
        );
        renderer = create(
            initial.strict ? <StrictMode>{app}</StrictMode> : app,
        );
    });
    if (!renderer) throw new Error("did not mount");
    const mounted = renderer;
    const control = (testID: string) =>
        mounted.root.findAll(
            (node) =>
                node.props.testID === testID &&
                typeof node.props.onPress === "function",
            { deep: false },
        )[0];
    return {
        status,
        hosted,
        refreshes,
        /** Completes the held Try again fetch; its snapshot is published. */
        async completeRefresh() {
            expect(refreshes).toHaveLength(1);
            await act(async () => refreshes[0]());
            await settle();
        },
        async publish(next: Parameters<RyveClaimStatusStore["publish"]>[0]) {
            await act(async () => status.publish(next));
            await settle();
        },
        async press(testID: string) {
            await act(async () => control(testID).props.onPress());
            await settle();
        },
        /** Taps the OAT trigger without waiting for the modal. */
        tapNow() {
            control("trigger").props.onPress();
        },
        qrShown: () => mounted.root.findAllByType(QRDisplay).length > 0,
        exists: (testID: string) =>
            mounted.root.findAll((node) => node.props.testID === testID)
                .length > 0,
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
        async qrIdentities() {
            await this.press("ryve-claim-qr-reveal");
            const qr = mounted.root.findAllByType(QRDisplay);
            expect(qr).toHaveLength(1);
            return linkIdentities(qr[0].props.data as string);
        },
        async dispose() {
            await act(async () => mounted.unmount());
            client.clear();
        },
    };
}

async function settle() {
    for (let i = 0; i < 4; i++)
        await act(async () => {
            jest.advanceTimersByTime(200);
        });
}

describe("Android: Ryve on this device reports every station claimed", () => {
    test("the claimed state: no claim, Open Ryve as a secondary button and a link to Settings › Rewards", async () => {
        const linking = fakeLinking();
        const openSettings = jest.fn();
        const h = await mount(
            {
                platform: "android",
                linking,
                hostedClaims: [HOSTED_1],
                openSettings,
            },
            { report: report([LOCAL, H1], [LOCAL, H1]) },
        );
        try {
            await h.press("trigger");
            expect(h.exists("ryve-claim-claimed")).toBe(true);
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    en.RYVE_CLAIMED_TITLE_I18N.string,
                    en.RYVE_CLAIMED_BODY_I18N.string,
                ]),
            );
            expect(h.buttons()).toEqual([
                ["ryve-claim-open-app", "secondary"],
                ["ryve-claim-settings", "text"],
            ]);
            // No claim is offered at all: no QR, no Open in Ryve.
            expect(h.exists("ryve-claim-qr-reveal")).toBe(false);
            expect(h.exists("ryve-claim-open")).toBe(false);
            await h.press("ryve-claim-settings");
            expect(openSettings).toHaveBeenCalledTimes(1);
            expect(modal?.isOpen).toBe(false);

            await h.press("trigger");
            await h.press("ryve-claim-open-app");
            // Ryve opens without a claim payload, and the modal closes.
            expect(linking.opened).toEqual([RYVE_CONDUITS_DEEP_LINK]);
            expect(modal?.isOpen).toBe(false);
        } finally {
            await h.dispose();
        }
    });

    test("opened on the Settings tab (no openSettings), the claimed state has no Settings link", async () => {
        const h = await mount(
            { platform: "android", linking: fakeLinking() },
            { report: report([LOCAL], [LOCAL]) },
        );
        try {
            await h.press("trigger");
            expect(h.buttons()).toEqual([["ryve-claim-open-app", "secondary"]]);
        } finally {
            await h.dispose();
        }
    });

    test("Ryve not installed: the report is ignored and today's claim modal shows", async () => {
        const linking = fakeLinking({ installed: false });
        const h = await mount(
            { platform: "android", linking },
            { report: report([LOCAL], [LOCAL]) },
        );
        try {
            await h.press("trigger");
            expect(h.exists("ryve-claim-claimed")).toBe(false);
            expect(h.exists("ryve-claim-get")).toBe(true);
            expect(await h.qrIdentities()).toEqual([LOCAL]);
            expect(summary?.claimed).toBe(0);
        } finally {
            await h.dispose();
        }
    });
});

describe("Android: some stations claimed", () => {
    test("only the unclaimed stations are handed over (bundle and QR), with how many were left out", async () => {
        const linking = fakeLinking();
        const h = await mount(
            {
                platform: "android",
                linking,
                hostedClaims: [HOSTED_1, HOSTED_2],
            },
            { report: report([LOCAL, H1, H2], [LOCAL]) },
        );
        try {
            await h.press("trigger");
            expect(h.texts()).toContain(
                en.RYVE_ALREADY_CLAIMED_NOTE_I18N.string.replace(
                    "{{count}}",
                    "1",
                ),
            );
            expect(await h.qrIdentities()).toEqual([H1, H2]);
            await h.press("ryve-claim-open");
            expect(linkIdentities(linking.opened[0])).toEqual([H1, H2]);
        } finally {
            await h.dispose();
        }
    });

    test("one station left is the single-station link", async () => {
        const linking = fakeLinking();
        const h = await mount(
            { platform: "android", linking, hostedClaims: [HOSTED_1] },
            { report: report([LOCAL, H1], [H1]) },
        );
        try {
            await h.press("trigger");
            expect(await h.qrIdentities()).toEqual([LOCAL]);
            await h.press("ryve-claim-open");
            const payload = JSON.parse(
                new TextDecoder().decode(
                    base64url.decode(
                        linking.opened[0].slice(RYVE_CLAIM_DEEP_LINK.length),
                    ),
                ),
            ) as { version: number };
            expect(payload.version).toBe(1);
        } finally {
            await h.dispose();
        }
    });

    test("a station unknown to the report is still handed over", async () => {
        const h = await mount(
            {
                platform: "android",
                linking: fakeLinking(),
                hostedClaims: [HOSTED_1, HOSTED_2],
            },
            // H2 is newer than the report.
            { report: report([LOCAL, H1], [LOCAL]) },
        );
        try {
            await h.press("trigger");
            expect(await h.qrIdentities()).toEqual([H1, H2]);
        } finally {
            await h.dispose();
        }
    });
});

describe("unknown status is exactly today's behaviour", () => {
    test.each([
        ["no report", null],
        ["nothing checked", report([], [])],
        ["checked, none claimed", report([LOCAL, H1], [])],
        // The local key was reset after Ryve's report.
        ["a report about other keys", report([H2], [H2])],
    ])("%s: the full claim", async (_name, initialReport) => {
        const linking = fakeLinking();
        const h = await mount(
            { platform: "android", linking, hostedClaims: [HOSTED_1] },
            { report: initialReport },
        );
        try {
            await h.press("trigger");
            expect(h.exists("ryve-claim-claimed")).toBe(false);
            expect(h.exists("ryve-claim-already-claimed")).toBe(false);
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    en.RYVE_EXPLAINER_TITLE_I18N.string,
                    en.RYVE_EXPLAINER_BODY_I18N.string,
                ]),
            );
            expect(await h.qrIdentities()).toEqual([LOCAL, H1]);
            expect(summary?.claimed).toBe(0);
        } finally {
            await h.dispose();
        }
    });

    test("no report: install detection is only asked about the claim link, as before", async () => {
        const linking = fakeLinking();
        const h = await mount({ platform: "android", linking });
        try {
            await h.press("trigger");
            expect(linking.checked).toHaveLength(1);
            expect(linking.checked[0].startsWith(RYVE_CLAIM_DEEP_LINK)).toBe(
                true,
            );
        } finally {
            await h.dispose();
        }
    });

    test.each(["web", "ios"])(
        "%s has no channel to Ryve: a claimed report changes nothing",
        async (platform) => {
            const linking = fakeLinking();
            const h = await mount(
                { platform, linking, hostedClaims: [HOSTED_1] },
                {
                    report: report([H1], [H1]),
                },
            );
            try {
                await h.publish({ assumeRyveInstalled: true });
                await h.press("trigger");
                expect(h.exists("ryve-claim-claimed")).toBe(false);
                expect(await h.qrIdentities()).toEqual([H1]);
                expect(summary).toEqual({ identities: [H1], claimed: 0 });
                expect(linking.checked).toEqual([]);
            } finally {
                await h.dispose();
            }
        },
    );
});

describe("live updates", () => {
    test("a report arriving while the claim modal is open switches it to the claimed state", async () => {
        const h = await mount({
            platform: "android",
            linking: fakeLinking(),
            hostedClaims: [HOSTED_1],
        });
        try {
            await h.press("trigger");
            expect(h.exists("ryve-claim-open")).toBe(true);
            // Claimed in Ryve, then back to Conduit: the report arrives.
            await h.publish({ report: report([LOCAL, H1], [LOCAL]) });
            expect(h.exists("ryve-claim-already-claimed")).toBe(true);
            expect(await h.qrIdentities()).toEqual([H1]);
            await h.publish({
                report: report([LOCAL, H1], [LOCAL, H1]),
                ryveInstalled: true,
            });
            expect(h.exists("ryve-claim-claimed")).toBe(true);
            expect(h.exists("ryve-claim-open")).toBe(false);
            expect(summary?.claimed).toBe(2);
        } finally {
            await h.dispose();
        }
    });

    test("an unclaim in Ryve brings the claim back to an open claimed modal", async () => {
        const h = await mount(
            { platform: "android", linking: fakeLinking() },
            { report: report([LOCAL], [LOCAL]) },
        );
        try {
            await h.press("trigger");
            expect(h.exists("ryve-claim-claimed")).toBe(true);
            await h.publish({ report: report([LOCAL], []) });
            expect(h.exists("ryve-claim-claimed")).toBe(false);
            expect(h.exists("ryve-claim-open")).toBe(true);
        } finally {
            await h.dispose();
        }
    });
});

describe("live updates across the 16-station limit", () => {
    // This phone plus 16 Cloud stations: 17 eligible, one over the limit.
    const SIXTEEN = Array.from({ length: 16 }, (_, i) => fixtureClaim(40 + i));
    const ALL = [LOCAL, ...SIXTEEN.map((c) => ryveStationIdentity(c.key)!)];

    test("a report that frees a station turns an offered claim into too many; claimed again, the claim comes back", async () => {
        const linking = fakeLinking();
        const h = await mount(
            { platform: "android", linking, hostedClaims: SIXTEEN },
            { report: report(ALL, [LOCAL]) },
        );
        try {
            await h.press("trigger");
            expect(h.exists("ryve-claim-open")).toBe(true);
            expect(h.exists("ryve-claim-already-claimed")).toBe(true);
            // Unclaimed in Ryve: all 17 are now eligible.
            await h.publish({ report: report(ALL, []) });
            expect(h.exists("ryve-claim-failure")).toBe(true);
            expect(h.texts()).toContain(
                en.RYVE_TOO_MANY_BODY_I18N.string.replace("{{count}}", "17"),
            );
            // The stale 16-station link is gone.
            expect(h.exists("ryve-claim-open")).toBe(false);
            expect(h.exists("ryve-claim-qr-reveal")).toBe(false);
            // Claimed again: back to the 16 left.
            await h.publish({ report: report(ALL, [LOCAL]) });
            expect(h.exists("ryve-claim-failure")).toBe(false);
            expect(h.exists("ryve-claim-already-claimed")).toBe(true);
            await h.press("ryve-claim-open");
            expect(linkIdentities(linking.opened[0])).toEqual(ALL.slice(1));
        } finally {
            await h.dispose();
        }
    });

    test("a too-many failure recovers to a claim when a report arrives", async () => {
        const linking = fakeLinking();
        const h = await mount(
            {
                platform: "android",
                linking,
                hostedClaims: SIXTEEN,
            },
            { report: null },
        );
        try {
            await h.press("trigger");
            expect(h.exists("ryve-claim-failure")).toBe(true);
            await h.publish({ report: report(ALL, [ALL[16]]) });
            expect(h.exists("ryve-claim-failure")).toBe(false);
            await h.press("ryve-claim-open");
            expect(linkIdentities(linking.opened[0])).toEqual(ALL.slice(0, 16));
        } finally {
            await h.dispose();
        }
    });

    test("only the newest re-plan is applied when re-plans resolve out of order", async () => {
        // Install checks on claim links wait until released, so the re-plan
        // for the first report (a claim) resolves after the second (claimed).
        const held: (() => void)[] = [];
        let hold = false;
        const linking: RyveLinking = {
            canOpenURL: (url) =>
                hold && url.startsWith(RYVE_CLAIM_DEEP_LINK)
                    ? new Promise<boolean>((resolve) =>
                          held.push(() => resolve(true)),
                      )
                    : Promise.resolve(true),
            openURL: async () => {},
        };
        const h = await mount(
            { platform: "android", linking, hostedClaims: [HOSTED_1] },
            { report: report([LOCAL, H1], [LOCAL]) },
        );
        try {
            await h.press("trigger");
            expect(h.exists("ryve-claim-already-claimed")).toBe(true);
            hold = true;
            await h.publish({ report: report([LOCAL, H1], []) });
            await h.publish({ report: report([LOCAL, H1], [LOCAL, H1]) });
            expect(h.exists("ryve-claim-claimed")).toBe(true);
            expect(held).toHaveLength(1);
            await act(async () => held[0]());
            await settle();
            // The older plan (a claim of both) does not replace the newer one.
            expect(h.exists("ryve-claim-claimed")).toBe(true);
        } finally {
            await h.dispose();
        }
    });
});

/**
 * Linking whose install checks on claim links wait until released (while
 * `hold` is on), so a plan can be made to resolve after a newer one.
 */
function holdingLinking() {
    const held: (() => void)[] = [];
    const control = { hold: false };
    const opened: string[] = [];
    const linking: RyveLinking = {
        canOpenURL: (url) =>
            control.hold && url.startsWith(RYVE_CLAIM_DEEP_LINK)
                ? new Promise<boolean>((resolve) =>
                      held.push(() => resolve(true)),
                  )
                : Promise.resolve(true),
        openURL: async (url) => {
            opened.push(url);
        },
    };
    return { linking, held, control, opened };
}

describe("every plan result is ordered", () => {
    test("a slow Try again does not overwrite a newer claimed state", async () => {
        const { linking, held, control } = holdingLinking();
        const h = await mount(
            {
                platform: "android",
                linking,
                hostedClaims: [HOSTED_1],
                hostedError: true,
            },
            { report: null },
        );
        try {
            await h.press("trigger");
            expect(h.exists("ryve-claim-failure")).toBe(true);
            control.hold = true;
            // Try again loads the hosted claims, then its plan (and the one
            // the published snapshot starts) waits on the install check for
            // the claim link.
            await h.press("ryve-claim-retry");
            expect(held.length).toBeGreaterThan(0);
            // Meanwhile Ryve reports both stations claimed.
            await h.publish({ report: report([LOCAL, H1], [LOCAL, H1]) });
            expect(h.exists("ryve-claim-claimed")).toBe(true);
            await act(async () => {
                for (const release of held) release();
            });
            await settle();
            expect(h.exists("ryve-claim-claimed")).toBe(true);
            expect(h.exists("ryve-claim-open")).toBe(false);
        } finally {
            await h.dispose();
        }
    });

    test("a report before a slow Try again fetch completes: the fetched claims still win", async () => {
        const linking = fakeLinking();
        const h = await mount(
            {
                platform: "android",
                linking,
                hostedClaims: [HOSTED_1, HOSTED_2],
                hostedError: true,
                holdRefresh: true,
            },
            { report: null },
        );
        try {
            await h.press("trigger");
            expect(h.exists("ryve-claim-failure")).toBe(true);
            await h.press("ryve-claim-retry");
            // The fetch is still running when Ryve reports this phone
            // claimed: the hosted claims still fail, so that plan fails.
            await h.publish({ report: report([LOCAL, H1, H2], [LOCAL]) });
            expect(h.exists("ryve-claim-failure")).toBe(true);
            // The fetch succeeds: the claim of the Cloud stations left.
            await h.completeRefresh();
            expect(h.exists("ryve-claim-failure")).toBe(false);
            expect(h.exists("ryve-claim-already-claimed")).toBe(true);
            await h.press("ryve-claim-open");
            expect(linkIdentities(linking.opened[0])).toEqual([H1, H2]);
        } finally {
            await h.dispose();
        }
    });

    test("a hosted snapshot change re-plans a claim on screen", async () => {
        const h = await mount(
            {
                platform: "android",
                linking: fakeLinking(),
                hostedClaims: [HOSTED_1],
            },
            { report: null },
        );
        try {
            await h.press("trigger");
            expect(await h.qrIdentities()).toEqual([LOCAL, H1]);
            await act(async () =>
                h.hosted.publish({
                    claims: [HOSTED_1, HOSTED_2],
                    status: "ready",
                }),
            );
            await settle();
            expect(await h.qrIdentities()).toEqual([LOCAL, H1, H2]);
        } finally {
            await h.dispose();
        }
    });

    test("a report that arrives while the first plan is pending is applied once the modal opens", async () => {
        const { linking, held, control } = holdingLinking();
        const h = await mount(
            { platform: "android", linking, hostedClaims: [HOSTED_1] },
            { report: null },
        );
        try {
            control.hold = true;
            await act(async () => h.tapNow());
            expect(held).toHaveLength(1);
            await h.publish({ report: report([LOCAL, H1], [LOCAL, H1]) });
            control.hold = false;
            await act(async () => held[0]());
            await settle();
            expect(h.exists("ryve-claim-claimed")).toBe(true);
        } finally {
            await h.dispose();
        }
    });
});

test("Strict Mode (effects replayed): the modal still follows new reports", async () => {
    const h = await mount(
        {
            platform: "android",
            linking: fakeLinking(),
            hostedClaims: [HOSTED_1],
        },
        { report: null, strict: true },
    );
    try {
        await h.press("trigger");
        expect(h.exists("ryve-claim-open")).toBe(true);
        await h.publish({ report: report([LOCAL, H1], [LOCAL, H1]) });
        expect(h.exists("ryve-claim-claimed")).toBe(true);
    } finally {
        await h.dispose();
    }
});

describe("the claim QR", () => {
    test("a revealed QR hides again when a report changes what it encodes", async () => {
        const h = await mount(
            {
                platform: "android",
                linking: fakeLinking(),
                hostedClaims: [HOSTED_1, HOSTED_2],
            },
            { report: null },
        );
        try {
            await h.press("trigger");
            expect(await h.qrIdentities()).toEqual([LOCAL, H1, H2]);
            expect(h.qrShown()).toBe(true);
            await h.publish({
                report: report([LOCAL, H1, H2], [LOCAL]),
                ryveInstalled: true,
            });
            // A different claim: hidden behind Reveal QR again.
            expect(h.exists("ryve-claim-already-claimed")).toBe(true);
            expect(h.qrShown()).toBe(false);
            expect(h.exists("ryve-claim-qr-reveal")).toBe(true);
            expect(await h.qrIdentities()).toEqual([H1, H2]);
            // An unchanged hosted poll (a new list, the same claims) keeps it
            // revealed.
            await act(async () =>
                h.hosted.publish({
                    claims: [HOSTED_1, HOSTED_2],
                    status: "ready",
                }),
            );
            await settle();
            expect(h.qrShown()).toBe(true);
            // The same claim again (an unrelated status change) stays revealed.
            await h.publish({ ryveInstalled: false });
            await h.publish({ ryveInstalled: true });
            expect(h.qrShown()).toBe(true);
        } finally {
            await h.dispose();
        }
    });
});

describe("Claim again (Settings › Rewards)", () => {
    test("warns first, then claims every station regardless of status", async () => {
        const linking = fakeLinking();
        const h = await mount(
            { platform: "android", linking, hostedClaims: [HOSTED_1] },
            { report: report([LOCAL, H1], [LOCAL, H1]) },
        );
        try {
            await h.press("again");
            expect(h.exists("ryve-claim-again-warning")).toBe(true);
            expect(h.texts()).toEqual(
                expect.arrayContaining([
                    en.RYVE_CLAIM_AGAIN_TITLE_I18N.string,
                    en.RYVE_CLAIM_AGAIN_BODY_I18N.string,
                ]),
            );
            expect(h.buttons()).toEqual([
                ["ryve-claim-again-continue", "primary"],
                ["ryve-claim-again-cancel", "secondary"],
            ]);
            expect(linking.opened).toEqual([]);
            await h.press("ryve-claim-again-continue");
            expect(h.exists("ryve-claim-claimed")).toBe(false);
            expect(h.exists("ryve-claim-already-claimed")).toBe(false);
            expect(await h.qrIdentities()).toEqual([LOCAL, H1]);
            // A report arriving now does not take the claim away.
            await h.publish({ report: report([LOCAL, H1], [LOCAL, H1]) });
            expect(h.exists("ryve-claim-open")).toBe(true);
            await h.press("ryve-claim-open");
            expect(linkIdentities(linking.opened[0])).toEqual([LOCAL, H1]);
        } finally {
            await h.dispose();
        }
    });

    test("a hosted poll while Continue's plan is pending still ends on the full claim", async () => {
        const { linking, held, control, opened } = holdingLinking();
        const h = await mount(
            { platform: "android", linking, hostedClaims: [HOSTED_1] },
            { report: report([LOCAL, H1], [LOCAL, H1]) },
        );
        try {
            await h.press("again");
            expect(h.exists("ryve-claim-again-warning")).toBe(true);
            control.hold = true;
            await h.press("ryve-claim-again-continue");
            expect(held).toHaveLength(1);
            // A poll with unchanged claims (a new list) re-plans meanwhile.
            await act(async () =>
                h.hosted.publish({ claims: [HOSTED_1], status: "ready" }),
            );
            await settle();
            expect(held).toHaveLength(2);
            control.hold = false;
            await act(async () => {
                for (const release of held) release();
            });
            await settle();
            expect(h.exists("ryve-claim-again-warning")).toBe(false);
            expect(h.exists("ryve-claim-claimed")).toBe(false);
            expect(await h.qrIdentities()).toEqual([LOCAL, H1]);
            await h.press("ryve-claim-open");
            expect(linkIdentities(opened[0])).toEqual([LOCAL, H1]);
        } finally {
            await h.dispose();
        }
    });

    test("a hosted poll before Continue keeps the warning", async () => {
        const h = await mount(
            {
                platform: "android",
                linking: fakeLinking(),
                hostedClaims: [HOSTED_1],
            },
            { report: report([LOCAL, H1], [LOCAL, H1]) },
        );
        try {
            await h.press("again");
            await act(async () =>
                h.hosted.publish({ claims: [HOSTED_1], status: "ready" }),
            );
            await settle();
            expect(h.exists("ryve-claim-again-warning")).toBe(true);
        } finally {
            await h.dispose();
        }
    });

    test("Cancel closes the warning without handing anything over", async () => {
        const linking = fakeLinking();
        const h = await mount(
            { platform: "android", linking },
            { report: report([LOCAL], [LOCAL]) },
        );
        try {
            await h.press("again");
            await h.press("ryve-claim-again-cancel");
            expect(modal?.isOpen).toBe(false);
            expect(linking.opened).toEqual([]);
        } finally {
            await h.dispose();
        }
    });
});

describe("claim summary (Settings › Rewards)", () => {
    test("counts the claimed stations among those a claim covers", async () => {
        const h = await mount(
            {
                platform: "android",
                linking: fakeLinking(),
                hostedClaims: [HOSTED_1, HOSTED_2],
            },
            { report: report([LOCAL, H1, H2], [H1]) },
        );
        try {
            // Install detection has not answered yet: nothing counts.
            expect(summary).toEqual({
                identities: [LOCAL, H1, H2],
                claimed: 0,
            });
            await h.publish({ ryveInstalled: true });
            expect(summary?.claimed).toBe(1);
            await h.publish({ ryveInstalled: false });
            expect(summary?.claimed).toBe(0);
            // E2E builds: an injected report stands in for Ryve.
            await h.publish({ assumeRyveInstalled: true });
            expect(summary?.claimed).toBe(1);
        } finally {
            await h.dispose();
        }
    });
});
