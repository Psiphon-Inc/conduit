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
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { PersonalPairingShareModal } from "@/src/components/PersonalPairingShareModal";
import { QRDisplay } from "@/src/components/QRDisplay";
import { PersonalPairingScreen } from "@/src/components/pairing/PersonalPairingScreen";
import { ToastProvider } from "@/src/components/ui/Toast";
import { QUERYKEY_CONDUIT_NAME } from "@/src/constants";
import i18nService from "@/src/i18n/i18n";
import en from "@/src/i18n/locales/en/translation.json";
import type { PersonalPairingResetAttempt } from "@/src/pairing/reset";

jest.mock("expo-clipboard", () => ({
    setStringAsync: jest.fn(async () => true),
}));
jest.mock("@/src/sound", () => ({ playSound: jest.fn() }));
let mockSearchParams: { from?: string } = {};
jest.mock("expo-router", () => ({
    useLocalSearchParams: () => mockSearchParams,
    router: { canGoBack: jest.fn(() => false), back: jest.fn() },
}));

const Clipboard = jest.requireMock("expo-clipboard") as {
    setStringAsync: jest.Mock;
};

// Redacted fixtures, not real pairing identities.
const OLD = "A".repeat(43);
const NEW = `${"B".repeat(42)}A`;
const WRAPPER = "https://pairing.example.test";

beforeAll(() => i18nService.initI18n());
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
});

const control = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function",
        { deep: false },
    )[0];

const qrData = (renderer: ReactTestRenderer) =>
    renderer.root.findAllByType(QRDisplay).map((node) => node.props.data);

const tokenId = (link: string) =>
    JSON.parse(
        Buffer.from(
            link.slice(link.indexOf("/pair/") + 6),
            "base64url",
        ).toString("utf8"),
    ).data.id;

async function advance(ms: number) {
    await act(async () => {
        jest.advanceTimersByTime(ms);
    });
}

async function mount(element: React.ReactElement, name = "Dave’s Conduit") {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData([QUERYKEY_CONDUIT_NAME], name);
    const tree = (child: React.ReactElement) => (
        <QueryClientProvider client={client}>
            <ToastProvider>
                <ModalProvider>
                    {child}
                    <ModalHost />
                </ModalProvider>
            </ToastProvider>
        </QueryClientProvider>
    );
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(tree(element));
    });
    if (!renderer) throw new Error("did not mount");
    const mounted = renderer;
    return {
        renderer: mounted,
        update: (next: React.ReactElement) =>
            act(async () => mounted.update(tree(next))),
        async dispose() {
            await act(async () => mounted.unmount());
            client.clear();
        },
    };
}

async function copied(renderer: ReactTestRenderer, copyID: string) {
    await act(async () => control(renderer, copyID).props.onPress());
    return String(Clipboard.setStringAsync.mock.calls.at(-1)?.[0]);
}

test("modal: QR hidden by default; revealed it encodes exactly the copied link; language does not change it", async () => {
    const h = await mount(
        <PersonalPairingShareModal
            personalCompartmentId={OLD}
            wrapperBaseUrl={WRAPPER}
        />,
    );
    try {
        expect(qrData(h.renderer)).toEqual([]);
        const reveal = control(h.renderer, "pairing-modal-qr-reveal");
        expect(reveal.props.disabled).toBe(false);
        await act(async () => reveal.props.onPress());
        const link = await copied(h.renderer, "pairing-modal-copy");
        expect(link.startsWith(`${WRAPPER}/pair/`)).toBe(true);
        expect(qrData(h.renderer)).toEqual([link]);
        const code = control(h.renderer, "pairing-modal-qr-code");
        expect(code.props.accessibilityLabel).toBe(
            en.PAIRING_QR_ACCESSIBILITY_I18N.string,
        );
        expect(code.props.accessibilityLabel).not.toContain("pair/");

        await act(async () =>
            control(h.renderer, "pairing-modal-language").props.onPress(),
        );
        await act(async () =>
            control(h.renderer, "pairing-language-de").props.onPress(),
        );
        expect(qrData(h.renderer)).toEqual([link]);
    } finally {
        await h.dispose();
    }
});

