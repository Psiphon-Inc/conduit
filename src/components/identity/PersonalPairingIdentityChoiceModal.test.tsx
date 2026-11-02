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
import { Text } from "react-native";
import { type ReactTestRenderer, act, create } from "react-test-renderer";

import {
    ModalHost,
    ModalProvider,
    useModal,
} from "@/src/components/ModalStore";
import {
    IDENTITY_CHOICE_LATER_TEST_ID,
    PersonalPairingIdentityChoiceModal,
    type PersonalPairingIdentityChoiceView,
} from "@/src/components/identity/PersonalPairingIdentityChoiceModal";
import { ModalFocusBoundary } from "@/src/components/ui/ModalFocusBoundary";
import { ToastProvider } from "@/src/components/ui/Toast";
import {
    QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS,
    QUERYKEY_INPROXY_STATUS,
} from "@/src/constants";
import i18nService from "@/src/i18n/i18n";
import en from "@/src/i18n/locales/en/translation.json";
import {
    PersonalPairingIdentityChoiceError,
    type PersonalPairingKeepOutcome,
} from "@/src/pairing/identitySync";

beforeAll(() => i18nService.initI18n());
beforeEach(() => jest.useFakeTimers());
afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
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

const press = (renderer: ReactTestRenderer, testID: string) =>
    act(async () => pressable(renderer, testID).props.onPress());

interface Handlers {
    onUseAccountLink: () => Promise<void>;
    onKeepDeviceLink: () => Promise<PersonalPairingKeepOutcome>;
    onDecideLater: () => void;
}

const AVAILABLE: PersonalPairingIdentityChoiceView = {
    keepAvailable: true,
    accountLinkChanged: false,
    revision: 0,
};

/** The prompt owner keeps the latest view in a ref read by the retained element. */
async function mount(
    handlers: Handlers,
    { status = "STOPPED", peers = 0 }: { status?: string; peers?: number } = {},
) {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData([QUERYKEY_INPROXY_STATUS], status);
    client.setQueryData(
        [QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS],
        peers,
    );
    client.setQueryData(
        [QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS],
        0,
    );
    let setView: (
        view: PersonalPairingIdentityChoiceView | null,
    ) => void = () => {};
    function Live() {
        const [view, update] =
            React.useState<PersonalPairingIdentityChoiceView | null>(AVAILABLE);
        setView = update;
        return (
            <PersonalPairingIdentityChoiceModal choice={view} {...handlers} />
        );
    }
    function Opener() {
        const { openModal } = useModal();
        React.useEffect(() => {
            openModal(<Live />, {
                dismissible: false,
                initialFocusTestID: IDENTITY_CHOICE_LATER_TEST_ID,
            });
        }, [openModal]);
        return null;
    }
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
    await advance(500);
    if (!renderer) throw new Error("did not mount");
    const mounted = renderer;
    return {
        renderer: mounted,
        setView: (view: PersonalPairingIdentityChoiceView | null) =>
            act(async () => setView(view)),
        async dispose() {
            await act(async () => mounted.unmount());
            client.clear();
        },
    };
}

function handlers(overrides: Partial<Handlers> = {}): Handlers {
    return {
        onUseAccountLink: jest.fn(async () => {}),
        onKeepDeviceLink: jest.fn(async () => "kept" as const),
        onDecideLater: jest.fn(),
        ...overrides,
    };
}

test("shows both options truthfully, focuses Decide later, no restart note while stopped", async () => {
    const h = await mount(handlers());
    try {
        const shown = texts(h.renderer);
        for (const key of [
            "IDENTITY_CHOICE_TITLE_I18N",
            "IDENTITY_CHOICE_BODY_I18N",
            "IDENTITY_CHOICE_ACCOUNT_LABEL_I18N",
            "IDENTITY_CHOICE_ACCOUNT_DETAIL_I18N",
            "IDENTITY_CHOICE_KEEP_LABEL_I18N",
            "IDENTITY_CHOICE_KEEP_DETAIL_I18N",
            "IDENTITY_CHOICE_LATER_DETAIL_I18N",
            "IDENTITY_CHOICE_LATER_LABEL_I18N",
        ] as const)
            expect(shown).toContain(en[key].string);
        expect(shown).not.toContain(
            en.IDENTITY_CHOICE_RESTART_NOTE_I18N.string,
        );
        expect(
            h.renderer.root.findByType(ModalFocusBoundary).props
                .initialFocusTestID,
        ).toBe(IDENTITY_CHOICE_LATER_TEST_ID);
    } finally {
        await h.dispose();
    }
});

