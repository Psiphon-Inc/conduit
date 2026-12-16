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
import { Share, Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import { ModalHost, ModalProvider } from "@/src/components/ModalStore";
import { PersonalPairingScreen } from "@/src/components/pairing/PersonalPairingScreen";
import { ModalFocusBoundary } from "@/src/components/ui/ModalFocusBoundary";
import { ToastProvider } from "@/src/components/ui/Toast";
import {
    QUERYKEY_CONDUIT_NAME,
    QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_STATUS,
} from "@/src/constants";
import i18nService from "@/src/i18n/i18n";
import en from "@/src/i18n/locales/en/translation.json";
import {
    type PersonalPairingResetAttempt,
    PersonalPairingResetError,
    type PersonalPairingResetScope,
} from "@/src/pairing/reset";

jest.mock("expo-clipboard", () => ({
    setStringAsync: jest.fn(async () => true),
}));
jest.mock("@/src/sound", () => ({ playSound: jest.fn() }));
let mockSearchParams: { from?: string } = {};
jest.mock("expo-router", () => ({
    useLocalSearchParams: () => mockSearchParams,
    router: {
        canGoBack: jest.fn(() => false),
        back: jest.fn(),
        replace: jest.fn(),
    },
}));

const Clipboard = jest.requireMock("expo-clipboard") as {
    setStringAsync: jest.Mock;
};
const { router } = jest.requireMock("expo-router") as {
    router: { replace: jest.Mock };
};

// Redacted fixtures, not real pairing identities.
const OLD = "A".repeat(43);
const NEW = `${"B".repeat(42)}A`;

beforeAll(() => i18nService.initI18n());
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    jest.restoreAllMocks();
});

const texts = (renderer: ReactTestRenderer) =>
    renderer.root
        .findAllByType(Text)
        .map((node) => [node.props.children].flat().join(""));

const pressable = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll(
        (node) =>
            node.props.testID === testID &&
            node.props.accessibilityRole === "button" &&
            typeof node.props.onPress === "function",
        { deep: false },
    )[0];

const exists = (renderer: ReactTestRenderer, testID: string) =>
    renderer.root.findAll((node) => node.props.testID === testID).length > 0;

async function advance(ms: number) {
    await act(async () => {
        jest.advanceTimersByTime(ms);
    });
}

interface Props {
    readonly personalCompartmentId: string | null;
    readonly linkChanged?: boolean;
    readonly onAcknowledgeLinkChanged?: () => void;
    readonly canReset: boolean;
    readonly resetScope?: PersonalPairingResetScope;
    readonly reset: (attempt: PersonalPairingResetAttempt) => Promise<void>;
}

async function mount(
    props: Props,
    status: string = "STOPPED",
    peers: { readonly public: number; readonly personal: number } = {
        public: 0,
        personal: 0,
    },
) {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData([QUERYKEY_CONDUIT_NAME], "Dave’s Conduit");
    client.setQueryData([QUERYKEY_INPROXY_STATUS], status);
    client.setQueryData(
        [QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS],
        peers.public,
    );
    client.setQueryData(
        [QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS],
        peers.personal,
    );
    const tree = (next: Props) => (
        <QueryClientProvider client={client}>
            <ToastProvider>
                <ModalProvider>
                    <PersonalPairingScreen
                        wrapperBaseUrl={null}
                        resetScope="device"
                        {...next}
                    />
                    <ModalHost />
                </ModalProvider>
            </ToastProvider>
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
        update: (next: Props) => act(async () => mounted.update(tree(next))),
        async dispose() {
            await act(async () => mounted.unmount());
            client.clear();
        },
    };
}

test("acknowledged link: shows the link, Copy toasts, Share opens the system sheet", async () => {
    const share = jest
        .spyOn(Share, "share")
        .mockResolvedValue({ action: "sharedAction" });
    const h = await mount({
        personalCompartmentId: OLD,
        canReset: true,
        reset: async () => {},
    });
    try {
        const shown = texts(h.renderer);
        for (const text of [
            "Settings",
            en.PERSONAL_PAIRING_TITLE_I18N.string,
            en.PAIRING_PAGE_INTRO_I18N.string,
            "Your link",
            en.PAIRING_LINK_DESCRIPTION_I18N.string,
            "Details",
            "Sharing from",
            // The shared owner shows the normalized (PRECIS) station name.
            "Dave's Conduit",
            "Send link in",
            "Share link",
            "Reset link",
        ])
            expect(shown).toContain(text);
        expect(exists(h.renderer, "pairing-page-link-ready")).toBe(true);
        expect(shown.some((text) => text.startsWith("psiphon://pair/"))).toBe(
            true,
        );
        expect(pressable(h.renderer, "pairing-page-copy").props.disabled).toBe(
            false,
        );
        await act(async () =>
            pressable(h.renderer, "pairing-page-copy").props.onPress(),
        );
        expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
            expect.stringMatching(/^psiphon:\/\/pair\//),
        );
        expect(texts(h.renderer)).toContain(en.PAIRING_LINK_COPIED_I18N.string);
        await act(async () =>
            pressable(h.renderer, "pairing-page-share").props.onPress(),
        );
        expect(share).toHaveBeenCalledWith({
            message: expect.stringContaining("psiphon://pair/"),
        });
        await act(async () =>
            pressable(h.renderer, "pairing-back").props.onPress(),
        );
        expect(router.replace).toHaveBeenCalledWith("/(app)/settings");
    } finally {
        await h.dispose();
    }
});