test("modal: a new acknowledged ID collapses the reveal; unavailable disables it", async () => {
    const modal = (id: string | null) => (
        <PersonalPairingShareModal personalCompartmentId={id} />
    );
    const h = await mount(modal(OLD));
    try {
        await act(async () =>
            control(h.renderer, "pairing-modal-qr-reveal").props.onPress(),
        );
        expect(qrData(h.renderer)).toHaveLength(1);
        await h.update(modal(NEW));
        expect(qrData(h.renderer)).toEqual([]);
        await act(async () =>
            control(h.renderer, "pairing-modal-qr-reveal").props.onPress(),
        );
        expect(tokenId(qrData(h.renderer)[0])).toBe(NEW);

        await h.update(modal(null));
        expect(qrData(h.renderer)).toEqual([]);
        const reveal = control(h.renderer, "pairing-modal-qr-reveal");
        expect(reveal.props.disabled).toBe(true);
        expect(control(h.renderer, "pairing-modal-copy").props.disabled).toBe(
            true,
        );
        await act(async () => reveal.props.onPress());
        expect(qrData(h.renderer)).toEqual([]);
    } finally {
        await h.dispose();
    }
});

test("modal: no valid station name disables the reveal with Copy/Share", async () => {
    const h = await mount(
        <PersonalPairingShareModal personalCompartmentId={OLD} />,
        "",
    );
    try {
        expect(control(h.renderer, "pairing-modal-copy").props.disabled).toBe(
            true,
        );
        expect(
            control(h.renderer, "pairing-modal-qr-reveal").props.disabled,
        ).toBe(true);
    } finally {
        await h.dispose();
    }
});

test("page: QR encodes the copied link and collapses after Reset to the new link", async () => {
    let page: (id: string | null) => React.ReactElement = () => <></>;
    const h = await mount(<></>);
    page = (id) => (
        <PersonalPairingScreen
            personalCompartmentId={id}
            wrapperBaseUrl={null}
            canReset={id != null}
            resetScope="device"
            reset={async (_attempt: PersonalPairingResetAttempt) => {
                // The owner resolves once the new ID is acknowledged.
                await h.update(page(NEW));
            }}
        />
    );
    await h.update(page(OLD));
    try {
        expect(qrData(h.renderer)).toEqual([]);
        await act(async () =>
            control(h.renderer, "pairing-page-qr-reveal").props.onPress(),
        );
        const before = await copied(h.renderer, "pairing-page-copy");
        expect(qrData(h.renderer)).toEqual([before]);
        expect(tokenId(before)).toBe(OLD);

        await act(async () =>
            control(h.renderer, "pairing-page-reset").props.onPress(),
        );
        await advance(650);
        await act(async () =>
            control(h.renderer, "pairing-reset-confirm").props.onPress(),
        );
        await advance(400);
        await advance(300);
        expect(
            h.renderer.root.findAll(
                (node) => node.props.testID === "pairing-page-reset-notice",
            ).length,
        ).toBeGreaterThan(0);
        // The old code is never shown for the new link.
        expect(qrData(h.renderer)).toEqual([]);
        await act(async () =>
            control(h.renderer, "pairing-page-qr-reveal").props.onPress(),
        );
        const after = await copied(h.renderer, "pairing-page-copy");
        expect(tokenId(after)).toBe(NEW);
        expect(qrData(h.renderer)).toEqual([after]);
    } finally {
        await h.dispose();
    }
});

test("page: applying/unavailable keeps the QR hidden and the reveal disabled", async () => {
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
        const reveal = control(h.renderer, "pairing-page-qr-reveal");
        expect(reveal.props.disabled).toBe(true);
        await act(async () => reveal.props.onPress());
        expect(qrData(h.renderer)).toEqual([]);
    } finally {
        await h.dispose();
    }
});