test("says the station restarts only while running with people connected", async () => {
    const h = await mount(handlers(), { status: "RUNNING", peers: 2 });
    try {
        expect(texts(h.renderer)).toContain(
            en.IDENTITY_CHOICE_RESTART_NOTE_I18N.string,
        );
    } finally {
        await h.dispose();
    }
});

test("Use your account's link: 400 ms minimum, duplicates blocked, nondismissible while pending, success closes and toasts", async () => {
    let finish: () => void = () => {};
    const use = jest.fn(
        () =>
            new Promise<void>((resolve) => {
                finish = resolve;
            }),
    );
    const h = await mount(handlers({ onUseAccountLink: use }));
    try {
        await act(async () => {
            pressable(h.renderer, "identity-choice-account").props.onPress();
            pressable(h.renderer, "identity-choice-account").props.onPress();
        });
        expect(use).toHaveBeenCalledTimes(1);
        expect(exists(h.renderer, IDENTITY_CHOICE_LATER_TEST_ID)).toBe(false);
        expect(
            pressable(h.renderer, "identity-choice-keep").props.disabled,
        ).toBe(true);
        // Scrim and Escape/Back do nothing while pending.
        await act(async () => {
            h.renderer.root
                .find(
                    (node) =>
                        node.props.testID === "identity-choice-scrim" &&
                        typeof node.props.onPress === "function",
                )
                .props.onPress();
            h.renderer.root
                .findByType(ModalFocusBoundary)
                .props.onRequestClose();
        });
        await advance(500);
        expect(exists(h.renderer, "identity-choice")).toBe(true);
        await act(async () => finish());
        await advance(10);
        expect(exists(h.renderer, "identity-choice")).toBe(true);
        await advance(400);
        await advance(300);
        expect(exists(h.renderer, "identity-choice")).toBe(false);
        expect(texts(h.renderer)).toContain(
            en.IDENTITY_CHOICE_ACCOUNT_TOAST_I18N.string,
        );
    } finally {
        await h.dispose();
    }
});

test("Keep this phone's link: success closes and toasts; Decide later is not called", async () => {
    const choice = handlers();
    const h = await mount(choice);
    try {
        await press(h.renderer, "identity-choice-keep");
        await advance(400);
        await advance(300);
        expect(choice.onKeepDeviceLink).toHaveBeenCalledTimes(1);
        expect(exists(h.renderer, "identity-choice")).toBe(false);
        expect(texts(h.renderer)).toContain(
            en.IDENTITY_CHOICE_KEEP_TOAST_I18N.string,
        );
        expect(choice.onDecideLater).not.toHaveBeenCalled();
    } finally {
        await h.dispose();
    }
});

test.each([
    ["scrim", "scrim"],
    ["Escape/Back", "back"],
    ["Decide later", "button"],
] as const)(
    "%s while idle closes unresolved (Decide later)",
    async (_label, how) => {
        const choice = handlers();
        const h = await mount(choice);
        try {
            await act(async () => {
                if (how === "scrim")
                    h.renderer.root
                        .find(
                            (node) =>
                                node.props.testID === "identity-choice-scrim" &&
                                typeof node.props.onPress === "function",
                        )
                        .props.onPress();
                else if (how === "back")
                    h.renderer.root
                        .findByType(ModalFocusBoundary)
                        .props.onRequestClose();
                else
                    pressable(
                        h.renderer,
                        IDENTITY_CHOICE_LATER_TEST_ID,
                    ).props.onPress();
            });
            await advance(400);
            expect(choice.onDecideLater).toHaveBeenCalledTimes(1);
            expect(exists(h.renderer, "identity-choice")).toBe(false);
            expect(choice.onUseAccountLink).not.toHaveBeenCalled();
            expect(choice.onKeepDeviceLink).not.toHaveBeenCalled();
        } finally {
            await h.dispose();
        }
    },
);

test.each([
    ["request-failed", en.IDENTITY_CHOICE_FAILED_I18N.string],
    ["storage", en.IDENTITY_CHOICE_NOT_SAVED_I18N.string],
    ["not-acknowledged", en.IDENTITY_CHOICE_NOT_CONFIRMED_I18N.string],
] as const)(
    "a %s failure stays inline and the option can be retried",
    async (reason, message) => {
        const use = jest
            .fn<Promise<void>, []>()
            .mockRejectedValueOnce(
                new PersonalPairingIdentityChoiceError(reason),
            )
            .mockResolvedValueOnce(undefined);
        const h = await mount(handlers({ onUseAccountLink: use }));
        try {
            await press(h.renderer, "identity-choice-account");
            await advance(399);
            expect(exists(h.renderer, "identity-choice-error")).toBe(false);
            await advance(1);
            expect(texts(h.renderer)).toContain(message);
            expect(exists(h.renderer, IDENTITY_CHOICE_LATER_TEST_ID)).toBe(
                true,
            );
            await press(h.renderer, "identity-choice-account");
            await advance(400);
            await advance(300);
            expect(use).toHaveBeenCalledTimes(2);
            expect(exists(h.renderer, "identity-choice")).toBe(false);
        } finally {
            await h.dispose();
        }
    },
);