test("opened from Home's Personal Pairing card, the back row reads Home and returns there", async () => {
    mockSearchParams = { from: "home" };
    const h = await mount({
        personalCompartmentId: null,
        canReset: false,
        reset: jest.fn(async () => {}),
    });
    try {
        const back = pressable(h.renderer, "pairing-back");
        expect(back.props.accessibilityLabel).toBe(
            en.HOME_BACK_ACCESSIBILITY_I18N.string,
        );
        expect(texts(h.renderer)).toContain(en.HOME_I18N.string);
        await act(async () => back.props.onPress());
        expect(router.replace).toHaveBeenCalledWith("/(app)");
    } finally {
        mockSearchParams = {};
        await h.dispose();
    }
});

test("applying/unavailable readback disables Copy, Share and Reset", async () => {
    const reset = jest.fn(async () => {});
    const h = await mount({
        personalCompartmentId: null,
        canReset: false,
        reset,
    });
    try {
        expect(exists(h.renderer, "pairing-page-link-unavailable")).toBe(true);
        expect(texts(h.renderer)).toContain(
            en.PAIRING_LINK_NOT_READY_TITLE_I18N.string,
        );
        for (const id of [
            "pairing-page-copy",
            "pairing-page-share",
            "pairing-page-reset",
        ]) {
            expect(pressable(h.renderer, id).props.disabled).toBe(true);
            await act(async () => pressable(h.renderer, id).props.onPress());
        }
        await advance(500);
        expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
        expect(exists(h.renderer, "pairing-reset-dialog")).toBe(false);
        expect(reset).not.toHaveBeenCalled();
    } finally {
        await h.dispose();
    }
});

test("reset: nondismissible confirm, restart note while running with peers, failure inline and retryable, success shows the new link, notice and toast", async () => {
    const attempts: PersonalPairingResetAttempt[] = [];
    let outcome: "fail" | "unconfirmed" | "succeed" = "fail";
    let props: Props;
    const h = await mount(
        (props = {
            personalCompartmentId: OLD,
            canReset: true,
            reset: async (attempt) => {
                attempts.push(attempt);
                if (outcome === "fail")
                    throw new PersonalPairingResetError("request-failed");
                if (outcome === "unconfirmed")
                    throw new PersonalPairingResetError("not-acknowledged");
                // The owner resolves once the new ID is acknowledged.
                await h.update({ ...props, personalCompartmentId: NEW });
            },
        }),
        "RUNNING",
        { public: 0, personal: 1 },
    );
    try {
        await act(async () =>
            pressable(h.renderer, "pairing-page-reset").props.onPress(),
        );
        await advance(150);
        await advance(500);
        expect(exists(h.renderer, "pairing-reset-dialog")).toBe(true);
        expect(texts(h.renderer)).toEqual(
            expect.arrayContaining([
                en.PAIRING_RESET_CONFIRM_TITLE_I18N.string,
                `${en.PAIRING_RESET_CONFIRM_BODY_I18N.string}\n\n${en.PAIRING_RESET_RESTART_NOTE_I18N.string}`,
            ]),
        );
        expect(
            h.renderer.root.findByType(ModalFocusBoundary).props
                .initialFocusTestID,
        ).toBe("pairing-reset-cancel");

        // Scrim and Escape do nothing on a destructive confirm.
        await act(async () => {
            h.renderer.root
                .find(
                    (node) =>
                        node.props.testID === "pairing-reset-dialog-scrim" &&
                        typeof node.props.onPress === "function",
                )
                .props.onPress();
            h.renderer.root
                .findByType(ModalFocusBoundary)
                .props.onRequestClose();
        });
        await advance(500);
        expect(exists(h.renderer, "pairing-reset-dialog")).toBe(true);

        for (const [next, message] of [
            ["fail", en.PAIRING_RESET_FAILED_I18N.string],
            ["unconfirmed", en.PAIRING_RESET_NOT_CONFIRMED_I18N.string],
        ] as const) {
            outcome = next;
            await act(async () => {
                pressable(h.renderer, "pairing-reset-confirm").props.onPress();
                pressable(h.renderer, "pairing-reset-confirm").props.onPress();
            });
            expect(exists(h.renderer, "pairing-reset-cancel")).toBe(false);
            await advance(399);
            expect(exists(h.renderer, "pairing-reset-dialog-error")).toBe(
                false,
            );
            await advance(1);
            expect(texts(h.renderer)).toContain(message);
            expect(exists(h.renderer, "pairing-reset-cancel")).toBe(true);
        }

        outcome = "succeed";
        await act(async () =>
            pressable(h.renderer, "pairing-reset-confirm").props.onPress(),
        );
        await advance(400);
        await advance(300);
        // Duplicate presses were blocked and every try reused one attempt.
        expect(attempts).toHaveLength(3);
        expect(new Set(attempts).size).toBe(1);
        expect(exists(h.renderer, "pairing-reset-dialog")).toBe(false);
        expect(texts(h.renderer)).toEqual(
            expect.arrayContaining([
                en.PAIRING_RESET_DONE_TOAST_I18N.string,
                en.PAIRING_PAGE_RESET_NOTICE_I18N.string,
            ]),
        );
        expect(texts(h.renderer)).not.toContain(
            en.PAIRING_PAGE_INTRO_I18N.string,
        );
        await act(async () =>
            pressable(h.renderer, "pairing-page-copy").props.onPress(),
        );
        const copied = Clipboard.setStringAsync.mock.calls.at(-1)?.[0];
        const token = String(copied).replace("psiphon://pair/", "");
        const payload = JSON.parse(
            Buffer.from(token, "base64url").toString("utf8"),
        );
        expect(payload.data.id).toBe(NEW);
    } finally {
        await h.dispose();
    }
});

