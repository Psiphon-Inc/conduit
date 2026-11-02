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
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { Share } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { PersonalPairingShareModal } from "@/src/components/PersonalPairingShareModal";
import { PersonalPairingScreen } from "@/src/components/pairing/PersonalPairingScreen";
import { ToastProvider } from "@/src/components/ui/Toast";
import { QUERYKEY_CONDUIT_NAME } from "@/src/constants";
import i18nService from "@/src/i18n/i18n";

jest.mock("expo-clipboard", () => ({
    setStringAsync: jest.fn(async () => true),
}));
jest.mock("@/src/sound", () => ({ playSound: jest.fn() }));
let mockSearchParams: { from?: string } = {};
jest.mock("expo-router", () => ({
    useLocalSearchParams: () => mockSearchParams,
    router: { canGoBack: jest.fn(() => false), back: jest.fn() },
}));
jest.mock("@/src/personalCompartmentId", () => ({
    markPersonalPairingLinkUsed: jest.fn(async () => {}),
}));

const { markPersonalPairingLinkUsed } = jest.requireMock(
    "@/src/personalCompartmentId",
) as { markPersonalPairingLinkUsed: jest.Mock };

// Redacted fixture, not a real pairing identity.
const ID = "A".repeat(43);

beforeAll(() => i18nService.initI18n());
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    jest.restoreAllMocks();
});

const control = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function",
        { deep: false },
    )[0];

async function mount(element: React.ReactElement) {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData([QUERYKEY_CONDUIT_NAME], "Example Station");
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <ToastProvider>
                    <ModalProvider>
                        {element}
                        <ModalHost />
                    </ModalProvider>
                </ToastProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    const mounted = renderer;
    return {
        renderer: mounted,
        async dispose() {
            await act(async () => mounted.unmount());
            client.clear();
        },
    };
}

/** Reveals (`-qr-reveal`) or hides (tap on `-qr-code`) the pairing QR gate. */
async function toggleQR(
    renderer: ReactTestRenderer,
    prefix: string,
    target: "reveal" | "code",
) {
    const node = control(renderer, `${prefix}-qr-${target}`);
    expect(node).toBeDefined();
    await act(async () => node.props.onPress());
}

const surfaces = [
    [
        "Personal Pairing page",
        "pairing-page",
        () => (
            <PersonalPairingScreen
                personalCompartmentId={ID}
                wrapperBaseUrl={null}
                canReset={false}
                resetScope="device"
                reset={async () => {}}
            />
        ),
    ],
    [
        "Home pairing modal",
        "pairing-modal",
        () => (
            <PersonalPairingShareModal
                personalCompartmentId={ID}
                wrapperBaseUrl={null}
            />
        ),
    ],
] as const;

describe.each(surfaces)(
    "identity-sync used-marking on the %s",
    (_name, prefix, element) => {
        test("Copy marks the shared ID used", async () => {
            const h = await mount(element());
            try {
                await act(async () =>
                    control(h.renderer, `${prefix}-copy`).props.onPress(),
                );
                expect(markPersonalPairingLinkUsed).toHaveBeenCalledWith(ID);
            } finally {
                await h.dispose();
            }
        });

        test("the Share sheet marks it used unless dismissed (iOS); the token fallback marks it too", async () => {
            const share = jest
                .spyOn(Share, "share")
                .mockResolvedValueOnce({ action: Share.dismissedAction })
                .mockResolvedValueOnce({ action: Share.sharedAction })
                .mockRejectedValueOnce(new Error("no sheet"));
            const h = await mount(element());
            try {
                const press = () =>
                    act(async () =>
                        control(h.renderer, `${prefix}-share`).props.onPress(),
                    );
                await press();
                expect(markPersonalPairingLinkUsed).not.toHaveBeenCalled();
                await press();
                expect(markPersonalPairingLinkUsed).toHaveBeenCalledTimes(1);
                await press();
                expect(markPersonalPairingLinkUsed).toHaveBeenCalledTimes(2);
                expect(share).toHaveBeenCalledTimes(3);
                expect(markPersonalPairingLinkUsed).toHaveBeenCalledWith(ID);
            } finally {
                await h.dispose();
            }
        });

        test("revealing the QR (onRevealedChange) marks it used once per reveal; hiding does not", async () => {
            const h = await mount(element());
            try {
                expect(markPersonalPairingLinkUsed).not.toHaveBeenCalled();
                await toggleQR(h.renderer, prefix, "reveal");
                expect(markPersonalPairingLinkUsed).toHaveBeenCalledTimes(1);
                expect(markPersonalPairingLinkUsed).toHaveBeenCalledWith(ID);
                // Re-rendering a revealed code does not count again.
                await act(async () => jest.advanceTimersByTime(500));
                expect(markPersonalPairingLinkUsed).toHaveBeenCalledTimes(1);
                // Hiding does not mark; revealing again does.
                await toggleQR(h.renderer, prefix, "code");
                expect(markPersonalPairingLinkUsed).toHaveBeenCalledTimes(1);
                await toggleQR(h.renderer, prefix, "reveal");
                expect(markPersonalPairingLinkUsed).toHaveBeenCalledTimes(2);
            } finally {
                await h.dispose();
            }
        });
    },
);

test("nothing is marked while the link is unavailable", async () => {
    const h = await mount(
        <PersonalPairingScreen
            personalCompartmentId={null}
            wrapperBaseUrl={null}
            canReset={false}
            resetScope="device"
            reset={async () => {}}
        />,
    );
    try {
        await act(async () =>
            control(h.renderer, "pairing-page-copy").props.onPress(),
        );
        // The gate is disabled: pressing it reveals (and marks) nothing.
        await toggleQR(h.renderer, "pairing-page", "reveal");
        expect(
            h.renderer.root.findAll(
                (node) => node.props.testID === "pairing-page-qr-code",
            ),
        ).toHaveLength(0);
        expect(markPersonalPairingLinkUsed).not.toHaveBeenCalled();
    } finally {
        await h.dispose();
    }
});
