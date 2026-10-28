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
import * as SecureStore from "expo-secure-store";
import { Pressable, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { persistConduitAlias } from "@/src/common/conduitAlias";
import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import { PersonalPairingShareModal } from "@/src/components/PersonalPairingShareModal";
import { MorphModalPanel } from "@/src/components/home/MorphModalPanel";
import { ToastProvider } from "@/src/components/ui/Toast";
import {
    QUERYKEY_CONDUIT_NAME,
    SECURESTORE_CONDUIT_NAME_KEY,
} from "@/src/constants";
import { useConduitName } from "@/src/hooks";
import i18nService from "@/src/i18n/i18n";

jest.mock("expo-clipboard", () => ({
    setStringAsync: jest.fn(async () => true),
}));
jest.mock("@/src/sound", () => ({ playSound: jest.fn() }));
jest.mock("@/src/hosted/experience/hooks", () => ({
    useHostedExperienceState: () => ({ authPhase: "signed-out" }),
    useHostedExperienceActions: () => ({ updateAccountAlias: jest.fn() }),
}));

const ID = "jgr+fj3yz6Wpn/vV7qlP4Sh+hBkThZCDEe6+OVJEm2g";

beforeAll(() => i18nService.initI18n());
beforeEach(() => {
    jest.useFakeTimers();
    (
        SecureStore as typeof SecureStore & { __resetStore: () => void }
    ).__resetStore();
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

function Opener() {
    const { openModal } = useModal();
    return (
        <Pressable
            testID="open-pairing"
            onPress={() =>
                openModal(
                    <PersonalPairingShareModal personalCompartmentId={ID} />,
                )
            }
        />
    );
}

const control = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === testID &&
            typeof node.props.onPress === "function",
    )[0];

const texts = (renderer: ReactTestRenderer) =>
    renderer.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join(""));

async function settle(ms = 1000) {
    for (let elapsed = 0; elapsed < ms; elapsed += 50)
        await act(async () => {
            jest.advanceTimersByTime(50);
        });
}

/**
 * Regression (batch, device walkthrough at 62ebd7b): naming the station
 * from the Home Personal Pairing modal replayed the modal's open morph and
 * showed the old (empty) name once, so the name had to be entered twice.
 * Causes: ModalHost rendered only the top ModalStore entry, so pushing the
 * name editor unmounted the pairing modal and popping remounted it (morph
 * replay); the remount's `conduitName` observer refetched SecureStore (stale
 * by default) and its read, started before the write landed, overwrote the
 * optimistic name with the old value.
 */
test("naming the station from the Home pairing modal sticks on the first commit, without replaying the modal", async () => {
    // Device SecureStore is asynchronous native I/O: a read started before a
    // write returns the old value.
    const store = jest.requireMock("expo-secure-store") as {
        getItemAsync: jest.Mock;
        setItemAsync: jest.Mock;
    };
    const values: Record<string, string> = {};
    store.getItemAsync.mockImplementation(
        (key: string) =>
            new Promise((resolve) => {
                const snapshot = values[key] ?? null;
                setTimeout(() => resolve(snapshot), 20);
            }),
    );
    store.setItemAsync.mockImplementation(
        (key: string, value: string) =>
            new Promise<void>((resolve) =>
                setTimeout(() => {
                    values[key] = value;
                    resolve();
                }, 20),
            ),
    );
    // App defaults (createAppQueryClient): no explicit staleTime.
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
    const names: unknown[] = [];
    client.getQueryCache().subscribe((event) => {
        if (
            event.type === "updated" &&
            event.query.queryKey[0] === QUERYKEY_CONDUIT_NAME &&
            event.action.type === "success"
        )
            names.push(event.query.state.data);
    });
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <ToastProvider>
                    <ModalProvider>
                        <Opener />
                        <ModalHost />
                    </ModalProvider>
                </ToastProvider>
            </QueryClientProvider>,
        );
    });
    if (!renderer) throw new Error("did not mount");
    const r = renderer;
    const panels = () => r.root.findAllByType(MorphModalPanel);
    try {
        await act(async () => control(r, "open-pairing").props.onPress());
        await settle();
        expect(panels()).toHaveLength(1);
        const pairingPanel = panels()[0];
        await act(async () => control(r, "alias-trigger").props.onPress());
        await settle(300);
        // The pairing modal stays mounted under the name editor.
        expect(panels()).toEqual([pairingPanel]);
        await act(async () =>
            r.root
                .findAll((node) => node.props.testID === "alias-input")[0]
                .props.onChangeText("Roof top"),
        );
        names.length = 0;
        await act(async () => control(r, "alias-commit").props.onPress());
        // Same panel instance: no remount, so no replayed open morph.
        expect(panels()).toEqual([pairingPanel]);
        await settle();
        expect(panels()).toEqual([pairingPanel]);
        // The new name shows at once and never reverts to the old one.
        expect(names).not.toContain("");
        expect(client.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe("Roof top");
        expect(texts(r)).toContain("Roof top");
        expect(
            r.root.findAll((n) => n.props.testID === "alias-trigger"),
        ).toHaveLength(0);
        expect(values[SECURESTORE_CONDUIT_NAME_KEY]).toBe("Roof top");
    } finally {
        await act(async () => r.unmount());
        client.clear();
    }
});

test("a name reader that mounts while the write is still landing never reads the old name back (page, Settings row)", async () => {
    const store = jest.requireMock("expo-secure-store") as {
        getItemAsync: jest.Mock;
        setItemAsync: jest.Mock;
    };
    const values: Record<string, string> = {};
    store.getItemAsync.mockImplementation(
        (key: string) =>
            new Promise((resolve) => {
                const snapshot = values[key] ?? null;
                setTimeout(() => resolve(snapshot), 20);
            }),
    );
    store.setItemAsync.mockImplementation(
        (key: string, value: string) =>
            new Promise<void>((resolve) =>
                setTimeout(() => {
                    values[key] = value;
                    resolve();
                }, 40),
            ),
    );
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });
    const seen: (string | undefined)[] = [];
    function Reader() {
        const { data } = useConduitName();
        seen.push(data);
        return null;
    }
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = create(
            <QueryClientProvider client={client}>
                <Reader />
            </QueryClientProvider>,
        );
    });
    await settle(100);
    expect(client.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe("");
    const write = persistConduitAlias("Roof top", {
        queryClient: client,
        updateAccountAlias: null,
    });
    seen.length = 0;
    // A second reader mounts mid-write (e.g. the name row after a leave).
    await act(async () => {
        renderer?.update(
            <QueryClientProvider client={client}>
                <Reader />
                <Reader />
            </QueryClientProvider>,
        );
    });
    await settle(200);
    await act(async () => {
        await write;
    });
    expect(seen).not.toContain("");
    expect(client.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe("Roof top");
    await act(async () => renderer?.unmount());
    client.clear();
});