test("Cancel closes without resetting; a stopped station has no restart note", async () => {
    const reset = jest.fn(async () => {});
    const h = await mount({
        personalCompartmentId: OLD,
        canReset: true,
        reset,
    });
    try {
        await act(async () =>
            pressable(h.renderer, "pairing-page-reset").props.onPress(),
        );
        await advance(650);
        expect(texts(h.renderer)).toContain(
            en.PAIRING_RESET_CONFIRM_BODY_I18N.string,
        );
        const confirm = pressable(h.renderer, "pairing-reset-confirm");
        await act(async () =>
            pressable(h.renderer, "pairing-reset-cancel").props.onPress(),
        );
        // A confirm press during the close morph is ignored.
        await act(async () => confirm.props.onPress());
        await advance(500);
        expect(exists(h.renderer, "pairing-reset-dialog")).toBe(false);
        expect(reset).not.toHaveBeenCalled();
        expect(texts(h.renderer)).toContain(en.PAIRING_PAGE_INTRO_I18N.string);
    } finally {
        await h.dispose();
    }
});

test("PersonalPairingScreen shows the reset notice when linkChanged is set, keeps it across unmount, and acknowledges on share actions once ready", async () => {
    const onAcknowledgePending = jest.fn();
    const pending = await mount({
        personalCompartmentId: null,
        linkChanged: true,
        onAcknowledgeLinkChanged: onAcknowledgePending,
        canReset: false,
        reset: async () => {},
    });
    expect(exists(pending.renderer, "pairing-page-reset-notice")).toBe(true);
    await pending.dispose();
    expect(onAcknowledgePending).not.toHaveBeenCalled();

    // Backing out without copying/sharing leaves the Home dot active.
    const onAcknowledgeUnmount = jest.fn();
    const readyUnmount = await mount({
        personalCompartmentId: OLD,
        linkChanged: true,
        onAcknowledgeLinkChanged: onAcknowledgeUnmount,
        canReset: true,
        reset: async () => {},
    });
    await readyUnmount.dispose();
    expect(onAcknowledgeUnmount).not.toHaveBeenCalled();

    // Completing a manual reset keeps the notice armed until the new link is
    // copied, shared, or its QR revealed, and re-arms if linkChanged turns on
    // again on a second reset.
    const onAcknowledgeLinkChanged = jest.fn();
    let currentProps = {
        personalCompartmentId: OLD as string | null,
        linkChanged: true,
        onAcknowledgeLinkChanged,
        canReset: true,
        reset: async () => {},
    };
    const h = await mount(currentProps);
    try {
        expect(exists(h.renderer, "pairing-page-reset-notice")).toBe(true);
        expect(texts(h.renderer)).toContain(
            en.PAIRING_PAGE_RESET_NOTICE_I18N.string,
        );
        await act(async () =>
            pressable(h.renderer, "pairing-page-reset").props.onPress(),
        );
        await advance(650);
        await act(async () =>
            pressable(h.renderer, "pairing-reset-confirm").props.onPress(),
        );
        await advance(700);
        expect(onAcknowledgeLinkChanged).not.toHaveBeenCalled();

        await act(async () =>
            pressable(h.renderer, "pairing-page-copy").props.onPress(),
        );
        expect(onAcknowledgeLinkChanged).toHaveBeenCalledTimes(1);

        // Clearing then re-arming `linkChanged` (a subsequent reset) allows the
        // next copy/share/QR action to acknowledge the new notice.
        currentProps = { ...currentProps, linkChanged: false };
        await h.update(currentProps);
        currentProps = { ...currentProps, linkChanged: true };
        await h.update(currentProps);
        await act(async () =>
            pressable(h.renderer, "pairing-page-copy").props.onPress(),
        );
        expect(onAcknowledgeLinkChanged).toHaveBeenCalledTimes(2);
    } finally {
        await h.dispose();
    }
    expect(onAcknowledgeLinkChanged).toHaveBeenCalledTimes(2);
});

