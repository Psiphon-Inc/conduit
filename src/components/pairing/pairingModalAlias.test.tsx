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
import { Keyboard, Pressable, StyleSheet, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { APP_SKINS } from "@/src/appearance/appSkins";
import { persistConduitAlias } from "@/src/common/conduitAlias";
import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import { PersonalPairingShareModal } from "@/src/components/PersonalPairingShareModal";
import { MorphModalPanel } from "@/src/components/home/MorphModalPanel";
import {
    BLUR_COMMIT_DELAY_MS,
    REJECTED_SUBMIT_GRACE_MS,
} from "@/src/components/pairing/SharingFromRow";
import { ToastProvider } from "@/src/components/ui/Toast";
import {
    QUERYKEY_CONDUIT_NAME,
    SECURESTORE_CONDUIT_NAME_KEY,
} from "@/src/constants";
import { useConduitName } from "@/src/hooks";
import i18nService from "@/src/i18n/i18n";
import translation from "@/src/i18n/locales/en/translation.json";

jest.mock("expo-clipboard", () => ({
    setStringAsync: jest.fn(async () => true),
}));
jest.mock("@/src/sound", () => ({ playSound: jest.fn() }));
let mockAliasOwner: {
    authenticated: boolean;
    updateAccountAlias: ((alias: string) => Promise<{ alias: string }>) | null;
} = { authenticated: false, updateAccountAlias: null };
jest.mock("@/src/hosted/experience/hooks", () => ({
    useHostedAliasOwner: () => mockAliasOwner,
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
    mockAliasOwner = { authenticated: false, updateAccountAlias: null };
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

const nodes = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) => node.props.testID === testID && typeof node.type !== "string",
    );
const input = (renderer: ReactTestRenderer) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === "pairing-modal-name-input" &&
            typeof node.props.onChangeText === "function",
    )[0];

async function mountModal(client: QueryClient) {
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
    await act(async () => control(renderer!, "open-pairing").props.onPress());
    await settle();
    return renderer;
}

/**
 * “Sharing from” row: without a name the row
 * keeps its shape and its value is the call to action; tapping it edits the
 * name in place (no second modal), Done saves through the shared writer.
 * Keeps the earlier regression (62ebd7b) fixed: the first commit sticks, the
 * pairing modal is never remounted (no replayed morph) and a stale
 * SecureStore read never shows the old (empty) name again.
 */
test("unnamed: “Name your station” edits the name in place in the pairing modal and the first Done sticks", async () => {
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
    const r = await mountModal(client);
    const panels = () => r.root.findAllByType(MorphModalPanel);
    try {
        expect(panels()).toHaveLength(1);
        const pairingPanel = panels()[0];
        // Same row shape, the value is the call to action.
        const row = control(r, "pairing-modal-sharing-from");
        expect(row.props.accessibilityRole).toBe("button");
        expect(row.props.accessibilityLabel).toBe(
            "Sharing from, Name your station",
        );
        expect(nodes(r, "pairing-modal-name-needed").length).toBeGreaterThan(0);
        expect(nodes(r, "pairing-modal-name")).toHaveLength(0);
        expect(texts(r)).toContain("Name your station");
        // A filled chip in the primary button colours; the chip is the
        // affordance, so no pencil.
        const skin = APP_SKINS.current;
        const chip = r.root.find(
            (node) =>
                node.props.testID === "pairing-modal-name-needed" &&
                typeof node.type === "string",
        );
        expect(StyleSheet.flatten(chip.props.style).backgroundColor).toBe(
            skin.home.actionPrimary,
        );
        expect(
            StyleSheet.flatten(chip.findAllByType(Text)[0].props.style).color,
        ).toBe(skin.home.onActionPrimary);
        expect(nodes(r, "pairing-modal-name-pencil")).toHaveLength(0);
        expect(control(r, "pairing-modal-copy").props.disabled).toBe(true);

        await act(async () => row.props.onPress());
        await settle(300);
        // In place: the row is now the field, still in the same modal.
        expect(panels()).toEqual([pairingPanel]);
        expect(nodes(r, "pairing-modal-sharing-from")).toHaveLength(0);
        expect(input(r).props.placeholder).toBe("Input your Conduit name");
        expect(input(r).props.accessibilityLabel).toBe("Station name");
        expect(texts(r)).toContain(
            "Anyone you share personal pairing with will see this text",
        );
        await act(async () => input(r).props.onChangeText("Roof top"));
        names.length = 0;
        await act(async () => input(r).props.onSubmitEditing());
        expect(panels()).toEqual([pairingPanel]);
        await settle();
        expect(panels()).toEqual([pairingPanel]);
        // Back to the row, named at once, never reverting to the old name.
        expect(names).not.toContain("");
        expect(client.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe("Roof top");
        expect(nodes(r, "pairing-modal-name-input")).toHaveLength(0);
        expect(nodes(r, "pairing-modal-name-needed")).toHaveLength(0);
        expect(texts(r)).toContain("Roof top");
        expect(
            control(r, "pairing-modal-sharing-from").props.accessibilityLabel,
        ).toBe("Sharing from, Roof top");
        expect(nodes(r, "pairing-modal-name-pencil").length).toBeGreaterThan(0);
        expect(values[SECURESTORE_CONDUIT_NAME_KEY]).toBe("Roof top");
        expect(control(r, "pairing-modal-copy").props.disabled).toBe(false);
    } finally {
        await act(async () => r.unmount());
        client.clear();
    }
});

test("named: a rejected Done keeps the field, keyboard and reason up, even if the platform blurs right after; a later leave keeps the stored name", async () => {
    const dismiss = jest.spyOn(Keyboard, "dismiss");
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData([QUERYKEY_CONDUIT_NAME], "Dave's Conduit");
    const r = await mountModal(client);
    try {
        expect(texts(r)).toContain("Dave's Conduit");
        await act(async () =>
            control(r, "pairing-modal-sharing-from").props.onPress(),
        );
        await settle(200);
        expect(input(r).props.value).toBe("Dave's Conduit");
        // Done submits without blurring (native), so a rejection stays up.
        expect(input(r).props.submitBehavior).toBe("submit");
        await act(async () => input(r).props.onChangeText("admin"));
        await act(async () => input(r).props.onSubmitEditing());
        // A platform blur straight after that Done (RN's default
        // blur-and-submit, or the keyboard hiding) must not close it.
        await act(async () => input(r).props.onBlur());
        await settle(BLUR_COMMIT_DELAY_MS + 200);
        expect(nodes(r, "pairing-modal-name-input")).toHaveLength(1);
        expect(nodes(r, "pairing-modal-name-error").length).toBeGreaterThan(0);
        expect(dismiss).not.toHaveBeenCalled();
        // Later, leaving (blur) ends the edit without writing the rejected
        // name.
        await settle(REJECTED_SUBMIT_GRACE_MS);
        await act(async () => input(r).props.onFocus());
        await act(async () => input(r).props.onBlur());
        await settle(BLUR_COMMIT_DELAY_MS + 200);
        expect(nodes(r, "pairing-modal-name-input")).toHaveLength(0);
        expect(client.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe(
            "Dave's Conduit",
        );
    } finally {
        await act(async () => r.unmount());
        client.clear();
    }
});

test("an accepted Done saves once, closes the field and dismisses the keyboard", async () => {
    const dismiss = jest.spyOn(Keyboard, "dismiss");
    const store = jest.requireMock("expo-secure-store") as {
        setItemAsync: jest.Mock;
    };
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData([QUERYKEY_CONDUIT_NAME], "Dave's Conduit");
    const r = await mountModal(client);
    try {
        await act(async () =>
            control(r, "pairing-modal-sharing-from").props.onPress(),
        );
        await settle(200);
        await act(async () => input(r).props.onChangeText("Rooftop"));
        store.setItemAsync.mockClear();
        await act(async () => input(r).props.onSubmitEditing());
        // Any blur the dismissal causes is not a second save.
        await settle(BLUR_COMMIT_DELAY_MS + 300);
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(nodes(r, "pairing-modal-name-input")).toHaveLength(0);
        expect(client.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe("Rooftop");
        expect(
            store.setItemAsync.mock.calls.filter(
                ([key]) => key === SECURESTORE_CONDUIT_NAME_KEY,
            ),
        ).toEqual([[SECURESTORE_CONDUIT_NAME_KEY, "Rooftop"]]);
    } finally {
        await act(async () => r.unmount());
        await settle(300);
        client.clear();
    }
});

test("the clear × keeps the field open (no blur commit); a plain blur saves; closing the modal while editing saves", async () => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData([QUERYKEY_CONDUIT_NAME], "Dave's Conduit");
    const r = await mountModal(client);
    try {
        await act(async () =>
            control(r, "pairing-modal-sharing-from").props.onPress(),
        );
        await settle(200);
        // Pressing × may blur the input first (web): the edit stays open.
        await act(async () =>
            control(r, "pairing-modal-name-clear").props.onPressIn(),
        );
        await act(async () => input(r).props.onBlur());
        await act(async () =>
            control(r, "pairing-modal-name-clear").props.onPress(),
        );
        await settle(300);
        expect(input(r).props.value).toBe("");
        await act(async () => input(r).props.onFocus());
        await act(async () => input(r).props.onChangeText("Balcony"));
        await act(async () => input(r).props.onBlur());
        await settle(300);
        expect(nodes(r, "pairing-modal-name-input")).toHaveLength(0);
        expect(client.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe("Balcony");

        await act(async () =>
            control(r, "pairing-modal-sharing-from").props.onPress(),
        );
        await settle(200);
        await act(async () => input(r).props.onChangeText("Garden shed"));
    } finally {
        // Unmounting mid-edit (modal closed) saves what was typed.
        await act(async () => r.unmount());
        // Let the serialized alias write land before the fake clock is reset.
        await settle(300);
    }
    expect(client.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe("Garden shed");
    client.clear();
});

test("signed in, an empty name is required: Done keeps the field open with the reason", async () => {
    const updateAccountAlias = jest.fn(async (alias: string) => ({ alias }));
    mockAliasOwner = { authenticated: true, updateAccountAlias };
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData([QUERYKEY_CONDUIT_NAME], "Dave's Conduit");
    const r = await mountModal(client);
    try {
        await act(async () =>
            control(r, "pairing-modal-sharing-from").props.onPress(),
        );
        await settle(200);
        await act(async () => input(r).props.onChangeText(""));
        await act(async () => input(r).props.onSubmitEditing());
        expect(nodes(r, "pairing-modal-name-input")).toHaveLength(1);
        expect(texts(r)).toContain(
            translation.STATION_NAME_REQUIRED_SIGNED_IN_I18N.string,
        );
        await act(async () => input(r).props.onChangeText("Rooftop"));
        await act(async () => input(r).props.onSubmitEditing());
        await settle(200);
        // Signed in, the hosted account owns the name.
        expect(updateAccountAlias).toHaveBeenCalledWith("Rooftop");
        expect(nodes(r, "pairing-modal-name-input")).toHaveLength(0);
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