test("keep answered 409: the prompt stays with a notice that the account's link changed", async () => {
    const keep = jest.fn(async () => "choose-again" as const);
    const h = await mount(handlers({ onKeepDeviceLink: keep }));
    try {
        await press(h.renderer, "identity-choice-keep");
        await h.setView({
            keepAvailable: true,
            accountLinkChanged: true,
            revision: 1,
        });
        await advance(500);
        expect(exists(h.renderer, "identity-choice")).toBe(true);
        expect(texts(h.renderer)).toContain(
            en.IDENTITY_CHOICE_CHANGED_I18N.string,
        );
        expect(
            pressable(h.renderer, "identity-choice-keep").props.disabled,
        ).toBe(false);
    } finally {
        await h.dispose();
    }
});

test("keep unavailable (HCB without replace): keep disabled, account link or later offered", async () => {
    const keep = jest.fn(async () => {
        throw new PersonalPairingIdentityChoiceError("unsupported");
    });
    const h = await mount(handlers({ onKeepDeviceLink: keep }));
    try {
        await press(h.renderer, "identity-choice-keep");
        await h.setView({ ...AVAILABLE, keepAvailable: false });
        await advance(500);
        expect(texts(h.renderer)).toContain(
            en.IDENTITY_CHOICE_KEEP_UNAVAILABLE_I18N.string,
        );
        expect(
            pressable(h.renderer, "identity-choice-keep").props.disabled,
        ).toBe(true);
        expect(
            pressable(h.renderer, "identity-choice-account").props.disabled,
        ).toBe(false);
        expect(exists(h.renderer, IDENTITY_CHOICE_LATER_TEST_ID)).toBe(true);
    } finally {
        await h.dispose();
    }
});

test("keep answered 429: keep waits retry_after_seconds before it can be retried", async () => {
    const keep = jest
        .fn<Promise<PersonalPairingKeepOutcome>, []>()
        .mockRejectedValueOnce(
            new PersonalPairingIdentityChoiceError("rate-limited", 30),
        )
        .mockResolvedValueOnce("kept");
    const h = await mount(handlers({ onKeepDeviceLink: keep }));
    try {
        await press(h.renderer, "identity-choice-keep");
        await advance(400);
        expect(texts(h.renderer)).toContain(
            en.IDENTITY_CHOICE_RATE_LIMITED_I18N.string,
        );
        expect(
            pressable(h.renderer, "identity-choice-keep").props.disabled,
        ).toBe(true);
        await advance(29_000);
        expect(
            pressable(h.renderer, "identity-choice-keep").props.disabled,
        ).toBe(true);
        await advance(1_000);
        expect(
            pressable(h.renderer, "identity-choice-keep").props.disabled,
        ).toBe(false);
        await press(h.renderer, "identity-choice-keep");
        await advance(400);
        await advance(300);
        expect(keep).toHaveBeenCalledTimes(2);
        expect(exists(h.renderer, "identity-choice")).toBe(false);
    } finally {
        await h.dispose();
    }
});

test("the prompt going away (sign-out, account change) closes without a toast", async () => {
    const choice = handlers();
    const h = await mount(choice);
    try {
        await h.setView(null);
        await advance(400);
        expect(exists(h.renderer, "identity-choice")).toBe(false);
        expect(texts(h.renderer)).not.toContain(
            en.IDENTITY_CHOICE_ACCOUNT_TOAST_I18N.string,
        );
    } finally {
        await h.dispose();
    }
});

test("a stale failure while pending closes the prompt", async () => {
    const use = jest.fn(async () => {
        throw new PersonalPairingIdentityChoiceError("stale");
    });
    const h = await mount(handlers({ onUseAccountLink: use }));
    try {
        await press(h.renderer, "identity-choice-account");
        await advance(400);
        await advance(300);
        expect(exists(h.renderer, "identity-choice")).toBe(false);
    } finally {
        await h.dispose();
    }
});