test.each([
    [
        "device-and-account",
        "RUNNING",
        { public: 2, personal: 0 },
        [
            en.PAIRING_RESET_CONFIRM_BODY_I18N.string,
            en.PAIRING_RESET_CLOUD_NOTE_I18N.string,
            en.PAIRING_RESET_RESTART_NOTE_I18N.string,
        ],
    ],
    // Running with nobody connected: the confirm stays, without the restart sentence.
    [
        "device-and-account",
        "RUNNING",
        { public: 0, personal: 0 },
        [
            en.PAIRING_RESET_CONFIRM_BODY_I18N.string,
            en.PAIRING_RESET_CLOUD_NOTE_I18N.string,
        ],
    ],
    [
        "device",
        "RUNNING",
        { public: 0, personal: 0 },
        [en.PAIRING_RESET_CONFIRM_BODY_I18N.string],
    ],
    // Stale gauges after a stop never claim a restart.
    [
        "device-and-account",
        "STOPPED",
        { public: 1, personal: 1 },
        [
            en.PAIRING_RESET_CONFIRM_BODY_I18N.string,
            en.PAIRING_RESET_CLOUD_NOTE_I18N.string,
        ],
    ],
    // Hosted only: the old link stops once the Cloud station is updated, not immediately.
    [
        "account",
        "RUNNING",
        { public: 1, personal: 1 },
        [en.PAIRING_RESET_CONFIRM_BODY_ACCOUNT_I18N.string],
    ],
] as const)(
    "the %s confirm body says what the reset changes (%s, %o)",
    async (resetScope, status, peers, parts) => {
        const h = await mount(
            {
                personalCompartmentId: OLD,
                canReset: true,
                resetScope,
                reset: async () => {},
            },
            status,
            peers,
        );
        try {
            await act(async () =>
                pressable(h.renderer, "pairing-page-reset").props.onPress(),
            );
            await advance(650);
            expect(texts(h.renderer)).toContain(parts.join("\n\n"));
        } finally {
            await h.dispose();
        }
    },
);

test("the page's “Sharing from” row matches the modal: named shows the name, unnamed asks to name it in place", async () => {
    const h = await mount({
        personalCompartmentId: OLD,
        canReset: true,
        reset: async () => {},
    });
    try {
        const row = () => pressable(h.renderer, "pairing-page-sharing-from");
        expect(row().props.accessibilityLabel).toBe(
            "Sharing from, Dave's Conduit",
        );
        expect(exists(h.renderer, "pairing-page-name")).toBe(true);
        expect(exists(h.renderer, "pairing-page-name-needed")).toBe(false);

        await act(async () => {
            h.client.setQueryData([QUERYKEY_CONDUIT_NAME], "");
        });
        await advance(50);
        // Same row (same test ID and target), the value is the call to action.
        expect(row().props.accessibilityLabel).toBe(
            "Sharing from, Name your station",
        );
        expect(exists(h.renderer, "pairing-page-name")).toBe(false);
        expect(exists(h.renderer, "pairing-page-name-needed")).toBe(true);
        expect(pressable(h.renderer, "pairing-page-share").props.disabled).toBe(
            true,
        );

        await act(async () => row().props.onPress());
        await advance(200);
        const field = () =>
            h.renderer.root.findAll(
                (node) =>
                    node.props.testID === "pairing-page-name-input" &&
                    typeof node.props.onChangeText === "function",
            )[0];
        expect(field()).toBeDefined();
        await act(async () => field().props.onChangeText("Kitchen"));
        await act(async () => field().props.onSubmitEditing());
        await advance(200);
        expect(h.client.getQueryData([QUERYKEY_CONDUIT_NAME])).toBe("Kitchen");
        expect(row().props.accessibilityLabel).toBe("Sharing from, Kitchen");
        expect(pressable(h.renderer, "pairing-page-share").props.disabled).toBe(
            false,
        );
    } finally {
        await h.dispose();
    }
});
